// Where a duel's state comes from: a practice match against the computer, run right here, or a ranked match run
// by the game server and streamed over a WebSocket. Both give the renderer the same thing every frame.
//
// Online, your own champion is predicted: the browser runs the same simulation from the server's last state with
// your inputs that the server hasn't used yet, so your warrior moves, swings and raises the shield the moment you
// press, while the server stays the judge of every hit (its state replaces the prediction each time it arrives).

import { SERVER, getToken } from "../account/api";
import type { StakeNotice, StakeSettled } from "./stakes";
import {
  BotSquad,
  Duel,
  DuelBot,
  type BotStyle,
  DUEL_HZ,
  MATCH_TICKS,
  NO_INPUT,
  SELF_EVENTS,
  viewOf,
  type BotLevel,
  type DuelAct,
  type DuelEvent,
  type DuelInput,
  type DuelPhase,
  type DuelResult,
  type DuelSnapshot,
  type FighterSetup,
  type FighterView,
  type WeaponId,
} from "./duel";

export interface DuelFrame {
  /** every fighter: in a duel two, in a practice group fight you and up to four opponents */
  views: FighterView[];
  phase: DuelPhase;
  /** ticks since the match was created (countdown included) */
  tick: number;
  timeLeft: number;
  events: DuelEvent[];
  result: DuelResult | null;
}

export type HeldInput = Omit<DuelInput, "acts" | "pick">;

export interface DuelSession {
  readonly you: 0 | 1;
  readonly setups: FighterSetup[];
  /** current stick, guard and held buttons; presses are queued with press() */
  setInput(i: HeldInput): void;
  press(a: DuelAct, pick?: number): void;
  /** the arena has loaded: start the clock (practice) or tell the server we're ready (ranked) */
  start(): void;
  frame(dtMs: number): DuelFrame;
  forfeit(): void;
  dispose(): void;
}

const lerpAngle = (a: number, b: number, t: number) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/** Blend two ticks of a fighter for smooth motion at any frame rate (shown one tick behind). */
function blend(prev: FighterView, cur: FighterView, sub: number): FighterView {
  const same = prev.state === cur.state && cur.t > 0;
  return {
    ...cur,
    x: prev.x + (cur.x - prev.x) * sub,
    z: prev.z + (cur.z - prev.z) * sub,
    y: prev.y + (cur.y - prev.y) * sub,
    yaw: lerpAngle(prev.yaw, cur.yaw, sub),
    t: same ? Math.max(0, cur.t - 1 + sub) : cur.t * sub,
  };
}

/** Turns held controls and queued presses into one tick of input. */
class InputQueue {
  held: HeldInput = { mx: 0, mz: 0, block: false, lock: true, hold: 0 };
  private presses: { a: DuelAct; pick: number }[] = [];
  set(i: HeldInput) {
    this.held = i;
  }
  press(a: DuelAct, pick = -1) {
    this.presses.push({ a, pick });
  }
  take(): DuelInput {
    const p = this.presses.splice(0, 3);
    const sw = p.find((x) => x.a === "switch");
    return { ...this.held, acts: p.map((x) => x.a), pick: sw ? sw.pick : -1 };
  }
}

// ------------------------------------------------------------ practice

export interface PracticeOptions {
  /** no clock: fight until someone falls (practice is always a training session with no countdown) */
  untimed?: boolean;
  seed?: number;
  /** which opponent: the bot's fighting style (with several rivals, one per rival) */
  style?: BotStyle;
  styles?: BotStyle[];
  /** a knockdown knocks the weapon from your hand too (default on in practice) */
  disarm?: boolean;
}

export class LocalDuelSession implements DuelSession {
  readonly you = 0 as const;
  readonly duel: Duel;
  readonly setups: FighterSetup[];
  private bots: DuelBot[];
  private squad: BotSquad | null;
  private q = new InputQueue();
  private acc = 0;
  private prev: FighterView[];
  private pending: DuelEvent[] = [];
  private started = false;
  /** practice pause: the whole match (both fighters, attacks, the clock) freezes; presses made meanwhile are dropped */
  paused = false;

