// Live Modern Warfare in the browser: matchmaking over /ws/war and a battle session driven by the server.
// The server runs the battle; this replays the commands it applied each tick (the same simulation, the same rules) so
// the battlefield can be drawn, and checks the server's fingerprint of the state to make sure both agree.
import { getToken, SERVER } from "../account/api";
import { War, WAR_HZ, type WarCommand, type WarEvent, type WarResult } from "./war";
import { warHash, type WarServerMsg } from "./warNet";
import type { StakeNotice, StakeSettled } from "./stakes";

export type LiveState =
  | { kind: "connecting" }
  | { kind: "searching"; waiting: number; since: number }
  | { kind: "found"; opp: string; seat: 0 | 1 }
  | { kind: "playing" }
  | { kind: "over"; result: WarResult; why?: string }
  | { kind: "error"; message: string };

/** a battle whose truth is on the server: same surface as LocalWarSession, for the battlefield screen */
export class RemoteWarSession {
  readonly war: War;
  readonly live = true;
  readonly speed = 1;
  readonly level = "medium" as const;
  prevX: number[] = [];
  prevZ: number[] = [];
  lastReject: { why: string; tick: number } | null = null;
  /** shown where practice shows the computer commander's intent */
  ai = { intent: "" };
  opp: { name: string; connected: boolean; graceUntil: number };
  /** the server's verdict, once the battle is over */
  result: WarResult | null = null;
  /** what this match moves (resources, gems), decided by the server, and what actually moved once settled */
  stakes: StakeNotice | null = null;
  settled: StakeSettled | null = null;
  /** the server's id for this match */
  matchId = "";
  /** true if this browser's battle ever differed from the server's */
  desync = false;
  hashesChecked = 0;
  private inbox: unknown[][][] = [];
  private hashes = new Map<number, number>();
  private pending: WarEvent[] = [];
  private since = 0;

  constructor(
    readonly seed: number,
    readonly me: 0 | 1,
    opp: { name: string; connected: boolean },
    private out: (c: WarCommand) => void,
    history: unknown[][][] = [],
  ) {
    this.war = new War({ seed });
    this.opp = { ...opp, graceUntil: 0 };
    // catching up after a reconnect: replay quietly
    for (const c of history) this.war.step(c as [unknown[], unknown[]]);
  }

  // practice can pause; a live battle can't
  get paused() {
    return false;
  }
  set paused(_v: boolean) {
    /* no pausing a live battle */
  }

  send(c: WarCommand) {
    this.out(c);
  }

  /** a tick from the server */
  push(c: unknown[][]) {
    this.inbox.push(c);
  }
  hash(n: number, h: number) {
    if (this.war.tick >= n) this.check(n, h);
    else this.hashes.set(n, h);
  }
  private check(n: number, h: number) {
    if (this.war.tick !== n) return;
    this.hashesChecked++;
    if (warHash(this.war) !== h) {
      if (!this.desync) console.warn(`[war] this browser's battle differs from the server's at tick ${n}`);
      this.desync = true;
    }
  }

  /** advance as far as the server has; returns how far between the last two ticks we are, and what happened */
  frame(dtMs: number): { sub: number; events: WarEvent[] } {
    this.since += dtMs;
    let steps = 0;
    // one tick per frame normally; catch up if we've fallen behind
    while (this.inbox.length && (steps === 0 || this.inbox.length > 2)) {
      const c = this.inbox.shift()!;
      this.prevX = this.war.ents.map((e) => e.x);
      this.prevZ = this.war.ents.map((e) => e.z);
      this.war.step(c as [unknown[], unknown[]]);
      for (const e of this.war.events) if (e.e === "reject" && e.side === this.me) this.lastReject = { why: e.why, tick: this.war.tick };
      this.pending.push(...this.war.events);
      const h = this.hashes.get(this.war.tick);
      if (h !== undefined) {
        this.hashes.delete(this.war.tick);
        this.check(this.war.tick, h);
      }
      steps++;
      this.since = 0;
    }
    const events = this.pending;
    this.pending = [];
    return { sub: Math.min(1, this.since / (1000 / WAR_HZ)), events };
  }
}

/** the connection: queue, cancel, the match, reconnects */
export class LiveWarClient {
  state: LiveState = { kind: "connecting" };
  session: RemoteWarSession | null = null;
  private ws: WebSocket | null = null;
  private closed = false;
  private wantQueue = false;
  private retry = 0;

  constructor(private onChange: () => void) {}

  private set(s: LiveState) {
    this.state = s;
    this.onChange();
  }
  private raw(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  connect() {
    const ws = new WebSocket(SERVER.replace(/^http/, "ws") + "/ws/war");
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: "hello", token: getToken() }));
    };
    ws.onmessage = (ev) => {
      let msg: WarServerMsg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      if (this.closed) return;
      // lost the connection: in a battle, try to get back in within the grace time; while searching, re-queue
      if (this.retry++ < 10) {
        if (this.state.kind !== "playing") this.set({ kind: "connecting" });
        setTimeout(() => !this.closed && this.connect(), 1000 + this.retry * 500);
      } else this.set({ kind: "error", message: `Lost the connection to the battle server at ${SERVER}.` });
    };
  }

  private onMessage(msg: WarServerMsg) {
    switch (msg.t) {
      case "welcome":
        // the server puts us back in a running match by itself; otherwise search if we were searching
        if (this.wantQueue && this.state.kind !== "playing") this.raw({ t: "queue" });
        return;
      case "queued":
        this.set({ kind: "searching", waiting: msg.waiting, since: this.state.kind === "searching" ? this.state.since : Date.now() });
        return;
      case "cancelled":
        return;
      case "match": {
        this.wantQueue = false;
        const rejoin = msg.history.length > 0 && this.session !== null;
        this.session = new RemoteWarSession(msg.seed, msg.seat, msg.opp, (c) => this.raw({ t: "cmd", c }), msg.history);
        this.session.matchId = msg.id;
        if (rejoin) this.set({ kind: "playing" });
        else {
          this.set({ kind: "found", opp: msg.opp.name, seat: msg.seat });
          setTimeout(() => this.state.kind === "found" && this.set({ kind: "playing" }), 2500);
        }
        return;
      }
      case "tick":
        this.session?.push(msg.c);
        return;
      case "hash":
        this.session?.hash(msg.n, msg.h);
        return;
      case "opp":
        if (this.session) this.session.opp = { ...this.session.opp, connected: msg.connected, graceUntil: msg.connected ? 0 : Date.now() + (msg.graceMs ?? 0) };
        this.onChange();
        return;
      case "settled":
        if (this.session && this.session.matchId === msg.matchId) this.session.settled = msg;
        this.onChange();
        return;
      case "over":
        if (this.session) {
          this.session.result = msg.result;
          this.session.stakes = msg.stakes ?? null;
        }
        this.set({ kind: "over", result: msg.result, why: msg.why });
        return;
      case "error":
        this.set({ kind: "error", message: msg.msg });
        if (msg.code === "replaced" || msg.code === "auth") this.closed = true;
        return;
    }
  }

  search() {
    this.wantQueue = true;
    this.session = null;
    this.set({ kind: "searching", waiting: 1, since: Date.now() });
    this.raw({ t: "queue" });
  }
  cancel() {
    this.wantQueue = false;
    this.raw({ t: "cancel" });
  }
  leave() {
    this.raw({ t: "leave" });
  }
  close() {
    this.closed = true;
    this.ws?.close();
  }
}
