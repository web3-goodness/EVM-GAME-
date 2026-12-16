// Champion Duel: one warrior against one warrior.
//
// A fixed-tick combat simulation (30 ticks a second) that both the browser (practice against the AI, and
// predicting your own warrior online) and the game server (online 1v1) run. Online, the server is the only
// authority: clients send their stick and buttons, the server steps this simulation, decides every hit, and
// streams the state back. Nothing a client claims about damage or the winner is trusted.
//
// Every champion carries a shield on the left arm, whatever is in the right hand, and can switch to any weapon in
// their arsenal mid-fight.
//
// This file must stay free of browser and Node APIs so both sides can import it.

export const DUEL_HZ = 30;
export const DUEL_SECONDS = 180;
export const MATCH_TICKS = DUEL_SECONDS * DUEL_HZ;
export const COUNTDOWN_TICKS = 3 * DUEL_HZ;
/** Fighters stay inside this circle (metres). */
export const ARENA_R = 11;
const BODY_R = 0.38;

export type WeaponId = "sword" | "longsword" | "axe" | "spear" | "hammer";
export const WEAPONS: WeaponId[] = ["sword", "longsword", "axe", "spear", "hammer"];

export interface AttackSpec {
  /** ticks before the blow lands, while it lands, and to recover */
  windup: number;
  active: number;
  recover: number;
  damage: number;
  /** reach from the fighter's centre, metres */
  range: number;
  /** half-angle of the swing arc, degrees */
  arc: number;
  stamina: number;
  /** distance the fighter steps into the blow, metres */
  lunge: number;
  /** a low sweep: jumping clears it */
  low?: boolean;
  /** breaks a held guard */
  guardBreak?: boolean;
  /** can't be interrupted by light hits while winding up (or charging) */
  armor?: boolean;
  /** share of the shield's protection this blow gets past (a thrust between the gaps) */
  pierce?: number;
  /** stamina a blocked blow costs the defender, as a multiple of the normal */
  guardDrain?: number;
}

export interface WeaponSpec {
  name: string;
  blurb: string;
  /** one-line strengths shown in the armoury */
  traits: string[];
  light: AttackSpec[];
  heavy: AttackSpec;
  /** share of damage the shield stops while this weapon is in hand (how well you can brace behind it) */
  block: number;
  /** stamina cost of blocking, multiplier */
  guardCost: number;
  /** how long a blocked hit rocks you, multiplier */
  blockRecover: number;
  moveMul: number;
}

export const WEAPON: Record<WeaponId, WeaponSpec> = {
  sword: {
    name: "Arming sword",
    blurb: "Balanced and quick. A fast three-hit combo and the best guard.",
    traits: ["Fastest combo", "Best shield guard", "Quick recovery"],
    block: 0.9,
    guardCost: 0.9,
    blockRecover: 0.9,
    moveMul: 1,
    light: [
      { windup: 12, active: 3, recover: 10, damage: 8, range: 2.15, arc: 75, stamina: 10, lunge: 0.45 },
      { windup: 11, active: 3, recover: 10, damage: 9, range: 2.15, arc: 75, stamina: 10, lunge: 0.45 },
      { windup: 13, active: 4, recover: 14, damage: 12, range: 2.35, arc: 30, stamina: 12, lunge: 0.9 },
    ],
    heavy: { windup: 22, active: 4, recover: 18, damage: 20, range: 2.25, arc: 60, stamina: 24, lunge: 0.8 },
  },
  longsword: {
    name: "Longsword",
    blurb: "Longer blade, longer reach. The heavy thrust slips past shields.",
    traits: ["Good reach", "Heavy thrust pierces guard", "Steady three-hit combo"],
    block: 0.85,
    guardCost: 1,
    blockRecover: 1.05,
    moveMul: 0.98,
    light: [
      { windup: 13, active: 3, recover: 11, damage: 9, range: 2.45, arc: 70, stamina: 11, lunge: 0.45 },
      { windup: 13, active: 3, recover: 12, damage: 10, range: 2.45, arc: 70, stamina: 11, lunge: 0.45 },
      { windup: 15, active: 4, recover: 15, damage: 13, range: 2.65, arc: 22, stamina: 13, lunge: 0.95 },
    ],
    heavy: { windup: 24, active: 4, recover: 20, damage: 22, range: 2.75, arc: 18, stamina: 25, lunge: 1.0, pierce: 0.5 },
  },
  axe: {
    name: "Bearded axe",
    blurb: "Hits hard and hooks shields: blocked blows drain stamina. Heavy can't be interrupted.",
    traits: ["High damage", "Drains a blocker's stamina", "Unstoppable heavy"],
    block: 0.8,
    guardCost: 1.1,
    blockRecover: 1.15,
    moveMul: 0.97,
    light: [
      { windup: 14, active: 4, recover: 12, damage: 12, range: 2.05, arc: 85, stamina: 13, lunge: 0.4, guardDrain: 1.6 },
      { windup: 15, active: 4, recover: 14, damage: 14, range: 2.05, arc: 85, stamina: 14, lunge: 0.45, guardDrain: 1.6 },
    ],
    heavy: { windup: 27, active: 5, recover: 22, damage: 28, range: 2.2, arc: 100, stamina: 28, lunge: 0.7, armor: true, guardDrain: 1.4 },
  },
  spear: {
    name: "War spear",
    blurb: "Longest reach. Quick thrusts; the heavy is a low sweep (jump it).",
    traits: ["Longest reach", "Fast thrusts", "Low sweep heavy"],
    block: 0.85,
    guardCost: 1,
    blockRecover: 1,
    moveMul: 1.03,
    light: [
      { windup: 11, active: 3, recover: 11, damage: 7, range: 3.0, arc: 22, stamina: 9, lunge: 0.35 },
      { windup: 11, active: 3, recover: 11, damage: 8, range: 3.0, arc: 22, stamina: 9, lunge: 0.35 },
      { windup: 14, active: 4, recover: 14, damage: 11, range: 3.25, arc: 24, stamina: 12, lunge: 1.0 },
    ],
    heavy: { windup: 20, active: 5, recover: 20, damage: 16, range: 2.9, arc: 150, stamina: 22, lunge: 0.3, low: true },
  },
  hammer: {
    name: "War hammer",
    blurb: "Slow and crushing. The heavy smashes straight through a shield.",
    traits: ["Biggest hits", "Heavy breaks any guard", "Slow"],
    block: 0.8,
    guardCost: 1.2,
    blockRecover: 1.3,
    moveMul: 0.92,
    light: [
      { windup: 16, active: 4, recover: 14, damage: 14, range: 2.1, arc: 70, stamina: 14, lunge: 0.4 },
      { windup: 17, active: 4, recover: 16, damage: 16, range: 2.1, arc: 70, stamina: 15, lunge: 0.45 },
    ],
    heavy: { windup: 30, active: 5, recover: 26, damage: 34, range: 2.2, arc: 50, stamina: 32, lunge: 0.6, guardBreak: true, armor: true },
  },
};