  /** `rivals`: one opponent, or up to four fighting together */
  constructor(you: FighterSetup, rivals: FighterSetup | FighterSetup[], readonly level: BotLevel, opts: PracticeOptions = {}) {
    const list = (Array.isArray(rivals) ? rivals : [rivals]).slice(0, 4).map((r) => ({ ...r, team: 1 }));
    this.setups = [{ ...you, team: 0 }, ...list];
    this.duel = new Duel(this.setups, { untimed: opts.untimed ?? true, disarm: opts.disarm ?? true });
    const styles = opts.styles ?? [opts.style ?? "swordsman"];
    this.bots = list.map((_, k) => new DuelBot(k + 1, level, (opts.seed ?? 7) + k * 101, styles[k] ?? styles[0] ?? "swordsman"));
    const tokens = level === "hard" || level === "perfect" ? 2 : 1;
    this.squad = list.length > 1 ? new BotSquad(list.map((_, k) => k + 1), tokens) : null;
    this.prev = this.duel.fighters.map(viewOf);
  }

  setInput(i: HeldInput) {
    this.q.set(i);
  }
  press(a: DuelAct, pick?: number) {
    if (this.started && !this.paused) this.q.press(a, pick);
  }
  start() {
    this.started = true;
  }
  forfeit() {
    this.duel.forfeit(0);
  }

  frame(dtMs: number): DuelFrame {
    const tickMs = 1000 / DUEL_HZ;
    this.acc = this.paused || !this.started ? 0 : this.acc + Math.min(dtMs, 250);
    while (this.acc >= tickMs) {
      this.acc -= tickMs;
      this.prev = this.duel.fighters.map(viewOf);
      const plans = this.squad?.plans(this.duel);
      this.duel.step([this.q.take(), ...this.bots.map((b, k) => b.input(this.duel, plans?.get(k + 1)))]);
      this.pending.push(...this.duel.events);
    }
    const sub = this.acc / tickMs;
    const cur = this.duel.fighters.map(viewOf);
    if (this.paused || !this.started) this.prev = cur;
    const events = this.pending;
    this.pending = [];
    return {
      views: cur.map((c, i) => blend(this.prev[i] ?? c, c, sub)),
      phase: this.duel.phase,
      tick: this.duel.tick,
      timeLeft: this.duel.timeLeft,
      events,
      result: this.duel.result,
    };
  }

  dispose() {}
}

// ------------------------------------------------------------ ranked, over the network

export interface PublicPlayer {
  name: string;
  username: string;
  avatar: string | null;
  level: number;
  points: number;
  arsenal: WeaponId[];
}

export interface DuelProfile {
  points: number;
  xp: number;
  level: number;
  wins: number;
  losses: number;
  draws: number;
  gemsEarned: number;
  leaves: number;
}

export interface DuelRewards {
  outcome: "win" | "loss" | "draw";
  points: number;
  xp: number;
  gems: number;
  note: string | null;
  /** resources and gems won or lost (server-decided, settled on-chain) */
  stakes?: StakeNotice;
}

export interface MatchInfo {
  id: string;
  you: 0 | 1;
  players: [PublicPlayer, PublicPlayer];
  arena: string;
}

type Status =
  | { kind: "connecting" }
  | { kind: "ready"; profile: DuelProfile }
  | { kind: "queued"; since: number; band: string }
  | { kind: "match"; match: MatchInfo }
  | { kind: "error"; message: string; code?: string };

/** The connection to the duel server: sign-in, matchmaking, then the live match. */
export class DuelLink {
  private ws: WebSocket | null = null;
  status: Status = { kind: "connecting" };
  profile: DuelProfile | null = null;
  onChange: () => void = () => {};
  /** set while a match is live */
  session: NetDuelSession | null = null;
  ended: { result: DuelResult; rewards: DuelRewards } | null = null;
  /** the chain has settled the last match's stakes: what actually moved */
  settled: StakeSettled | null = null;
  rttMs = 0;
  private pingTimer = 0;

