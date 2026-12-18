import type { Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { rated } from "../../web/src/game/duelRank.ts";
import {
  SHOOTER_HZ,
  ShooterMatch,
  isShooterMapId,
  type ShooterEvent,
  type ShooterMapId,
} from "../../web/src/game/shooter.ts";
import type { ShooterRewardRecord, Store, User } from "./store.ts";

export const SHOOTER_GRACE_MS = 20_000;
export const SHOOTER_READY_TIMEOUT_MS = 20_000;
export const SHOOTER_MIN_RATING_SECONDS = 20;
export const SHOOTER_PAIR_DAILY_LIMIT = 3;
export const SHOOTER_REWARDS = {
  win: { points: 30, xp: 60 },
  loss: { points: -12, xp: 25 },
  draw: { points: 5, xp: 35 },
};
const MSG_RATE = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const VOICE_SIGNAL_MAX_LENGTH = 12_000;

interface Client {
  ws: WebSocket;
  user?: User;
  match?: Match;
  seat: 0 | 1;
  preference: ShooterMapId;
  msgs: number;
  windowStart: number;
}

interface Match {
  id: string;
  game: ShooterMatch;
  mapId: ShooterMapId;
  users: [User, User];
  conn: [Client | null, Client | null];
  goneAt: [number, number];
  ready: [boolean, boolean];
  createdAt: number;
  startedAt: number | null;
  pendingEvents: ShooterEvent[];
  timer: ReturnType<typeof setInterval>;
  done: boolean;
}

function isVoiceSignal(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const signal = value as Record<string, unknown>;
  if (signal.type === "ready" || signal.type === "hangup") return true;
  if (signal.type === "description" && signal.description && typeof signal.description === "object") {
    const description = signal.description as Record<string, unknown>;
    return (
      (description.type === "offer" || description.type === "answer") &&
      typeof description.sdp === "string" &&
      description.sdp.length <= VOICE_SIGNAL_MAX_LENGTH
    );
  }
  if (signal.type !== "candidate" || !signal.candidate || typeof signal.candidate !== "object") return false;
  const candidate = signal.candidate as Record<string, unknown>;
  return typeof candidate.candidate === "string" && candidate.candidate.length <= 2048;
}

export class ShooterLiveService {
  private wss?: WebSocketServer;
  private queue: Client[] = [];
  private clients = new Map<string, Client>();
  private matches = new Set<Match>();
  private byUser = new Map<string, Match>();

  constructor(private opts: { store: Store; now?: () => number }) {}

  private now() {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  attach(server: HttpServer, path = "/ws/shooter", allowOrigin?: (origin: string | undefined) => boolean) {
    const wss = new WebSocketServer({ noServer: true, path, maxPayload: 16_384 });
    this.wss = wss;
    server.on("upgrade", (req, socket, head) => {
      if (!wss.shouldHandle(req)) return;
      if (allowOrigin && !allowOrigin(req.headers.origin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        return void socket.destroy();
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    });
    wss.on("connection", (ws) => this.onConnection(ws));
    return this;
  }

  close() {
    for (const match of this.matches) {
      match.game.finish(-1, "cancelled");
      this.finish(match);
    }
    this.wss?.close();
  }

  private send(c: Client | null, msg: Record<string, unknown>) {
    if (c && c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  }

  private onConnection(ws: WebSocket) {
    const c: Client = {
      ws,
      seat: 0,
      preference: "frontline",
      msgs: 0,
      windowStart: this.now(),
    };
    ws.on("message", (data) => {
      const t = this.now();
      if (t - c.windowStart > 1000) {
        c.windowStart = t;
        c.msgs = 0;
      }
      if (++c.msgs > MSG_RATE) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (msg && typeof msg === "object") this.onMessage(c, msg);
    });
    ws.on("close", () => this.onClose(c));
    ws.on("error", () => undefined);
  }

  private name(user: User) {
    return user.displayName || user.username;
  }

  private onMessage(c: Client, msg: Record<string, unknown>) {
    switch (msg.t) {
      case "hello": {
        const user = typeof msg.token === "string" ? this.opts.store.userForSession(msg.token) : undefined;
        if (!user) return this.send(c, { t: "error", code: "auth", msg: "Please sign in again." });
        const old = this.clients.get(user.id);
        if (old && old !== c) {
          this.send(old, { t: "error", code: "replaced", msg: "You opened the battle in another tab." });
          old.match = undefined;
          this.queue = this.queue.filter((q) => q !== old);
          old.ws.close();
        }
        this.clients.set(user.id, c);
        c.user = user;
        this.send(c, { t: "welcome", name: this.name(user) });
        const match = this.byUser.get(user.id);
        if (match && !match.done) this.rejoin(match, c, match.users[0].id === user.id ? 0 : 1);
        return;
      }
      case "queue": {
        if (!c.user) return this.send(c, { t: "error", code: "auth", msg: "Please sign in before matchmaking." });
        if (!c.user.emailVerified)
          return this.send(c, { t: "error", code: "verify", msg: "Verify your email before joining shooter matchmaking." });
        if (c.match && !c.match.done) return;
        c.preference = isShooterMapId(msg.mapId) ? msg.mapId : "frontline";
        this.queue = this.queue.filter((q) => q !== c && q.user?.id !== c.user?.id && q.ws.readyState === q.ws.OPEN);
        this.queue.push(c);
        this.broadcastQueue();
        this.pair();
        return;
      }
      case "cancel":
        this.queue = this.queue.filter((q) => q !== c);
        this.send(c, { t: "cancelled" });
        this.broadcastQueue();
        return;
      case "ready": {
        const match = c.match;
        if (!match || match.done || match.conn[c.seat] !== c) return;
        match.ready[c.seat] = true;
        this.send(c, { t: "ready" });
        return;
      }
      case "input": {
        const match = c.match;
        if (!match || match.done || match.conn[c.seat] !== c || !match.ready[c.seat]) return;
        match.game.setInput(c.seat, msg.input);
        return;
      }
      case "voice": {
        const match = c.match;
        if (!match || match.done || match.conn[c.seat] !== c) return;
        if (isVoiceSignal(msg.signal)) this.send(match.conn[1 - c.seat], { t: "voice", signal: msg.signal });
        return;
      }
      case "leave": {
        const match = c.match;
        if (!match || match.done) return;
        match.game.finish(
          match.startedAt === null ? -1 : (1 - c.seat) as 0 | 1,
          match.startedAt === null ? "cancelled" : "surrender",
        );
        this.finish(match);
        return;
      }
    }
  }

  private onClose(c: Client) {
    this.queue = this.queue.filter((q) => q !== c);
    this.broadcastQueue();
    if (c.user && this.clients.get(c.user.id) === c) this.clients.delete(c.user.id);
    const match = c.match;
    if (!match || match.done || match.conn[c.seat] !== c) return;
    match.conn[c.seat] = null;
    match.goneAt[c.seat] = this.now();
    this.send(match.conn[1 - c.seat], { t: "opponent", connected: false, graceMs: SHOOTER_GRACE_MS });
  }

  private broadcastQueue() {
    for (const c of this.queue) this.send(c, { t: "queued", waiting: this.queue.length });
  }

  private pair() {
    while (this.queue.length >= 2) {
      const a = this.queue.shift()!;
      const b = this.queue.shift()!;
      if (a.ws.readyState !== a.ws.OPEN) {
        this.queue.unshift(b);
        continue;
      }
      if (b.ws.readyState !== b.ws.OPEN) {
        this.queue.unshift(a);
        continue;
      }
      const mapId = a.preference === b.preference
        ? a.preference
        : (Math.random() < 0.5 ? a.preference : b.preference);
      this.start(a, b, mapId);
    }
    this.broadcastQueue();
  }

  private start(a: Client, b: Client, mapId: ShooterMapId) {
    const seed = Math.floor(Math.random() * 1_000_000_000);
    const game = new ShooterMatch(mapId, seed);
    const match: Match = {
      id: randomUUID(),
      game,
      mapId,
      users: [a.user!, b.user!],
      conn: [a, b],
      goneAt: [0, 0],
      ready: [false, false],
      createdAt: this.now(),
      startedAt: null,
      pendingEvents: [],
      done: false,
      timer: setInterval(() => this.tick(match), 1000 / SHOOTER_HZ),
    };
    a.seat = 0;
    b.seat = 1;
    a.match = b.match = match;
    this.matches.add(match);
    this.byUser.set(a.user!.id, match);
    this.byUser.set(b.user!.id, match);
    this.sendMatch(match, false);
  }

  private sendMatch(match: Match, rejoin: boolean) {
    for (const [client, seat] of [[match.conn[0], 0], [match.conn[1], 1]] as const) {
      this.send(client, {
        t: "match",
        id: match.id,
        seat,
        mapId: match.mapId,
        opponent: this.name(match.users[1 - seat]),
        connected: !!match.conn[1 - seat],
        rejoin,
        snapshot: match.game.snapshot(),
      });
    }
  }

  private rejoin(match: Match, client: Client, seat: 0 | 1) {
    client.seat = seat;
    client.match = match;
    match.conn[seat] = client;
    match.goneAt[seat] = 0;
    this.send(client, {
      t: "match",
      id: match.id,
      seat,
      mapId: match.mapId,
      opponent: this.name(match.users[1 - seat]),
      connected: !!match.conn[1 - seat],
      rejoin: true,
      snapshot: match.game.snapshot(),
    });
    this.send(match.conn[1 - seat], { t: "opponent", connected: true });
  }

  private tick(match: Match) {
    if (match.done) return;
    const now = this.now();
    for (const seat of [0, 1] as const) {
      if (match.goneAt[seat] && now - match.goneAt[seat] > SHOOTER_GRACE_MS) {
        match.game.finish(
          match.startedAt === null ? -1 : (1 - seat) as 0 | 1,
          match.startedAt === null ? "cancelled" : "disconnect",
        );
        return this.finish(match);
      }
    }
    if (!match.ready[0] || !match.ready[1]) {
      if (now - match.createdAt >= SHOOTER_READY_TIMEOUT_MS) {
        match.game.finish(-1, "cancelled");
        this.finish(match);
      }
      return;
    }
    const snapshot = match.game.tickOnce();
    if (match.startedAt === null && snapshot.phase === "fight") match.startedAt = now;
    match.pendingEvents.push(...snapshot.events);
    if (snapshot.tick % 2 === 0 || snapshot.phase === "over") {
      const state = { ...snapshot, events: match.pendingEvents };
      match.pendingEvents = [];
      for (const client of match.conn) this.send(client, { t: "state", snapshot: state });
    }
    if (snapshot.phase === "over") this.finish(match);
  }

  private rewards(match: Match, winner: 0 | 1 | -1, reason: "score" | "time" | "surrender" | "disconnect", endedAt: number): ShooterRewardRecord[] {
    const duration = match.game.tick / SHOOTER_HZ;
    const pairCount = this.opts.store.shooterPairCountSince(match.users[0].id, match.users[1].id, endedAt - DAY_MS);
    const ratings = match.users.map((user) => this.opts.store.shooterRating(user.id));
    const walkover = (reason === "surrender" || reason === "disconnect") && duration < SHOOTER_MIN_RATING_SECONDS;

    return match.users.map((user, seat) => {
      const outcome = winner === -1 ? "draw" : winner === seat ? "win" : "loss";
      const base = SHOOTER_REWARDS[outcome];
      let points = base.points;
      let xp = base.xp;
      let mmr: number | undefined = rated(ratings[seat].mmr, ratings[1 - seat].mmr, outcome === "win" ? 1 : outcome === "draw" ? 0.5 : 0, ratings[seat].games);
      let note: string | null = null;
      if (walkover) {
        points = 0;
        xp = 0;
        mmr = undefined;
        note = "An early forfeit or disconnect does not change shooter progression.";
      } else if (pairCount >= SHOOTER_PAIR_DAILY_LIMIT) {
        points = 0;
        mmr = undefined;
        note = "Repeated matches against the same rival award XP only.";
      }
      return { userId: user.id, outcome, points, xp, note, mmr };
    });
  }

  private finish(match: Match) {
    if (match.done) return;
    match.done = true;
    clearInterval(match.timer);
    const snapshot = match.game.snapshot();
    const endedAt = this.now();
    const persistedRewards: [ShooterRewardRecord | null, ShooterRewardRecord | null] = [null, null];
    let progressionError = false;
    try {
      if (match.startedAt !== null && snapshot.result && snapshot.result.reason !== "cancelled") {
        const rewards = this.rewards(match, snapshot.result.winner, snapshot.result.reason, endedAt);
        this.opts.store.recordShooterMatch(
          {
            id: match.id,
            a: match.users[0].id,
            b: match.users[1].id,
            winner: snapshot.result.winner === -1 ? null : match.users[snapshot.result.winner].id,
            reason: snapshot.result.reason,
            mapId: match.mapId,
            killsA: snapshot.players[0].kills,
            killsB: snapshot.players[1].kills,
            ticks: snapshot.tick,
            startedAt: match.startedAt,
            endedAt,
          },
          rewards,
        );
      }
      for (const seat of [0, 1] as const)
        persistedRewards[seat] = this.opts.store.shooterReward(match.id, match.users[seat].id) ?? null;
    } catch (error) {
      progressionError = true;
      console.error(`[shooter] failed to persist match ${match.id}`, error);
    }
    for (const [client, seat] of [[match.conn[0], 0], [match.conn[1], 1]] as const) {
      this.send(client, {
        t: "over",
        result: snapshot.result,
        snapshot,
        opponent: this.name(match.users[1 - seat]),
        reward: progressionError ? null : persistedRewards[seat],
        progressionError,
      });
      if (client) client.match = undefined;
    }
    this.matches.delete(match);
    for (const user of match.users) if (this.byUser.get(user.id) === match) this.byUser.delete(user.id);
  }
}
