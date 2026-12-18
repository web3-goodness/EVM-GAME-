// Live Modern Warfare: two people, one battle, run by this server.
//
// Players connect to /ws/war, sign in with their session token and queue. Two real players in the queue are paired
// (never a computer stand-in). The server owns the battle: it runs the simulation (web/src/game/war.ts) at WAR_HZ,
// collects each player's commands for the next tick, applies them through the simulation's own rules (which refuse
// anything a player can't afford or doesn't own), and decides damage, casualties and the result. Every tick it tells
// both browsers which commands were applied; they replay the same simulation to draw it, and every LIVE_HASH_EVERY
// ticks it sends a fingerprint of its own state so a browser that drifts knows it.
//
// A player who disconnects has LIVE_GRACE_MS to come back (their army keeps its last orders meanwhile). Coming back
// replays the match so far. If they don't, or they leave, the match goes to the other player.
import type { Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { MAX_COMMANDS_PER_TICK, War, WAR_HZ } from "../../web/src/game/war.ts";
import { LIVE_GRACE_MS, LIVE_HASH_EVERY, warHash, type WarServerMsg } from "../../web/src/game/warNet.ts";
import type { Store, User } from "./store.ts";
import { decideStakes, type MatchRewardRules, type MatchSettler, type StakeSettled } from "./matchRewards.ts";

interface Client {
  ws: WebSocket;
  user?: User;
  match?: Match;
  seat: 0 | 1;
  msgs: number;
  windowStart: number;
}

interface Match {
  id: string;
  seed: number;
  war: War;
  users: [User, User];
  conn: [Client | null, Client | null];
  /** when a seat lost its connection (0: connected) */
  goneAt: [number, number];
  pending: [unknown[], unknown[]];
  /** every tick's applied commands, to replay for a player who reconnects */
  log: unknown[][][];
  timer: ReturnType<typeof setInterval>;
  done: boolean;
}

/** messages a second a player may send before the rest are dropped */
const MSG_RATE = 40;

export class WarLiveService {
  private wss?: WebSocketServer;
  private queue: Client[] = [];
  private clients = new Map<string, Client>();
  private matches = new Set<Match>();
  private byUser = new Map<string, Match>();

  constructor(private opts: { store: Store; now?: () => number; stakes?: { rules: MatchRewardRules; settler?: MatchSettler; enabled?: boolean } }) {}

  /** Tells a player (if connected here) that a match of theirs was settled on-chain. */
  notifyUser(userId: string, msg: StakeSettled) {
    const c = this.clients.get(userId);
    if (c) this.send(c, msg);
  }
  private now() {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  attach(server: HttpServer, path = "/ws/war", allowOrigin?: (origin: string | undefined) => boolean) {
    // noServer + our own upgrade filter, so several WebSocket endpoints can share one HTTP server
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
    wss.on("connection", (ws) => this.onConnection(ws));
    return this;
  }

  close() {
    for (const m of this.matches) this.finish(m, null, "server closing");
    this.wss?.close();
  }

  private send(c: Client | null, msg: WarServerMsg) {
    if (c && c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  }

  private onConnection(ws: WebSocket) {
    const c: Client = { ws, seat: 0, msgs: 0, windowStart: this.now() };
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

  private name(u: User) {
    return u.displayName || u.username;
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
        // back into a match still running?
        const m = this.byUser.get(user.id);
        if (m && !m.done) this.rejoin(m, c, m.users[0].id === user.id ? 0 : 1);
        return;
      }
      case "queue": {
        if (!c.user) return this.send(c, { t: "error", code: "auth", msg: "Please sign in again." });
        if (c.match && !c.match.done) return;
        this.queue = this.queue.filter((q) => q !== c && q.user!.id !== c.user!.id && q.ws.readyState === q.ws.OPEN);
        this.queue.push(c);
        for (const q of this.queue) this.send(q, { t: "queued", waiting: this.queue.length });
        this.pair();
        return;
      }
      case "cancel":
        this.queue = this.queue.filter((q) => q !== c);
        this.send(c, { t: "cancelled" });
        for (const q of this.queue) this.send(q, { t: "queued", waiting: this.queue.length });
        return;
      case "cmd": {
        const m = c.match;
        if (!m || m.done || m.conn[c.seat] !== c) return;
        const p = m.pending[c.seat];
        // the simulation also caps commands per tick; this keeps a flood from piling up between ticks
        if (p.length < MAX_COMMANDS_PER_TICK && msg.c && typeof msg.c === "object") p.push(msg.c);
        return;
      }
      case "leave": {
        const m = c.match;
        if (!m || m.done) return;
        // leaving is surrendering: the simulation decides the result on the next tick
        m.pending[c.seat] = [{ c: "surrender" }];
        return;
      }
    }
  }

  private onClose(c: Client) {
    this.queue = this.queue.filter((q) => q !== c);
    for (const q of this.queue) this.send(q, { t: "queued", waiting: this.queue.length });
    if (c.user && this.clients.get(c.user.id) === c) this.clients.delete(c.user.id);
    const m = c.match;
    if (!m || m.done || m.conn[c.seat] !== c) return;
    m.conn[c.seat] = null;
    m.goneAt[c.seat] = this.now();
    this.send(m.conn[1 - c.seat], { t: "opp", connected: false, graceMs: LIVE_GRACE_MS });
  }

  /** two real, different, connected players: start a battle */
  private pair() {
    while (this.queue.length >= 2) {
      const a = this.queue.shift()!;
      const b = this.queue.shift()!;
      if (a.ws.readyState !== a.ws.OPEN) { this.queue.unshift(b); continue; }
      if (b.ws.readyState !== b.ws.OPEN) { this.queue.unshift(a); continue; }
      this.start(a, b);
    }
  }

  private start(a: Client, b: Client) {
    const seed = Math.floor(Math.random() * 1e9);
    const m: Match = {
      id: randomUUID(), seed, war: new War({ seed }), users: [a.user!, b.user!], conn: [a, b], goneAt: [0, 0],
      pending: [[], []], log: [], done: false,
      timer: setInterval(() => this.tick(m), 1000 / WAR_HZ),
    };
    a.seat = 0;
    b.seat = 1;
    a.match = b.match = m;
    this.matches.add(m);
    this.byUser.set(a.user!.id, m);
    this.byUser.set(b.user!.id, m);
    for (const [c, seat] of [[a, 0], [b, 1]] as const)
      this.send(c, { t: "match", id: m.id, seed, seat, opp: { name: this.name(m.users[1 - seat]), connected: true }, history: [] });
    console.log(`[war] live match ${m.id.slice(0, 8)}: ${this.name(m.users[0])} vs ${this.name(m.users[1])}`);
  }

  private rejoin(m: Match, c: Client, seat: 0 | 1) {
    c.seat = seat;
    c.match = m;
    m.conn[seat] = c;
    m.goneAt[seat] = 0;
    const other = m.conn[1 - seat];
    this.send(c, { t: "match", id: m.id, seed: m.seed, seat, opp: { name: this.name(m.users[1 - seat]), connected: !!other }, history: m.log });
    this.send(other, { t: "opp", connected: true });
  }

  private tick(m: Match) {
    if (m.done) return;
    const t = this.now();
    // a player who stayed away too long gives up the battle
    for (const s of [0, 1] as const) if (m.goneAt[s] && t - m.goneAt[s] > LIVE_GRACE_MS) m.pending[s] = [{ c: "surrender" }];
    if (m.goneAt[0] && m.goneAt[1]) return this.finish(m, null, "both players left");
    const cmds: unknown[][] = [m.pending[0], m.pending[1]];
    m.pending = [[], []];
    m.war.step(cmds as [unknown[], unknown[]]);
    m.log.push(cmds);
    for (const c of m.conn) this.send(c, { t: "tick", n: m.war.tick, c: cmds });
    if (m.war.tick % LIVE_HASH_EVERY === 0) {
      const h = warHash(m.war);
      for (const c of m.conn) this.send(c, { t: "hash", n: m.war.tick, h });
    }
    if (m.war.phase === "over") this.finish(m, m.war.result ?? null, "");
  }

  private finish(m: Match, result: War["result"] | null, why: string) {
    if (m.done) return;
    m.done = true;
    clearInterval(m.timer);
    const res = result ?? { winner: -1 as const, reason: "surrender" as const, score: [m.war.score(0), m.war.score(1)] as [number, number] };
    // Only a real result counts: a battle nobody finished (both left, the server closing) moves nothing.
    // Surrender covers leaving and staying away past the grace period; decideStakes ignores early walkovers.
    const stakes = this.opts.stakes
      ? decideStakes(this.opts.store, this.opts.stakes.rules, {
          mode: "war",
          matchId: m.id,
          users: m.users,
          winner: res.winner,
          walkover: res.reason === "surrender",
          fought: m.war.tick / WAR_HZ,
          complete: result !== null,
        }, this.now(), this.opts.stakes.enabled !== false)
      : undefined;
    m.conn.forEach((c, seat) => {
      this.send(c, { t: "over", result: res, why, ...(stakes ? { stakes: stakes[seat] } : {}) });
      if (c) c.match = undefined;
    });
    void this.opts.stakes?.settler?.run();
    this.matches.delete(m);
    for (const u of m.users) if (this.byUser.get(u.id) === m) this.byUser.delete(u.id);
    console.log(`[war] match ${m.id.slice(0, 8)} over: winner ${res.winner} (${res.reason}${why ? ", " + why : ""})`);
  }
}