  connect() {
    const url = SERVER.replace(/^http/, "ws") + "/ws/duel";
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: "hello", token: getToken() }));
      this.pingTimer = window.setInterval(() => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ t: "ping", c: performance.now() })), 2000);
    };
    ws.onerror = () => this.set({ kind: "error", message: `Can't reach the duel server at ${SERVER}. Is it running?` });
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.status.kind !== "error") this.set({ kind: "error", message: "Disconnected from the duel server." });
    };
    ws.onmessage = (e) => {
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      this.onMessage(m);
    };
  }

  private set(s: Status) {
    this.status = s;
    this.onChange();
  }

  private send(m: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private onMessage(m: Record<string, unknown>) {
    switch (m.t) {
      case "welcome":
        this.profile = m.profile as DuelProfile;
        this.set({ kind: "ready", profile: this.profile });
        break;
      case "error":
        this.set({ kind: "error", message: String(m.msg), code: m.code as string | undefined });
        break;
      case "queued": {
        const band = String(m.band ?? "");
        if (this.status.kind !== "queued") this.set({ kind: "queued", since: Date.now(), band });
        else if (this.status.band !== band) this.set({ ...this.status, band });
        break;
      }
      case "cancelled":
        this.set({ kind: "ready", profile: this.profile! });
        break;
      case "match": {
        const match: MatchInfo = { id: m.id as string, you: m.you as 0 | 1, players: m.players as [PublicPlayer, PublicPlayer], arena: m.arena as string };
        this.ended = null;
        const setups = match.players.map((p) => ({ name: p.username, arsenal: p.arsenal })) as [FighterSetup, FighterSetup];
        this.session = new NetDuelSession(match.you, setups, (msg) => this.send(msg));
        this.set({ kind: "match", match });
        break;
      }
      case "s":
        this.session?.push(m as unknown as DuelSnapshot);
        break;
      case "end":
        this.ended = { result: m.result as DuelResult, rewards: { ...(m.rewards as DuelRewards), stakes: m.stakes as StakeNotice | undefined } };
        this.settled = null;
        this.profile = m.profile as DuelProfile;
        this.onChange();
        break;
      case "settled":
        this.settled = m as unknown as StakeSettled;
        this.onChange();
        break;
      case "gems":
        this.profile = m.profile as DuelProfile;
        this.onChange();
        break;
      case "opponentLeft":
        this.onChange();
        break;
      case "pong":
        this.rttMs = performance.now() - Number(m.c);
        if (this.session) this.session.rttMs = this.rttMs;
        break;
    }
  }

  queue(main: WeaponId) {
    this.ended = null;
    this.session = null;
    this.send({ t: "queue", main });
  }
  cancel() {
    this.send({ t: "cancel" });
  }

  close() {
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
  }
}

export class NetDuelSession implements DuelSession {
  private snaps: DuelSnapshot[] = [];
  private q = new InputQueue();
  /** inputs sent but not yet used by the server, for replaying the prediction */
  private unacked: (DuelInput & { seq: number })[] = [];
  private seq = 0;
  private acc = 0;
  /** your own champion, run ahead of the server */
  private pred: Duel;
  private predPrev: FighterView;
  private predEvents: DuelEvent[] = [];
  private restoredTick = -1;
  /** visual smoothing of corrections to the prediction (metres) */
  private corr = { x: 0, z: 0 };
  /** render time for the rival, in ticks, kept a little behind the newest state */
  private renderTick = -1;
  private seenTick = 0;
  private ready = false;
  private scratch: Duel;
  rttMs = 0;

  constructor(
    readonly you: 0 | 1,
    readonly setups: [FighterSetup, FighterSetup],
    private send: (m: unknown) => void,
  ) {
    this.pred = new Duel(setups);
    this.scratch = new Duel(setups);
    this.predPrev = viewOf(this.pred.fighters[you]);
  }

  push(s: DuelSnapshot) {
    this.snaps.push(s);
    if (this.snaps.length > 60) this.snaps.shift();
  }

  setInput(i: HeldInput) {
    this.q.set(i);
  }
  press(a: DuelAct, pick?: number) {
    this.q.press(a, pick);
  }
  start() {
    if (this.ready) return;
    this.ready = true;
    this.send({ t: "ready" });
  }
  forfeit() {
    this.send({ t: "forfeit" });
  }

  /** Pick the prediction up from the server's newest state and replay what it hasn't seen yet. */
  private reconcile() {
    const newest = this.snaps[this.snaps.length - 1];
    if (!newest || newest.tick === this.restoredTick) return;
    this.restoredTick = newest.tick;
    const me = this.pred.fighters[this.you];
    const before = { x: me.x, z: me.z };
    this.pred.restore(newest);
    const ack = newest.ack ?? 0;
    this.unacked = this.unacked.filter((u) => u.seq > ack);
    for (const u of this.unacked) this.stepPred(u, false);
    // ease small corrections in rather than jumping
    const ex = before.x - me.x;
    const ez = before.z - me.z;
    if (Math.hypot(ex + this.corr.x, ez + this.corr.z) < 1.5) {
      this.corr.x += ex;
      this.corr.z += ez;
    } else this.corr.x = this.corr.z = 0;
  }

