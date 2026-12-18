// Champion Duel (1v1) online service.
//
// Players connect over a WebSocket, sign in with their session token, and queue. Matchmaking pairs players of the
// same badge division first and widens the search the longer they wait, using a hidden rating (Elo) that can't
// be gamed by losing on purpose. Two different players are paired into a match; nobody else can join it.
//
// The server runs the fight itself (the shared simulation in web/src/game/duel.ts): clients only send their stick
// and buttons, one numbered input per tick, and the server decides every hit, the winner and the rewards. Each
// snapshot tells a client which of its inputs has been used, so it can predict its own champion between
// snapshots. Rewards are written once per match and player (a database primary key), and gems are minted on-chain
// with an order id derived from the match, which the Gems contract also refuses to fill twice.

import type { Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { getAddress, isAddress } from "viem";
import { WebSocketServer, type WebSocket } from "ws";
import {
  arsenalFor,
  Duel,
  DUEL_HZ,
  NO_INPUT,
  WEAPONS,
  sanitizeInput,
  type DuelInput,
  type DuelResult,
  type WeaponId,
} from "../../web/src/game/duel.ts";
import { badgeOf, matchRating, rated, searchWindow } from "../../web/src/game/duelRank.ts";
import type { GemMinter } from "./minter.ts";
import { decideStakes, type MatchRewardRules, type MatchSettler } from "./matchRewards.ts";
import type { DuelOutcome, DuelRewardRecord, Store, User } from "./store.ts";

/** Reward rules. Kept in one place so the economy can be tuned. */
export const DUEL_REWARDS = {
  win: { points: 30, xp: 60, gems: 15 },
  loss: { points: -12, xp: 25, gems: 0 },
  draw: { points: 5, xp: 35, gems: 0 },
  /** gem-paying wins per player per day */
  dailyGemWins: 10,
  /** after this many duels between the same two players in a day, only XP is given (stops win trading) */
  pairDailyLimit: 3,
  /** a forfeit before this many seconds of fighting pays no points or gems */
  minFightSeconds: 20,
  /** leaving this many matches in a day puts a player on a short queue cooldown */
  leaveLimit: 3,
  leaveCooldownMs: 2 * 60 * 1000,
};

const DAY = 24 * 60 * 60 * 1000;
const MAX_MSGS_PER_SEC = 90;
const MAX_ACTS_PER_SEC = 14;
/** inputs buffered per player; more than this and the oldest movement-only ones are merged away */
const MAX_INPUT_QUEUE = 6;

export interface DuelServiceOptions {
  store: Store;
  minter?: GemMinter;
  /** Disable blockchain gem rewards without affecting points, XP, or rating changes. */
  gemRewardsEnabled?: boolean;
  /** 1v1 resource/gem stakes, settled on-chain through MatchRewards (off when not given) */
  stakes?: { rules: MatchRewardRules; settler?: MatchSettler; enabled?: boolean };
  /** milliseconds per simulation tick (tests run faster) */
  tickMs?: number;
  /** how long to wait for both players' arenas to load before starting anyway */
  readyTimeoutMs?: number;
  now?: () => number;
  log?: (msg: string) => void;
}

interface Client {
  ws: WebSocket;
  user?: User;
  arsenal: WeaponId[];
  match?: Match;
  seat: number;
  msgs: number;
  acts: number;
  windowStart: number;
  /** matchmaking */
  queuedAt: number;
  rating: number;
  rank: number;
  band: string;
  /** round-trip time, milliseconds (from WebSocket pings) */
  rtt: number;
  pingAt: number;
}

interface Match {
  id: string;
  duel: Duel;
  seats: [Client, Client];
  users: [User, User];
  /** inputs waiting to be used, one per tick, and the last one used (it carries on if none arrive) */
  inputs: [(DuelInput & { seq: number })[], (DuelInput & { seq: number })[]];
  last: [DuelInput, DuelInput];
  ack: [number, number];
  /** ticks since each player's last input */
  quiet: [number, number];
  ready: [boolean, boolean];
  createdAt: number;
  startedAt: number;
  running: boolean;
  done: boolean;
}

export interface PublicPlayer {
  name: string;
  username: string;
  avatar: string | null;
  level: number;
  points: number;
  arsenal: WeaponId[];
}

export class DuelService {
  private wss?: WebSocketServer;
  private queue: Client[] = [];
  private matches = new Set<Match>();
  private clients = new Map<string, Client>();
  private timer?: NodeJS.Timeout;
  private mmTimer?: NodeJS.Timeout;
  private pingTimer?: NodeJS.Timeout;
  private settling = false;
  private closed = false;
  private readonly tickMs: number;
  private readonly readyTimeoutMs: number;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;

  constructor(private opts: DuelServiceOptions) {
    this.tickMs = opts.tickMs ?? 1000 / DUEL_HZ;
    this.readyTimeoutMs = opts.readyTimeoutMs ?? 20000;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? ((m) => console.log(`[duel] ${m}`));
  }

  attach(server: HttpServer, path = "/ws/duel", allowOrigin?: (origin: string | undefined) => boolean) {
    // noServer + our own upgrade filter, so other WebSocket endpoints (the live war, /ws/war) can share this HTTP server
    const wss = new WebSocketServer({ noServer: true, path, maxPayload: 4096 });
    this.wss = wss;
    server.on("upgrade", (req, socket, head) => {
      if (!wss.shouldHandle(req)) return;
      // Only our own web app may open the socket (browsers always send Origin on WebSocket upgrades).
      if (allowOrigin && !allowOrigin(req.headers.origin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        return void socket.destroy();
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    });
    this.wss.on("connection", (ws) => this.onConnection(ws));
    // latency for matchmaking
    this.pingTimer = setInterval(() => {
      for (const c of this.clients.values()) {
        if (c.ws.readyState !== c.ws.OPEN) continue;
        c.pingAt = performance.now();
        c.ws.ping();
      }
    }, 3000);
    this.pingTimer.unref?.();
    // Gems from earlier matches that couldn't be minted yet (chain down) are retried now and then.
    if (this.opts.gemRewardsEnabled !== false) void this.settleGems();
    return this;
  }

  close() {
    this.closed = true;
    for (const m of this.matches) m.done = true;
    this.matches.clear();
    this.queue = [];
    for (const t of [this.timer, this.mmTimer, this.pingTimer]) if (t) clearInterval(t);
    this.timer = this.mmTimer = this.pingTimer = undefined;
    for (const c of this.wss?.clients ?? []) c.terminate();
    this.wss?.close();
  }

  // ------------------------------------------------------------ connections

  private onConnection(ws: WebSocket) {
    const c: Client = {
      ws, arsenal: arsenalFor("sword"), seat: 0, msgs: 0, acts: 0, windowStart: this.now(), queuedAt: 0, rating: 1000, rank: 0, band: "", rtt: 0, pingAt: 0,
    };
    ws.on("message", (data) => {
      const t = this.now();
      if (t - c.windowStart > 1000) {
        c.windowStart = t;
        c.msgs = 0;
        c.acts = 0;
      }
      if (++c.msgs > MAX_MSGS_PER_SEC) return; // flooding: drop
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      this.onMessage(c, msg);
    });
    ws.on("pong", () => {
      if (c.pingAt) c.rtt = c.rtt ? c.rtt * 0.7 + (performance.now() - c.pingAt) * 0.3 : performance.now() - c.pingAt;
    });
    ws.on("close", () => this.onClose(c));
    ws.on("error", () => undefined);
  }

  /** Tells a player (if connected here) that a match of theirs was settled on-chain. */
  notifyUser(userId: string, msg: unknown) {
    const c = this.clients.get(userId);
    if (c) this.send(c, msg);
  }

  private send(c: Client, msg: unknown) {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  }

  private onMessage(c: Client, msg: Record<string, unknown>) {
    switch (msg.t) {
      case "hello": {
        const user = typeof msg.token === "string" ? this.opts.store.userForSession(msg.token) : undefined;
        if (!user) return this.send(c, { t: "error", code: "auth", msg: "Please sign in again." });
        // One live connection per player: a newer tab replaces the older one.
        const old = this.clients.get(user.id);
        if (old && old !== c) {
          this.send(old, { t: "error", code: "replaced", msg: "You opened the duel in another tab." });
          old.ws.close();
        }
        this.clients.set(user.id, c);
        c.user = user;
        this.send(c, { t: "welcome", profile: this.opts.store.duelProfile(user.id, this.now()) });
        return;
      }
      case "queue": {
        if (!c.user) return this.send(c, { t: "error", code: "auth", msg: "Please sign in again." });
        if (c.match && !c.match.done) return;
        if (!c.user.emailVerified) return this.send(c, { t: "error", code: "verify", msg: "Verify your email to play ranked duels." });
        const leaves = this.opts.store.duelLeavesSince(c.user.id, this.now() - DAY);
        const wait = leaves.last + DUEL_REWARDS.leaveCooldownMs - this.now();
        if (leaves.n >= DUEL_REWARDS.leaveLimit && wait > 0)
          return this.send(c, { t: "error", code: "cooldown", msg: `You've left ${leaves.n} duels today. Ranked opens again in ${Math.ceil(wait / 1000)}s.` });
        // the main weapon, then every other weapon the champion owns (all of them, for now)
        const legacy = Array.isArray(msg.loadout) ? msg.loadout[0] : undefined;
        const main = (WEAPONS.includes(msg.main as WeaponId) ? msg.main : WEAPONS.includes(legacy as WeaponId) ? legacy : "sword") as WeaponId;
        c.arsenal = arsenalFor(main, this.ownedWeapons(c.user));
        c.match = undefined;
        const rating = this.opts.store.duelRating(c.user.id);
        c.rating = matchRating(rating);
        c.rank = badgeOf(this.opts.store.duelProfile(c.user.id).points).rank;
        this.queue = this.queue.filter((q) => q !== c && q.user!.id !== c.user!.id);
        c.queuedAt = this.now();
        c.band = searchWindow(0).label;
        this.queue.push(c);
        this.send(c, { t: "queued", waiting: this.queue.length, band: c.band });
        this.pair();
        this.ensureMatchmaker();
        return;
      }
      case "cancel":
        this.queue = this.queue.filter((q) => q !== c);
        this.send(c, { t: "cancelled" });
        return;
      case "ready": {
        const m = c.match;
        if (!m || m.done) return;
        m.ready[c.seat] = true;
        this.maybeStart(m);
        return;
      }
      case "in": {
        const m = c.match;
        if (!m || m.done) return;
        const inp = sanitizeInput(msg);
        const seq = typeof msg.seq === "number" && Number.isInteger(msg.seq) && msg.seq > 0 ? msg.seq : 0;
        // Button presses are limited to a human rate; movement, guard and held buttons are always accepted.
        inp.acts = inp.acts.filter(() => ++c.acts <= MAX_ACTS_PER_SEC);
        const q = m.inputs[c.seat];
        if (seq && q.length && seq <= q[q.length - 1].seq) return; // out of order or replayed
        if (seq && seq <= m.ack[c.seat]) return;
        q.push({ ...inp, seq: seq || (q.length ? q[q.length - 1].seq : m.ack[c.seat]) + 1 });
        // A burst after a stall: merge the oldest inputs so the backlog never adds delay (presses are kept).
        while (q.length > MAX_INPUT_QUEUE) {
          const old = q.shift()!;
          q[0].acts = [...old.acts, ...q[0].acts].slice(-3);
          if (old.acts.includes("switch") && q[0].pick < 0) q[0].pick = old.pick;
        }
        return;
      }
      case "forfeit": {
        const m = c.match;
        if (m && !m.done) m.duel.forfeit(c.seat);
        return;
      }
      case "ping":
        this.send(c, { t: "pong", c: msg.c });
        return;
    }
  }

  /** Weapons a champion owns. Every champion has the whole armoury for now; unlocks would be checked here. */
  private ownedWeapons(_u: User): WeaponId[] {
    return WEAPONS;
  }

  private onClose(c: Client) {
    if (this.closed) return;
    if (c.user && this.clients.get(c.user.id) === c) this.clients.delete(c.user.id);
    this.queue = this.queue.filter((q) => q !== c);
    const m = c.match;
    if (m && !m.done) {
      // Leaving a live match counts as giving up.
      m.duel.forfeit(c.seat);
      if (!m.running) this.run(m); // still loading: settle it now
      const other = m.seats[1 - c.seat];
      this.send(other, { t: "opponentLeft" });
    }
  }

  // ------------------------------------------------------------ matchmaking

  private ensureMatchmaker() {
    if (this.mmTimer) return;
    this.mmTimer = setInterval(() => {
      this.pair();
      if (!this.queue.length && this.mmTimer) {
        clearInterval(this.mmTimer);
        this.mmTimer = undefined;
      }
    }, 500);
  }

  /**
   * Pair the best-suited players in the queue. Two players may meet when they are within both of their search
   * windows (badge divisions apart, and hidden rating apart), which widen the longer each has waited. Among the
   * pairs allowed, the closest in rating (with a little weight on connection quality) are matched first.
   */
  private pair() {
    this.queue = this.queue.filter((q) => q.ws.readyState === q.ws.OPEN);
    const t = this.now();
    for (const q of this.queue) {
      const band = searchWindow((t - q.queuedAt) / 1000).label;
      if (band !== q.band) {
        q.band = band;
        this.send(q, { t: "queued", waiting: this.queue.length, band });
      }
    }
    for (;;) {
      let best: [Client, Client] | null = null;
      let bestScore = Infinity;
      for (let i = 0; i < this.queue.length; i++)
        for (let j = i + 1; j < this.queue.length; j++) {
          const a = this.queue[i];
          const b = this.queue[j];
          if (a.user!.id === b.user!.id) continue;
          const wa = searchWindow((t - a.queuedAt) / 1000);
          const wb = searchWindow((t - b.queuedAt) / 1000);
          const gap = Math.abs(a.rank - b.rank);
          const diff = Math.abs(a.rating - b.rating);
          if (gap > Math.min(wa.divisions, wb.divisions) || diff > Math.min(wa.rating, wb.rating)) continue;
          const lag = Math.max(0, a.rtt + b.rtt - 200) * 0.5;
          const score = diff + gap * 40 + lag;
          if (score < bestScore) [best, bestScore] = [[a, b], score];
        }
      if (!best) return;
      const [a, b] = best;
      this.queue = this.queue.filter((q) => q !== a && q !== b);
      // the one who has waited longer takes the first seat
      if (b.queuedAt < a.queuedAt) this.start(b, a);
      else this.start(a, b);
    }
  }

  private publicPlayer(c: Client): PublicPlayer {
    const u = c.user!;
    const p = this.opts.store.duelProfile(u.id);
    return { name: u.displayName || u.username, username: u.username, avatar: u.avatar, level: p.level, points: p.points, arsenal: c.arsenal };
  }

  private start(a: Client, b: Client) {
    const duel = new Duel([
      { name: a.user!.username, arsenal: a.arsenal },
      { name: b.user!.username, arsenal: b.arsenal },
    ]);
    const m: Match = {
      id: randomUUID(),
      duel,
      seats: [a, b],
      users: [a.user!, b.user!],
      inputs: [[], []],
      last: [{ ...NO_INPUT }, { ...NO_INPUT }],
      ack: [0, 0],
      quiet: [0, 0],
      ready: [false, false],
      createdAt: this.now(),
      startedAt: 0,
      running: false,
      done: false,
    };
    a.match = b.match = m;
    a.seat = 0;
    b.seat = 1;
    const players = [this.publicPlayer(a), this.publicPlayer(b)];
    for (const c of m.seats) this.send(c, { t: "match", id: m.id, you: c.seat, players, arena: "royal-castle", hz: DUEL_HZ });
    this.matches.add(m);
    this.log(`match ${m.id.slice(0, 8)}: ${a.user!.username} vs ${b.user!.username}`);
    // both arenas load first; the countdown starts when both are ready (or after a while regardless)
    setTimeout(() => this.run(m), this.readyTimeoutMs).unref?.();
  }

  private maybeStart(m: Match) {
    if (m.ready[0] && m.ready[1]) this.run(m);
  }

  private run(m: Match) {
    if (m.running || m.done || this.closed) return;
    m.running = true;
    m.startedAt = this.now();
    this.ensureTicker();
  }

  // ------------------------------------------------------------ the fight

  private ensureTicker() {
    if (this.timer) return;
    let last = performance.now();
    let acc = 0;
    this.timer = setInterval(() => {
      const t = performance.now();
      acc += t - last;
      last = t;
      // Catch up if the event loop was late, but never run away.
      let steps = 0;
      while (acc >= this.tickMs && steps < 5) {
        acc -= this.tickMs;
        steps++;
        this.stepAll();
      }
      if (acc > this.tickMs * 5) acc = 0;
      if (![...this.matches].some((m) => m.running) && this.timer) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    }, Math.max(1, Math.floor(this.tickMs / 2)));
  }

  private stepAll() {
    for (const m of this.matches) {
      if (!m.running) continue;
      const use = [0, 1].map((s) => {
        const next = m.inputs[s].shift();
        if (next) {
          m.ack[s] = next.seq;
          m.quiet[s] = 0;
          m.last[s] = { ...next, acts: [], pick: -1 };
          return next;
        }
        // Nothing new this tick: the stick, guard and held buttons stay as they were, for a moment. A player who
        // has gone quiet (tab hidden, connection stalled) lets go of everything rather than attack forever.
        if (++m.quiet[s] > 15) m.last[s] = { ...NO_INPUT, lock: m.last[s].lock };
        return m.last[s];
      }) as [DuelInput, DuelInput];
      m.duel.step(use);
      const snap = m.duel.snapshot();
      m.seats.forEach((c, s) => this.send(c, { t: "s", ...snap, ack: m.ack[s] }));
      if (m.duel.phase === "over" && !m.done) {
        m.done = true;
        this.matches.delete(m);
        this.finish(m, m.duel.result!);
      }
    }
  }

  /** Decide and store the rewards and rating changes, tell both players, then mint any gems. */
  private finish(m: Match, result: DuelResult) {
    const store = this.opts.store;
    const t = this.now();
    const since = t - DAY;
    const pairCount = store.duelPairCountSince(m.users[0].id, m.users[1].id, since);
    const fought = result.ticks / DUEL_HZ;
    const ratings = m.users.map((u) => store.duelRating(u.id));
    const rewards: DuelRewardRecord[] = m.users.map((u, seat) => {
      const outcome: DuelOutcome = result.winner === -1 ? "draw" : result.winner === seat ? "win" : "loss";
      const base = DUEL_REWARDS[outcome];
      let points = base.points;
      let gems = this.opts.gemRewardsEnabled === false ? 0 : base.gems;
      const notes: string[] = [];
      const me = ratings[seat];
      const opp = ratings[1 - seat];
      let mmr: number | undefined = rated(me.mmr, opp.mmr, outcome === "win" ? 1 : outcome === "draw" ? 0.5 : 0, me.games);
      if (pairCount >= DUEL_REWARDS.pairDailyLimit) {
        points = 0;
        gems = 0;
        mmr = undefined; // repeat matches against one rival don't move the rating either
        notes.push("You've fought this rival a lot today: XP only until tomorrow.");
      } else if (result.reason === "forfeit" && fought < DUEL_REWARDS.minFightSeconds && outcome === "win") {
        points = 0;
        gems = 0;
        mmr = undefined;
        notes.push("Your rival left early: no points or gems for a walkover.");
      }
      if (gems > 0 && store.duelGemWinsSince(u.id, since) >= DUEL_REWARDS.dailyGemWins) {
        gems = 0;
        notes.push(`Daily gem limit reached (${DUEL_REWARDS.dailyGemWins} wins).`);
      }
      if (gems > 0 && (!this.opts.minter || !u.walletAddress)) notes.push("Gems will be delivered when the network is back.");
      if (this.opts.gemRewardsEnabled === false && base.gems > 0)
        notes.push("Gem rewards are unavailable on this hosted test server.");
      return { userId: u.id, outcome, points, xp: base.xp, gems, note: notes.join(" ") || null, mmr };
    });
    const recorded = store.recordDuel(
      {
        id: m.id,
        a: m.users[0].id,
        b: m.users[1].id,
        winner: result.winner === -1 ? null : m.users[result.winner].id,
        reason: result.reason,
        ticks: result.ticks,
        aHp: result.hp[0],
        bHp: result.hp[1],
        startedAt: m.startedAt || m.createdAt,
        endedAt: t,
      },
      rewards,
    );
    if (!recorded) return;
    this.log(`match ${m.id.slice(0, 8)} over: ${result.reason}, winner ${result.winner === -1 ? "none" : m.users[result.winner].username}`);
    const stakes = this.opts.stakes
      ? decideStakes(store, this.opts.stakes.rules, {
          mode: "duel",
          matchId: m.id,
          users: [m.users[0], m.users[1]],
          winner: result.winner === -1 ? -1 : (result.winner as 0 | 1),
          walkover: result.reason === "forfeit",
          fought,
          complete: true,
        }, t, this.opts.stakes.enabled !== false)
      : undefined;
    m.seats.forEach((c, seat) => {
      const r = rewards[seat];
      this.send(c, {
        t: "end",
        result,
        rewards: { outcome: r.outcome, points: r.points, xp: r.xp, gems: r.gems, note: r.note },
        profile: store.duelProfile(r.userId, t),
        ...(stakes ? { stakes: stakes[seat] } : {}),
      });
    });
    if (this.opts.gemRewardsEnabled !== false) void this.settleGems();
    void this.opts.stakes?.settler?.run();
  }

  /** Mint every pending gem reward. Safe to run any number of times: each mint has a unique order id. */
  async settleGems() {
    if (this.opts.gemRewardsEnabled === false) return;
    const minter = this.opts.minter;
    if (!minter || this.settling) return;
    this.settling = true;
    try {
      for (const p of this.opts.store.pendingDuelGems()) {
        if (!p.wallet || !isAddress(p.wallet)) continue;
        try {
          await minter.mint(getAddress(p.wallet), p.gems, `duel:${p.matchId}:${p.userId}`);
          this.opts.store.markDuelGems(p.matchId, p.userId, "minted");
          const c = this.clients.get(p.userId);
          if (c) this.send(c, { t: "gems", matchId: p.matchId, gems: p.gems, profile: this.opts.store.duelProfile(p.userId) });
        } catch (e) {
          this.log(`gem mint for match ${p.matchId.slice(0, 8)} failed, will retry: ${(e as Error).message.split("\n")[0]}`);
          break; // chain trouble: try the rest later
        }
      }
    } finally {
      this.settling = false;
    }
  }
}