const DODGE = { ticks: 12, iframes: 9, dist: 3.4, stamina: 22, cooldown: 6 };
const JUMP = { ticks: 20, height: 0.85, stamina: 12, speed: 3.4, cooldown: 8 };
const SPRINT = { speed: 6.6, drain: 15 };
export const SWITCH_TICKS = 16;
const PARRY_WINDOW = 6;
const COUNTER_TICKS = 24;
const COUNTER_MUL = 1.4;
const BUFFER_TICKS = 8;
const REGEN_DELAY = 20;
/** A held heavy charges up to this long, then lets go by itself. */
export const CHARGE_MAX = 45;
/** Charging past the normal wind-up adds up to this much damage. */
const CHARGE_BONUS = 0.5;

export type DuelAct = "light" | "heavy" | "dodge" | "jump" | "switch";
export const DUEL_ACTS: DuelAct[] = ["light", "heavy", "dodge", "jump", "switch"];

/** Buttons held down (bit flags of DuelInput.hold). */
export const HOLD_ATTACK = 1;
export const HOLD_HEAVY = 2;
export const HOLD_SPRINT = 4;

/** One tick of a player's controls. Movement is a world-space direction, length 0..1. */
export interface DuelInput {
  mx: number;
  mz: number;
  block: boolean;
  lock: boolean;
  /** HOLD_* flags: attack held (keeps attacking), heavy held (charges), sprint held */
  hold: number;
  /** buttons pressed since the last input */
  acts: DuelAct[];
  /** with a "switch": which arsenal slot to draw (-1 = the next one) */
  pick: number;
}
export const NO_INPUT: DuelInput = { mx: 0, mz: 0, block: false, lock: true, hold: 0, acts: [], pick: -1 };

export type FighterState =
  | "idle"
  | "attack"
  | "charge"
  | "block"
  | "dodge"
  | "jump"
  | "stagger"
  | "blockstun"
  | "stunned"
  | "switch"
  | "ko"
  | "victory";

export interface FighterStats {
  hp: number;
  stamina: number;
  /** stamina per second */
  regen: number;
  /** damage multiplier */
  might: number;
}
export const BASE_STATS: FighterStats = { hp: 150, stamina: 100, regen: 20, might: 1 };

export interface FighterSetup {
  name: string;
  /** weapons this champion owns; the first is drawn at the start */
  arsenal: WeaponId[];
  stats?: Partial<FighterStats>;
}

export interface Fighter {
  x: number;
  z: number;
  /** height off the ground (jumps) */
  y: number;
  /** facing, radians; 0 looks along +z */
  yaw: number;
  hp: number;
  st: number;
  state: FighterState;
  /** ticks spent in the current state */
  t: number;
  /** index into arsenal of the weapon in hand */
  weapon: number;
  /** the weapon being drawn during a switch */
  next: number;
  arsenal: WeaponId[];
  stats: FighterStats;
  /** current attack */
  heavy: boolean;
  combo: number;
  hasHit: boolean;
  /** extra damage from charging this heavy (0..CHARGE_BONUS) */
  bonus: number;
  /** length of the current stagger / stun */
  stun: number;
  /** dodge / jump direction */
  dx: number;
  dz: number;
  lock: boolean;
  exhausted: boolean;
  sprint: boolean;
  /** ticks since the block button went down (parry timing) */
  blockAge: number;
  sinceSpend: number;
  counter: number;
  dodgeCd: number;
  jumpCd: number;
  /** speed this tick, m/s, and the stick direction relative to facing (for the walk animation) */
  speed: number;
  fwd: number;
  side: number;
  buffer: DuelAct | null;
  bufferAge: number;
  /** HOLD_* flags as of last tick (edge detection) */
  held: number;
  // match statistics
  dealt: number;
  taken: number;
  swings: number;
  landed: number;
  blocked: number;
  parries: number;
  dodges: number;
  evades: number;
}

export type DuelEvent =
  | { type: "swing"; who: number; heavy: boolean }
  | { type: "charge"; who: number }
  | { type: "hit"; who: number; target: number; dmg: number; heavy: boolean; counter: boolean }
  | { type: "blocked"; who: number; target: number; dmg: number }
  | { type: "parry"; who: number; target: number }
  | { type: "guardbreak"; who: number; target: number }
  | { type: "evade"; who: number }
  | { type: "dodge"; who: number }
  | { type: "jump"; who: number }
  | { type: "land"; who: number }
  | { type: "draw"; who: number; weapon: WeaponId }
  | { type: "switch"; who: number; weapon: WeaponId }
  | { type: "exhausted"; who: number }
  | { type: "ko"; who: number }
  | { type: "fight" }
  | { type: "end" };

/** Events about a fighter's own actions (which a client predicts for its own warrior). */
export const SELF_EVENTS = new Set<DuelEvent["type"]>(["swing", "charge", "dodge", "jump", "land", "draw", "switch", "exhausted"]);

export type DuelPhase = "countdown" | "fight" | "over";
export type DuelEndReason = "ko" | "time" | "forfeit";

export interface DuelResult {
  /** 0 or 1, or -1 for a draw */
  winner: number;
  reason: DuelEndReason;
  ticks: number;
  hp: [number, number];
}

export interface DuelOptions {
  /** practice: no time limit */
  untimed?: boolean;
}

export const weaponOf = (f: Fighter): WeaponId => f.arsenal[f.weapon] ?? f.arsenal[0];
export const attackFor = (weapon: WeaponId, heavy: boolean, combo: number): AttackSpec => {
  const w = WEAPON[weapon];
  return heavy ? w.heavy : w.light[Math.min(combo, w.light.length - 1)];
};
export const attackOf = (f: Fighter): AttackSpec => attackFor(weaponOf(f), f.heavy, f.combo);
export const attackLength = (a: AttackSpec) => a.windup + a.active + a.recover;