  private stepPred(input: DuelInput, live: boolean) {
    const inputs: [DuelInput, DuelInput] = [NO_INPUT, NO_INPUT];
    inputs[this.you] = input;
    // the rival's own stick is unknown until the server says; their moves already under way carry on by themselves
    inputs[1 - this.you] = { ...NO_INPUT, lock: true };
    this.pred.step(inputs);
    if (live) for (const e of this.pred.events) if (SELF_EVENTS.has(e.type) && "who" in e && e.who === this.you) this.predEvents.push(e);
  }

  frame(dtMs: number): DuelFrame {
    const tickMs = 1000 / DUEL_HZ;
    const newest = this.snaps[this.snaps.length - 1];
    if (!newest) {
      const v = viewOf(this.pred.fighters[0]);
      const w = viewOf(this.pred.fighters[1]);
      return { views: [v, w], phase: "countdown", tick: 0, timeLeft: MATCH_TICKS / DUEL_HZ, events: [], result: null };
    }
    this.reconcile();

    // your inputs go out (and into the prediction) at the server's tick rate
    this.acc += Math.min(dtMs, 250);
    while (this.acc >= tickMs) {
      this.acc -= tickMs;
      const input = { ...this.q.take(), seq: ++this.seq };
      this.send({ t: "in", ...input });
      this.predPrev = viewOf(this.pred.fighters[this.you]);
      if (this.pred.phase !== "over") {
        this.unacked.push(input);
        if (this.unacked.length > 90) this.unacked.shift();
        this.stepPred(input, true);
      }
    }
    const decay = Math.exp(-dtMs / 90);
    this.corr.x *= decay;
    this.corr.z *= decay;

    // the rival: played back ~2 ticks behind the newest state so there's always a pair to blend
    const over = newest.phase === "over";
    const target = over ? newest.tick : newest.tick - 2;
    if (this.renderTick < 0 || Math.abs(this.renderTick - target) > 12) this.renderTick = target;
    const drift = (target - this.renderTick) * 0.08;
    this.renderTick += (dtMs / tickMs) * (1 + Math.max(-0.3, Math.min(0.3, drift)));
    this.renderTick = Math.min(this.renderTick, newest.tick);
    const base = Math.floor(this.renderTick);
    const sub = base >= newest.tick ? 0 : this.renderTick - base;
    const a = this.find(base) ?? this.nearest(base);
    const b = this.find(base + 1) ?? (base >= newest.tick ? a : this.nearest(base + 1));
    const events: DuelEvent[] = this.predEvents;
    this.predEvents = [];
    for (const s of this.snaps)
      if (s.tick > this.seenTick && s.tick <= base + 1)
        for (const e of s.ev) {
          // your own moves were already played from the prediction
          if (SELF_EVENTS.has(e.type) && "who" in e && e.who === this.you) continue;
          events.push(e);
        }
    this.seenTick = Math.max(this.seenTick, Math.min(base + 1, newest.tick));

    const views: FighterView[] = [];
    for (const i of [0, 1] as const) {
      const fa = this.viewAt(a, i);
      const fb = this.viewAt(b, i);
      views[i] = blend(fa, fb, sub);
    }
    if (!over && newest.phase === "fight") {
      // you: the prediction, blended within the current tick, with corrections eased in
      const mine = blend(this.predPrev, viewOf(this.pred.fighters[this.you]), this.acc / tickMs);
      mine.x += this.corr.x;
      mine.z += this.corr.z;
      views[this.you] = mine;
    }
    return {
      views,
      phase: b.phase,
      tick: b.tick,
      timeLeft: Math.max(0, MATCH_TICKS - b.clock) / DUEL_HZ,
      events,
      result: newest.result,
    };
  }

  private viewAt(s: DuelSnapshot, i: 0 | 1): FighterView {
    // unpack through a scratch simulation that has the real arsenals
    this.scratch.restore(s);
    return viewOf(this.scratch.fighters[i]);
  }

  /** the latest state at or before `tick` (or the oldest one we have) */
  private nearest(tick: number): DuelSnapshot {
    for (let i = this.snaps.length - 1; i >= 0; i--) if (this.snaps[i].tick <= tick) return this.snaps[i];
    return this.snaps[0];
  }

  private find(tick: number): DuelSnapshot | undefined {
    for (let i = this.snaps.length - 1; i >= 0; i--) if (this.snaps[i].tick === tick) return this.snaps[i];
    return undefined;
  }

  dispose() {}
}