const wrap = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
const turnToward = (from: number, to: number, max: number) => {
  const d = wrap(to - from);
  return wrap(from + Math.max(-max, Math.min(max, d)));
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export class Duel {
  readonly fighters: [Fighter, Fighter];
  phase: DuelPhase = "countdown";
  tick = 0;
  /** ticks of fighting so far */
  clock = 0;
  events: DuelEvent[] = [];
  result: DuelResult | null = null;
  readonly untimed: boolean;

  constructor(
    readonly setup: [FighterSetup, FighterSetup],
    opts: DuelOptions = {},
  ) {
    this.untimed = !!opts.untimed;
    this.fighters = [this.spawn(setup[0], -4.2), this.spawn(setup[1], 4.2)];
  }

  private spawn(s: FighterSetup, z: number): Fighter {
    const stats = { ...BASE_STATS, ...(s.stats ?? {}) };
    const arsenal = s.arsenal.filter((w, i) => WEAPONS.includes(w) && s.arsenal.indexOf(w) === i);
    if (!arsenal.length) arsenal.push("sword");
    return {
      x: 0, z, y: 0, yaw: z < 0 ? 0 : Math.PI, hp: stats.hp, st: stats.stamina, state: "idle", t: 0, weapon: 0, next: 0,
      arsenal, stats, heavy: false, combo: 0, hasHit: false, bonus: 0, stun: 0, dx: 0, dz: 0, lock: true,
      exhausted: false, sprint: false, blockAge: 99, sinceSpend: 99, counter: 0, dodgeCd: 0, jumpCd: 0, speed: 0, fwd: 0, side: 0,
      buffer: null, bufferAge: 0, held: 0, dealt: 0, taken: 0, swings: 0, landed: 0, blocked: 0, parries: 0, dodges: 0, evades: 0,
    };
  }

  get timeLeft(): number {
    return this.untimed ? Infinity : Math.max(0, MATCH_TICKS - this.clock) / DUEL_HZ;
  }

  /** Ends the match because a player left or gave up. */
  forfeit(loser: number) {
    if (this.phase === "over") return;
    this.finish(1 - loser, "forfeit");
  }

  /** Advance one tick with both players' controls. */
  step(inputs: [DuelInput, DuelInput]) {
    this.events = [];
    this.tick++;
    if (this.phase === "over") {
      for (const f of this.fighters) f.t++;
      return;
    }
    if (this.phase === "countdown") {
      for (let i = 0; i < 2; i++) this.face(i, 0.2);
      if (this.tick >= COUNTDOWN_TICKS) {
        this.phase = "fight";
        this.events.push({ type: "fight" });
      }
      return;
    }
    this.clock++;
    for (let i = 0; i < 2; i++) this.control(i, inputs[i] ?? NO_INPUT);
    for (let i = 0; i < 2; i++) this.advance(i);
    for (let i = 0; i < 2; i++) this.strike(i);
    this.separate();
    for (const f of this.fighters) this.stamina(f);

    const [a, b] = this.fighters;
    if (a.hp <= 0 || b.hp <= 0) {
      const winner = a.hp <= 0 && b.hp <= 0 ? -1 : a.hp <= 0 ? 1 : 0;
      this.finish(winner, "ko");
    } else if (!this.untimed && this.clock >= MATCH_TICKS) {
      const pa = a.hp / a.stats.hp;
      const pb = b.hp / b.stats.hp;
      // Time: more health left (as a share of maximum) wins; within 1% is a draw.
      this.finish(Math.abs(pa - pb) < 0.01 ? -1 : pa > pb ? 0 : 1, "time");
    }
  }

  private finish(winner: number, reason: DuelEndReason) {
    this.phase = "over";
    this.result = { winner, reason, ticks: this.clock, hp: [r2(this.fighters[0].hp), r2(this.fighters[1].hp)] };
    this.fighters.forEach((f, i) => {
      f.sprint = false;
      if (f.hp <= 0) this.enter(f, "ko");
      else if (i === winner) this.enter(f, "victory");
      else if (f.state !== "ko") this.enter(f, "idle");
    });
    this.events.push({ type: "end" });
  }

  private enter(f: Fighter, s: FighterState) {
    f.state = s;
    f.t = 0;
  }

  private spend(f: Fighter, n: number) {
    f.st = Math.max(0, f.st - n);
    f.sinceSpend = 0;
    if (f.st <= 0 && !f.exhausted) {
      f.exhausted = true;
      this.events.push({ type: "exhausted", who: this.fighters.indexOf(f) });
    }
  }

  private stamina(f: Fighter) {
    f.sinceSpend++;
    if (f.sinceSpend > REGEN_DELAY && f.state !== "attack" && f.state !== "dodge" && f.state !== "charge") {
      const rate = (f.stats.regen / DUEL_HZ) * (f.state === "block" ? 0.5 : 1);
      f.st = Math.min(f.stats.stamina, f.st + rate);
    }
    if (f.exhausted && f.st >= f.stats.stamina * 0.3) f.exhausted = false;
  }

  /** Turn toward the opponent. */
  private face(i: number, rate: number) {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    f.yaw = turnToward(f.yaw, Math.atan2(o.x - f.x, o.z - f.z), rate);
  }

  private canAct(f: Fighter): boolean {
    return f.state === "idle" || f.state === "block";
  }

  private control(i: number, raw: DuelInput) {
    const f = this.fighters[i];
    f.lock = raw.lock;
    let mx = Number.isFinite(raw.mx) ? raw.mx : 0;
    let mz = Number.isFinite(raw.mz) ? raw.mz : 0;
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    const hold = raw.hold | 0;
    const pressed = hold & ~f.held;
    const released = f.held & ~hold;
    f.held = hold;
    for (const a of raw.acts) {
      f.buffer = a;
      f.bufferAge = 0;
    }
    if (f.buffer === "switch") f.next = this.pickSlot(f, raw.pick);
    if (f.buffer && ++f.bufferAge > BUFFER_TICKS) f.buffer = null;
    // Attack held down: keep attacking. It is as if light were pressed every tick, so the next blow (or the next
    // link of the combo) comes out the moment the rules allow it, never sooner.
    if (hold & HOLD_ATTACK && !f.buffer) {
      f.buffer = "light";
      f.bufferAge = BUFFER_TICKS;
    }
    if (f.dodgeCd > 0) f.dodgeCd--;
    if (f.jumpCd > 0) f.jumpCd--;
    if (f.counter > 0) f.counter--;

    // Block: hold to raise the shield. The first few ticks of a fresh guard also parry.
    if (raw.block) f.blockAge = f.blockAge >= 99 ? 1 : f.blockAge + 1;
    else f.blockAge = 99;
    if (f.state === "idle" && raw.block) this.enter(f, "block");
    else if (f.state === "block" && !raw.block) this.enter(f, "idle");

    // Heavy held: charge it; letting go (or charging to the limit) swings.
    if (f.state === "charge") {
      if (released & HOLD_HEAVY || !(hold & HOLD_HEAVY) || f.t >= CHARGE_MAX) {
        this.startAttack(i, true, 0, f.t);
        return;
      }
    } else if (pressed & HOLD_HEAVY) {
      const chainable = f.state === "attack" && !f.heavy && f.t >= this.chainAt(f);
      if ((this.canAct(f) || chainable) && !f.exhausted) {
        this.enter(f, "charge");
        f.sprint = false;
        this.events.push({ type: "charge", who: i });
      } else if (f.exhausted) this.events.push({ type: "exhausted", who: i });
    }

    // Combos: a light press late in a light attack's recovery chains into the next blow (or a heavy finisher).
    if (f.state === "attack" && f.buffer && (f.buffer === "light" || f.buffer === "heavy") && !f.heavy && !f.exhausted) {
      const w = WEAPON[weaponOf(f)];
      if (f.t >= this.chainAt(f) && (f.buffer === "heavy" || f.combo < w.light.length - 1)) {
        const heavy = f.buffer === "heavy";
        f.buffer = null;
        this.startAttack(i, heavy, heavy ? 0 : f.combo + 1);
      }
    }

    if (this.canAct(f) && f.buffer) {
      const act = f.buffer;
      f.buffer = null;
      if (act === "light" || act === "heavy") {
        // An exhausted champion can't swing: back off, or hide behind the shield, until the wind comes back.
        if (f.exhausted) {
          if (!(hold & HOLD_ATTACK)) this.events.push({ type: "exhausted", who: i });
        } else this.startAttack(i, act === "heavy", 0);
      } else if (act === "dodge") {
        if (f.dodgeCd === 0 && !f.exhausted) {
          this.spend(f, DODGE.stamina);
          let dx = mx;
          let dz = mz;
          if (Math.hypot(dx, dz) < 0.2) {
            dx = -Math.sin(f.yaw); // no direction: slide back
            dz = -Math.cos(f.yaw);
          }
          const l = Math.hypot(dx, dz);
          f.dx = dx / l;
          f.dz = dz / l;
          f.sprint = false;
          f.dodges++;
          this.enter(f, "dodge");
          this.events.push({ type: "dodge", who: i });
        }
      } else if (act === "jump") {
        if (f.jumpCd === 0 && f.st >= JUMP.stamina * 0.5) {
          this.spend(f, JUMP.stamina);
          const run = f.sprint ? 1.35 : 1;
          f.dx = mx * run;
          f.dz = mz * run;
          this.enter(f, "jump");
          this.events.push({ type: "jump", who: i });
        }
      } else if (act === "switch") {
        if (f.next !== f.weapon && f.arsenal.length > 1) {
          f.sprint = false;
          this.enter(f, "switch");
          this.events.push({ type: "draw", who: i, weapon: f.arsenal[f.next] });
        }
      }
    }

    // Walking, running and sprinting.
    f.speed = 0;
    const walking = f.state === "idle" || f.state === "block" || f.state === "charge";
    const mag = Math.min(1, Math.hypot(mx, mz));
    f.sprint = walking && f.state === "idle" && !!(hold & HOLD_SPRINT) && mag > 0.4 && !f.exhausted && f.st > 0;
    if (walking) {
      if (mag > 0.08) {
        const dir = Math.atan2(mx, mz);
        let speed: number;
        if (f.sprint) {
          // a flat-out run: you face where you run, whatever the lock-on
          f.yaw = turnToward(f.yaw, dir, 0.32);
          f.fwd = 1;
          f.side = 0;
          speed = SPRINT.speed;
          this.spend(f, SPRINT.drain / DUEL_HZ);
        } else if (f.lock) {
          this.face(i, 0.35);
          const rel = wrap(dir - f.yaw);
          f.fwd = Math.cos(rel);
          f.side = Math.sin(rel);
          speed = f.fwd > 0.3 ? 3.3 : f.fwd < -0.3 ? 2.5 : 3.0;
        } else {
          f.yaw = turnToward(f.yaw, dir, 0.5);
          f.fwd = 1;
          f.side = 0;
          speed = 5.2;
        }
        speed *=
          (f.sprint ? 1 : mag) *
          WEAPON[weaponOf(f)].moveMul *
          (f.exhausted ? 0.75 : 1) *
          (f.state === "block" ? 0.55 : f.state === "charge" ? 0.3 : 1);
        f.x += (Math.sin(dir) * speed) / DUEL_HZ;
        f.z += (Math.cos(dir) * speed) / DUEL_HZ;
        f.speed = speed;
      } else {
        f.fwd = f.side = 0;
        if (f.lock || f.state === "charge") this.face(i, 0.35);
      }
    } else if (f.state === "attack" && f.lock) {
      const a = attackOf(f);
      if (f.t < a.windup) this.face(i, 0.12); // a little tracking while winding up, none once the blow is falling
    }
  }

  /** the tick of a light attack from which the next blow can be chained */
  private chainAt(f: Fighter) {
    const a = attackOf(f);
    return a.windup + a.active + Math.round(a.recover * 0.35);
  }

  private pickSlot(f: Fighter, pick: number) {
    if (Number.isInteger(pick) && pick >= 0 && pick < f.arsenal.length) return pick;
    return (f.weapon + 1) % f.arsenal.length;
  }

  /** `charged`: ticks a heavy was held before release (it already covers that much of the wind-up). */
  private startAttack(i: number, heavy: boolean, combo: number, charged = 0) {
    const f = this.fighters[i];
    f.heavy = heavy;
    f.combo = combo;
    f.hasHit = false;
    f.sprint = false;
    f.swings++;
    const a = attackOf(f);
    const skip = Math.min(charged, a.windup - 4);
    f.bonus = heavy ? Math.min(1, Math.max(0, (charged - (a.windup - 4)) / 24)) * CHARGE_BONUS : 0;
    this.spend(f, a.stamina);
    this.enter(f, "attack");
    f.t = skip;
    this.events.push({ type: "swing", who: i, heavy });
  }

  private advance(i: number) {
    const f = this.fighters[i];
    f.t++;
    switch (f.state) {
      case "attack": {
        const a = attackOf(f);
        // Step into the blow over the last part of the windup and the strike.
        const from = a.windup - 4;
        if (f.t > from && f.t <= a.windup + a.active) {
          const step = a.lunge / (4 + a.active);
          f.x += Math.sin(f.yaw) * step;
          f.z += Math.cos(f.yaw) * step;
          f.speed = (step * DUEL_HZ) / 2;
        }
        if (f.t >= attackLength(a)) {
          this.enter(f, f.blockAge < 99 ? "block" : "idle");
          f.combo = 0;
          f.bonus = 0;
        }
        break;
      }
      case "dodge": {
        // Fast at first, easing out.
        const k = 1 - (f.t - 1) / DODGE.ticks;
        const v = ((DODGE.dist * 2) / DODGE.ticks) * Math.max(0, k);
        f.x += f.dx * v;
        f.z += f.dz * v;
        f.speed = v * DUEL_HZ;
        if (f.t >= DODGE.ticks) {
          this.enter(f, "idle");
          f.dodgeCd = DODGE.cooldown;
        }
        break;
      }
      case "jump": {
        const p = f.t / JUMP.ticks;
        f.y = Math.max(0, 4 * JUMP.height * p * (1 - p));
        f.x += (f.dx * JUMP.speed) / DUEL_HZ;
        f.z += (f.dz * JUMP.speed) / DUEL_HZ;
        f.speed = Math.hypot(f.dx, f.dz) * JUMP.speed;
        if (f.t >= JUMP.ticks) {
          f.y = 0;
          f.jumpCd = JUMP.cooldown;
          this.enter(f, "idle");
          this.events.push({ type: "land", who: i });
        }
        break;
      }
      case "stagger":
      case "blockstun":
      case "stunned":
        if (f.state !== "stunned") {
          // knocked back a little
          const o = this.fighters[1 - i];
          const d = Math.hypot(f.x - o.x, f.z - o.z) || 1;
          const push = (f.dx / DUEL_HZ) * Math.max(0, 1 - f.t / f.stun);
          f.x += ((f.x - o.x) / d) * push;
          f.z += ((f.z - o.z) / d) * push;
        }
        if (f.t >= f.stun) this.enter(f, f.blockAge < 99 ? "block" : "idle");
        break;
      case "switch":
        // Put the weapon away, draw the other; it is in hand from halfway through.
        if (f.t === Math.floor(SWITCH_TICKS / 2)) {
          f.weapon = f.next;
          this.events.push({ type: "switch", who: i, weapon: weaponOf(f) });
        }
        if (f.t >= SWITCH_TICKS) this.enter(f, f.blockAge < 99 ? "block" : "idle");
        break;
    }
    // Keep inside the arena.
    const r = Math.hypot(f.x, f.z);
    if (r > ARENA_R) {
      f.x *= ARENA_R / r;
      f.z *= ARENA_R / r;
    }
  }

  /** Resolve the blow of fighter i, if it is landing this tick. */
  private strike(i: number) {
    const f = this.fighters[i];
    if (f.state !== "attack" || f.hasHit) return;
    const a = attackOf(f);
    if (f.t <= a.windup || f.t > a.windup + a.active) return;
    const o = this.fighters[1 - i];
    if (o.state === "ko") return;
    const dx = o.x - f.x;
    const dz = o.z - f.z;
    const dist = Math.hypot(dx, dz);
    if (dist > a.range + BODY_R) return;
    const off = Math.abs(wrap(Math.atan2(dx, dz) - f.yaw));
    if (off > ((a.arc + 12) * Math.PI) / 180) return;

    // Evaded: inside a dodge's invulnerable part, or in the air over a low sweep.
    if ((o.state === "dodge" && o.t <= DODGE.iframes) || (o.state === "jump" && a.low && o.y > 0.25)) {
      if (f.t === a.windup + a.active) {
        f.hasHit = true;
        o.counter = COUNTER_TICKS;
        o.evades++;
        this.events.push({ type: "evade", who: 1 - i });
      }
      return;
    }
    f.hasHit = true;

    const facingAttacker = Math.abs(wrap(Math.atan2(-dx, -dz) - o.yaw)) < (80 * Math.PI) / 180;
    const guarding = (o.state === "block" || o.state === "blockstun") && facingAttacker;
    const counter = f.counter > 0;
    let dmg = a.damage * f.stats.might * (counter ? COUNTER_MUL : 1) * (1 + f.bonus);
    if (counter) f.counter = 0;

    if (guarding && o.blockAge <= PARRY_WINDOW && o.state === "block") {
      // Parry: no damage, the attacker is thrown off balance and the defender gets a counter window.
      o.parries++;
      o.counter = COUNTER_TICKS;
      f.stun = f.heavy ? 30 : 22;
      f.dx = 0;
      this.enter(f, "stunned");
      this.events.push({ type: "parry", who: 1 - i, target: i });
      return;
    }
    if (guarding && a.guardBreak) {
      dmg *= 0.6;
      this.damage(f, o, dmg, i, true, counter);
      if (o.hp > 0) {
        o.stun = 26;
        o.dx = 1.4;
        this.enter(o, "stagger");
      }
      this.events.push({ type: "guardbreak", who: i, target: 1 - i });
      return;
    }
    if (guarding) {
      const ow = WEAPON[weaponOf(o)];
      const chip = dmg * (1 - ow.block * (1 - (a.pierce ?? 0)));
      this.spend(o, dmg * 1.1 * ow.guardCost * (a.guardDrain ?? 1));
      o.hp = Math.max(0, o.hp - chip);
      o.taken += chip;
      o.blocked++;
      f.dealt += chip;
      if (o.hp <= 0) {
        this.enter(o, "ko");
        this.events.push({ type: "ko", who: 1 - i });
      } else if (o.st <= 0) {
        o.stun = 28;
        o.dx = 1.2;
        this.enter(o, "stagger");
        this.events.push({ type: "guardbreak", who: i, target: 1 - i });
      } else {
        o.stun = Math.round((f.heavy ? 10 : 6) * ow.blockRecover);
        o.dx = f.heavy ? 1.6 : 0.8;
        this.enter(o, "blockstun");
        this.events.push({ type: "blocked", who: i, target: 1 - i, dmg: r2(chip) });
      }
      return;
    }
    // Heavy hits and counters always stagger; light hits stagger unless the target's heavy has armour.
    const ow = WEAPON[weaponOf(o)];
    const armored = ow.heavy.armor && ((o.state === "attack" && o.heavy && o.t <= ow.heavy.windup) || o.state === "charge");
    this.damage(f, o, dmg, i, f.heavy, counter);
    if (o.hp <= 0) return;
    if (!armored || f.heavy) {
      o.stun = f.heavy || counter ? 18 : 10;
      o.dx = f.heavy ? 2.2 : 0.9;
      o.sprint = false;
      this.enter(o, "stagger");
      o.y = 0;
    }
  }

  private damage(f: Fighter, o: Fighter, dmg: number, who: number, heavy: boolean, counter: boolean) {
    o.hp = Math.max(0, o.hp - dmg);
    o.taken += dmg;
    f.dealt += dmg;
    f.landed++;
    this.events.push({ type: "hit", who, target: 1 - who, dmg: r2(dmg), heavy, counter });
    if (o.hp <= 0) {
      this.enter(o, "ko");
      this.events.push({ type: "ko", who: 1 - who });
    }
  }

  private separate() {
    const [a, b] = this.fighters;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const d = Math.hypot(dx, dz);
    const min = BODY_R * 2;
    if (d < min) {
      const nx = d > 1e-4 ? dx / d : 0;
      const nz = d > 1e-4 ? dz / d : 1;
      const push = (min - d) / 2;
      a.x -= nx * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.z += nz * push;
    }
  }

  // ------------------------------------------------------------ network snapshot

  /** The whole state, compactly: enough for a client to pick up the simulation from here (prediction). */
  snapshot(): DuelSnapshot {
    return {
      tick: this.tick,
      clock: this.clock,
      phase: this.phase,
      f: [packFighter(this.fighters[0]), packFighter(this.fighters[1])],
      ev: this.events,
      result: this.result,
    };
  }

  /** Continue from a snapshot (the arsenals and stats come from the setup this Duel was made with). */
  restore(s: DuelSnapshot) {
    this.tick = s.tick;
    this.clock = s.clock;
    this.phase = s.phase;
    this.result = s.result;
    this.events = [];
    unpackFighter(s.f[0], this.fighters[0]);
    unpackFighter(s.f[1], this.fighters[1]);
  }
}

// The packed fighter: every field that changes during a fight, in a fixed order.
const STATES: FighterState[] = ["idle", "attack", "charge", "block", "dodge", "jump", "stagger", "blockstun", "stunned", "switch", "ko", "victory"];
const STATE_CODE = Object.fromEntries(STATES.map((s, i) => [s, i])) as Record<FighterState, number>;
const NUM_FIELDS = [
  "hp", "st", "t", "weapon", "next", "combo", "bonus", "stun", "dx", "dz", "blockAge", "sinceSpend", "counter", "dodgeCd", "jumpCd",
  "speed", "fwd", "side", "bufferAge", "held", "dealt", "taken", "swings", "landed", "blocked", "parries", "dodges", "evades",
] as const;
const BOOL_FIELDS = ["heavy", "hasHit", "lock", "exhausted", "sprint"] as const;
export type FighterTuple = number[];

function packFighter(f: Fighter): FighterTuple {
  let bits = 0;
  BOOL_FIELDS.forEach((k, i) => (bits |= f[k] ? 1 << i : 0));
  const out = [r3(f.x), r3(f.z), r3(f.y), r3(f.yaw), STATE_CODE[f.state], bits, f.buffer ? DUEL_ACTS.indexOf(f.buffer) + 1 : 0];
  for (const k of NUM_FIELDS) out.push(r3(f[k]));
  return out;
}

function unpackFighter(t: FighterTuple, f: Fighter) {
  [f.x, f.z, f.y, f.yaw] = t;
  f.state = STATES[t[4]] ?? "idle";
  BOOL_FIELDS.forEach((k, i) => (f[k] = (t[5] & (1 << i)) !== 0));
  f.buffer = t[6] ? (DUEL_ACTS[t[6] - 1] ?? null) : null;
  NUM_FIELDS.forEach((k, i) => (f[k] = t[7 + i] ?? 0));
  f.weapon = Math.max(0, Math.min(f.arsenal.length - 1, f.weapon | 0));
  f.next = Math.max(0, Math.min(f.arsenal.length - 1, f.next | 0));
}

export interface DuelSnapshot {
  tick: number;
  clock: number;
  phase: DuelPhase;
  f: [FighterTuple, FighterTuple];
  ev: DuelEvent[];
  result: DuelResult | null;
  /** online: the last of your inputs the server has used */
  ack?: number;
}

/** What the renderer needs about one fighter. */
export interface FighterView {
  x: number;
  z: number;
  y: number;
  yaw: number;
  hp: number;
  maxHp: number;
  st: number;
  maxSt: number;
  state: FighterState;
  t: number;
  weapon: WeaponId;
  /** during a switch, the weapon being drawn */
  next: WeaponId;
  heavy: boolean;
  combo: number;
  stun: number;
  speed: number;
  fwd: number;
  side: number;
  exhausted: boolean;
  sprint: boolean;
  lock: boolean;
  counter: boolean;
  bonus: number;
}

export function viewOf(f: Fighter): FighterView {
  return {
    x: f.x, z: f.z, y: f.y, yaw: f.yaw, hp: f.hp, maxHp: f.stats.hp, st: f.st, maxSt: f.stats.stamina, state: f.state, t: f.t,
    weapon: weaponOf(f), next: f.arsenal[f.next] ?? weaponOf(f), heavy: f.heavy, combo: f.combo, stun: f.stun, speed: f.speed,
    fwd: f.fwd, side: f.side, exhausted: f.exhausted, sprint: f.sprint, lock: f.lock, counter: f.counter > 0, bonus: f.bonus,
  };
}

/** Validates and cleans an input that came over the network. */
export function sanitizeInput(raw: unknown): DuelInput {
  const r = (raw ?? {}) as Partial<Record<keyof DuelInput, unknown>>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  const acts = Array.isArray(r.acts) ? (r.acts.filter((a) => DUEL_ACTS.includes(a as DuelAct)).slice(0, 3) as DuelAct[]) : [];
  const hold = typeof r.hold === "number" && Number.isInteger(r.hold) ? r.hold & (HOLD_ATTACK | HOLD_HEAVY | HOLD_SPRINT) : 0;
  const pick = typeof r.pick === "number" && Number.isInteger(r.pick) && r.pick >= -1 && r.pick < 16 ? r.pick : -1;
  return { mx: num(r.mx), mz: num(r.mz), block: r.block === true, lock: r.lock !== false, hold, acts, pick };
}

/** The arsenal a champion fights with: their main weapon first, then the rest they own. */
export function arsenalFor(main: WeaponId, owned: WeaponId[] = WEAPONS): WeaponId[] {
  const m = WEAPONS.includes(main) ? main : "sword";
  return [m, ...owned.filter((w) => w !== m && WEAPONS.includes(w))];
}

// ------------------------------------------------------------ practice opponent

export type BotLevel = "easy" | "medium" | "hard" | "perfect";
export const BOT_LEVELS: BotLevel[] = ["easy", "medium", "hard", "perfect"];

/**
 * How each difficulty plays. Every level obeys exactly the same rules as a player (same health, damage, speed,
 * stamina and timing windows); what changes is how quickly and how well it decides.
 */
interface BotSkill {
  /** ticks from seeing a swing start to acting on it, plus random spread */
  react: number;
  jitter: number;
  /** chance it tries to defend a swing at all */
  defend: number;
  /** of defended swings, the chance it times a parry rather than a plain block */
  parry: number;
  /** of defended swings, the chance it dodges instead */
  dodge: number;
  /** chance it punishes an opening (stun, stagger, whiffed recovery) */
  punish: number;
  /** chance per tick of starting an attack when in range */
  aggro: number;
  /** most blows it chains */
  combo: number;
  heavyMix: number;
  /** stamina it keeps in reserve before attacking */
  reserve: number;
  /** how well it holds its preferred distance (0..1) */
  spacing: number;
  /** how much it learns your habits (0..1) */
  read: number;
  /** chance it jumps a low sweep */
  jumpLow: number;
  /** chance it counter-attacks inside a counter window */
  counter: number;
  /** picks the weapon that suits the fight */
  adapt: boolean;
}

export const BOT_SKILL: Record<BotLevel, BotSkill> = {
  easy: { react: 14, jitter: 8, defend: 0.22, parry: 0, dodge: 0.1, punish: 0.2, aggro: 0.03, combo: 1, heavyMix: 0.1, reserve: 0, spacing: 0.3, read: 0, jumpLow: 0.15, counter: 0.1, adapt: false },
  medium: { react: 9, jitter: 5, defend: 0.5, parry: 0.06, dodge: 0.22, punish: 0.5, aggro: 0.055, combo: 2, heavyMix: 0.18, reserve: 12, spacing: 0.6, read: 0.2, jumpLow: 0.5, counter: 0.4, adapt: false },
  hard: { react: 6, jitter: 3, defend: 0.74, parry: 0.3, dodge: 0.3, punish: 0.8, aggro: 0.075, combo: 3, heavyMix: 0.24, reserve: 26, spacing: 0.85, read: 0.6, jumpLow: 0.85, counter: 0.75, adapt: false },
  perfect: { react: 4, jitter: 2, defend: 0.92, parry: 0.62, dodge: 0.35, punish: 1, aggro: 0.09, combo: 3, heavyMix: 0.3, reserve: 34, spacing: 1, read: 1, jumpLow: 1, counter: 1, adapt: true },
};

type BotMode = "approach" | "attack" | "defend" | "parry" | "dodge" | "counter" | "recover" | "retreat" | "circle";

/**
 * A computer opponent for practice: a small behaviour state machine (approach, attack, defend, parry, dodge,
 * counter, recover, retreat, circle). It sees only what a player could see on screen, and at higher levels it
 * remembers your habits: how long your combos run, whether you lean on heavies, whether you swing from too far.
 */
export class DuelBot {
  private rnd: () => number;
  private skill: BotSkill;
  mode: BotMode = "approach";
  private modeUntil = 0;
  private strafe = 1;
  private reactAt = -1;
  private reaction: "block" | "parry" | "dodge" | "jump" | "none" = "none";
  private blockFrom = 0;
  private blockUntil = 0;
  private wantCombo = 0;
  // what it has learned about the player
  private seenSwing = false;
  private comboRun = 0;
  private comboLens: number[] = [];
  private openers: boolean[] = [];
  private whiffs = 0;
  private swingsSeen = 0;

  constructor(
    private me: number,
    level: BotLevel = "medium",
    seed = 1,
  ) {
    this.skill = BOT_SKILL[level] ?? BOT_SKILL.medium;
    let s = seed >>> 0 || 1;
    this.rnd = () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return ((s >>> 0) % 100000) / 100000;
    };
  }

  /** The player's usual combo length, once it has seen enough (null if it can't tell). */
  private usualCombo(): number | null {
    if (this.comboLens.length < 4) return null;
    const counts = new Map<number, number>();
    for (const n of this.comboLens.slice(-8)) counts.set(n, (counts.get(n) ?? 0) + 1);
    let best = 0;
    let bestN = 0;
    for (const [n, c] of counts) if (c > bestN) [best, bestN] = [n, c];
    return bestN / Math.min(8, this.comboLens.length) >= 0.6 ? best : null;
  }

  private heavyHabit(): number {
    const last = this.openers.slice(-6);
    return last.length < 3 ? 0 : last.filter(Boolean).length / last.length;
  }

  private learn(op: Fighter, dist: number) {
    if (op.state === "attack" && op.t <= 1 && !this.seenSwing) {
      this.seenSwing = true;
      this.swingsSeen++;
      if (op.combo === 0) {
        if (this.comboRun > 0) this.comboLens.push(this.comboRun);
        this.comboRun = 0;
        this.openers.push(op.heavy);
      }
      this.comboRun++;
      if (dist > attackOf(op).range + 0.6) this.whiffs++;
    }
    if (op.state !== "attack" || op.t > 1) this.seenSwing = op.state === "attack";
    if (op.state !== "attack" && this.comboRun > 0 && op.t > 20) {
      this.comboLens.push(this.comboRun);
      this.comboRun = 0;
    }
    if (this.comboLens.length > 16) this.comboLens.shift();
    if (this.openers.length > 12) this.openers.shift();
  }

  input(d: Duel): DuelInput {
    const me = d.fighters[this.me];
    const op = d.fighters[1 - this.me];
    const acts: DuelAct[] = [];
    const out: DuelInput = { mx: 0, mz: 0, block: false, lock: true, hold: 0, acts, pick: -1 };
    if (d.phase !== "fight") return out;
    const sk = this.skill;
    const dx = op.x - me.x;
    const dz = op.z - me.z;
    const dist = Math.hypot(dx, dz);
    const ux = dx / (dist || 1);
    const uz = dz / (dist || 1);
    const myW = WEAPON[weaponOf(me)];
    const reach = myW.light[0].range;
    const opReach = WEAPON[weaponOf(op)].light[0].range;
    if (sk.read > 0) this.learn(op, dist);

    // ---- defend: react to the opponent's swing
    if (op.state === "attack" || op.state === "charge") {
      const a = attackOf(op);
      if ((op.state === "attack" && op.t <= 1 && this.reactAt < d.tick - 2) || (op.state === "charge" && op.t === 1)) {
        this.reactAt = d.tick + sk.react + Math.floor(this.rnd() * sk.jitter);
        let defend = sk.defend;
        let parry = sk.parry;
        let dodge = sk.dodge;
        // learned: their combo usually stops at N, so the Nth blow is the one to parry and punish
        const usual = this.usualCombo();
        if (usual !== null && op.combo + 1 === usual && this.rnd() < sk.read) {
          defend = Math.max(defend, 0.95);
          parry = Math.min(1, parry + 0.3 * sk.read);
        }
        // learned: they lean on heavies, so step out of them and punish the long recovery
        if (op.heavy && this.heavyHabit() > 0.5 && this.rnd() < sk.read) dodge = Math.max(dodge, 0.8);
        const r = this.rnd();
        const out_of_reach = dist > a.range + 1.0;
        if (r > defend || out_of_reach) this.reaction = "none";
        else if (a.low && this.rnd() < sk.jumpLow) this.reaction = "jump";
        else if ((a.guardBreak || (op.heavy && op.state === "charge")) && this.rnd() < Math.max(dodge, sk.read * 0.9)) this.reaction = "dodge";
        else if (this.rnd() < dodge) this.reaction = "dodge";
        else if (this.rnd() < parry && me.st > 10) this.reaction = "parry";
        else this.reaction = "block";
      }
      const impactIn = op.state === "attack" ? a.windup + 1 - op.t : 99;
      if (d.tick >= this.reactAt && this.reaction !== "none") {
        if (this.reaction === "block") {
          this.mode = "defend";
          this.blockUntil = d.tick + impactIn + a.active + 3;
          this.blockFrom = d.tick;
        } else if (this.reaction === "parry" && op.state === "attack") {
          // raise the shield just before the blow lands, so the guard is fresh when it arrives
          this.mode = "parry";
          const lead = 2 + Math.floor(this.rnd() * sk.jitter * 0.8);
          this.blockFrom = d.tick + Math.max(0, impactIn - lead);
          this.blockUntil = this.blockFrom + lead + a.active + 2;
        } else if (this.reaction === "dodge" && impactIn <= 7 + sk.jitter) {
          acts.push("dodge");
          const back = this.rnd() < 0.4;
          const side = this.rnd() < 0.5 ? 1 : -1;
          out.mx = back ? -ux : uz * side;
          out.mz = back ? -uz : -ux * side;
          this.mode = "dodge";
          this.modeUntil = d.tick + 14;
          this.reaction = "none";
          return out;
        } else if (this.reaction === "jump" && impactIn <= 5) {
          acts.push("jump");
          this.reaction = "none";
        }
      }
    }
    if ((this.mode === "defend" || this.mode === "parry") && d.tick < this.blockUntil) {
      out.block = d.tick >= this.blockFrom;
      if (sk.spacing > 0.5 && dist < 1.2) {
        out.mx = -ux * 0.5;
        out.mz = -uz * 0.5;
      }
      return out;
    }
    if (this.mode === "defend" || this.mode === "parry") {
      this.mode = me.counter > 0 ? "counter" : "approach";
      this.reaction = "none";
    }

    // ---- adapt the weapon to the fight (perfect): a hammer against a turtle, a spear against a runner
    if (sk.adapt && me.state === "idle" && dist > reach + 1.5 && this.rnd() < 0.01) {
      const want: WeaponId = op.blocked > op.landed + 4 ? "hammer" : op.dodges > 6 && op.evades > 2 ? "spear" : me.arsenal[0];
      const slot = me.arsenal.indexOf(want);
      if (slot >= 0 && slot !== me.weapon) {
        acts.push("switch");
        out.pick = slot;
        return out;
      }
    }

    // ---- attack: punish openings first, then press when in range and rested
    const opRecovering = op.state === "attack" && op.t > attackOf(op).windup + attackOf(op).active;
    const opOpen = op.state === "stunned" || op.state === "stagger" || opRecovering || (op.exhausted && op.state !== "block");
    const rested = me.st > sk.reserve;
    if (me.state === "idle" || me.state === "block") {
      if (me.counter > 0 && dist < reach + 0.4 && this.rnd() < sk.counter) {
        acts.push(op.state === "stunned" && me.st > 30 ? "heavy" : "light");
        this.wantCombo = Math.max(0, sk.combo - 1);
        this.mode = "counter";
      } else if (opOpen && dist < reach + 0.35 && this.rnd() < sk.punish && !me.exhausted) {
        acts.push(op.state === "stunned" && me.st > 35 && this.rnd() < 0.6 ? "heavy" : "light");
        this.wantCombo = this.rnd() < sk.punish ? sk.combo - 1 : 0;
        this.mode = "attack";
      } else if (dist < reach + 0.15 && rested && !me.exhausted && this.rnd() < sk.aggro) {
        // A blocker gets guard-break heavies; everyone else mostly light strings.
        const vsBlocker = op.state === "block" && myW.heavy.guardBreak;
        acts.push(vsBlocker || this.rnd() < sk.heavyMix ? "heavy" : "light");
        this.wantCombo = Math.floor(this.rnd() * sk.combo);
        this.mode = "attack";
      }
    } else if (me.state === "attack" && this.wantCombo > 0 && !me.heavy) {
      const a = attackOf(me);
      const opBlocking = op.state === "block" || op.state === "blockstun";
      // smart players stop a string that is being blocked rather than feed the parry
      const keepGoing = !opBlocking || this.rnd() > sk.read * 0.7;
      if (me.t >= a.windup + a.active + Math.round(a.recover * 0.4) && me.st > sk.reserve * 0.5) {
        if (keepGoing) acts.push("light");
        this.wantCombo--;
      }
    }

    // ---- footwork: keep the right distance, circle, back off to get your wind back
    const tired = me.st < Math.max(20, sk.reserve) || me.exhausted;
    if (tired && sk.spacing > 0.4) this.mode = "recover";
    else if (this.mode === "recover" && me.st > sk.reserve + 25) this.mode = "approach";
    if (d.tick >= this.modeUntil) {
      this.strafe = this.rnd() < 0.5 ? 1 : -1;
      this.modeUntil = d.tick + 14 + Math.floor(this.rnd() * 26);
      if (this.mode === "dodge" || this.mode === "counter" || this.mode === "attack") this.mode = "approach";
      if (this.mode === "approach" && dist < reach + 0.2 && this.rnd() < 0.35) this.mode = "circle";
      else if (this.mode === "circle") this.mode = "approach";
    }
    // learned: they swing from too far, so wait just outside their reach for the whiff
    const baiting = sk.read > 0.5 && this.swingsSeen > 6 && this.whiffs / this.swingsSeen > 0.3;
    let want = reach - 0.2;
    if (this.mode === "recover") want = Math.max(reach, opReach) + 1.8;
    else if (baiting && !opOpen) want = opReach + 0.35;
    else if (opReach > reach + 0.4 && sk.spacing > 0.7) want = reach - 0.45; // get inside a spear
    let mx = 0;
    let mz = 0;
    const slack = 0.25 + (1 - sk.spacing) * 0.6;
    if (dist > want + slack) {
      mx = ux;
      mz = uz;
    } else if (dist < want - slack) {
      mx = -ux;
      mz = -uz;
    }
    if (this.mode === "circle" || this.mode === "recover") {
      mx += uz * this.strafe * 0.8;
      mz += -ux * this.strafe * 0.8;
    } else {
      mx += uz * this.strafe * 0.35;
      mz += -ux * this.strafe * 0.35;
    }
    if (dist > reach + 3) {
      mx = ux;
      mz = uz;
    }
    out.mx = out.mx || mx;
    out.mz = out.mz || mz;
    // Stay away from the wall.
    const rr = Math.hypot(me.x, me.z);
    if (rr > ARENA_R - 1.5) {
      out.mx -= (me.x / rr) * 0.8;
      out.mz -= (me.z / rr) * 0.8;
    }
    // recovering hard levels keep the shield up while backing off
    if (this.mode === "recover" && sk.spacing > 0.7 && dist < opReach + 0.8 && !me.exhausted) out.block = true;
    // the easy bot fiddles with its weapons now and then
    if (!sk.adapt && me.state === "idle" && this.rnd() < 0.0015) acts.push("switch");
    return out;
  }
}
