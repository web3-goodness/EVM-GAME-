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
/** ranked regulation time; practice has no clock */
export const DUEL_SECONDS = 300;
export const MATCH_TICKS = DUEL_SECONDS * DUEL_HZ;
export const COUNTDOWN_TICKS = 3 * DUEL_HZ;
/** Fighters stay inside this circle (metres). */
/** playable radius, metres: room to retreat, circle and reposition */
export const ARENA_R = 15;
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
      { windup: 12, active: 3, recover: 10, damage: 7, range: 2.15, arc: 75, stamina: 10, lunge: 0.45 },
      { windup: 11, active: 3, recover: 10, damage: 7.5, range: 2.15, arc: 75, stamina: 10, lunge: 0.45 },
      { windup: 13, active: 4, recover: 14, damage: 10, range: 2.35, arc: 30, stamina: 12, lunge: 0.9 },
    ],
    heavy: { windup: 22, active: 4, recover: 23, damage: 18, range: 2.25, arc: 60, stamina: 24, lunge: 0.8 },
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
      { windup: 13, active: 3, recover: 11, damage: 7.5, range: 2.45, arc: 70, stamina: 11, lunge: 0.45 },
      { windup: 13, active: 3, recover: 12, damage: 8.5, range: 2.45, arc: 70, stamina: 11, lunge: 0.45 },
      { windup: 15, active: 4, recover: 15, damage: 11, range: 2.65, arc: 22, stamina: 13, lunge: 0.95 },
    ],
    heavy: { windup: 24, active: 4, recover: 25, damage: 19, range: 2.75, arc: 18, stamina: 25, lunge: 1.0, pierce: 0.5 },
  },
  axe: {
    name: "Bearded axe",
    blurb: "Hits hard and hooks shields: blocked attacks drain stamina. Heavy can't be interrupted.",
    traits: ["High damage", "Drains a blocker's stamina", "Unstoppable heavy"],
    block: 0.8,
    guardCost: 1.1,
    blockRecover: 1.15,
    moveMul: 0.97,
    light: [
      { windup: 14, active: 4, recover: 12, damage: 9.5, range: 2.05, arc: 85, stamina: 13, lunge: 0.4, guardDrain: 1.3 },
      { windup: 15, active: 4, recover: 14, damage: 11, range: 2.05, arc: 85, stamina: 14, lunge: 0.45, guardDrain: 1.3 },
    ],
    heavy: { windup: 27, active: 5, recover: 27, damage: 25, range: 2.2, arc: 100, stamina: 28, lunge: 0.7, armor: true, guardDrain: 1.4 },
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
      { windup: 11, active: 3, recover: 11, damage: 6, range: 3.0, arc: 22, stamina: 9, lunge: 0.35 },
      { windup: 11, active: 3, recover: 11, damage: 7, range: 3.0, arc: 22, stamina: 9, lunge: 0.35 },
      { windup: 14, active: 4, recover: 14, damage: 9.5, range: 3.25, arc: 24, stamina: 12, lunge: 1.0 },
    ],
    heavy: { windup: 20, active: 5, recover: 25, damage: 14.5, range: 2.9, arc: 150, stamina: 22, lunge: 0.3, low: true },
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
      { windup: 16, active: 4, recover: 14, damage: 12, range: 2.1, arc: 70, stamina: 14, lunge: 0.4 },
      { windup: 17, active: 4, recover: 16, damage: 13.5, range: 2.1, arc: 70, stamina: 15, lunge: 0.45 },
    ],
    heavy: { windup: 30, active: 5, recover: 31, damage: 30.5, range: 2.2, arc: 50, stamina: 32, lunge: 0.6, guardBreak: true, armor: true },
  },
};

const DODGE = { ticks: 12, iframes: 9, dist: 3.4, stamina: 22, cooldown: 6 };
const JUMP = { ticks: 20, height: 0.85, stamina: 12, speed: 3.4, cooldown: 8 };
const SPRINT = { speed: 6.6, drain: 15 };
/**
 * Footwork. The stick is analogue: a small push walks, more jogs, all the way runs. Speeds change through
 * acceleration, not instantly. Locked on, backing off and side-stepping are a little slower than going forward.
 */
export const MOVE = { walk: 1.5, jog: 3.4, run: 5.2, accel: 30, decel: 38, back: 0.72, strafe: 0.9 };
/** stick deflection to ground speed (m/s) */
export function moveSpeed(mag: number): number {
  if (mag <= 0.08) return 0;
  if (mag < 0.4) return MOVE.walk * (0.55 + (0.45 * (mag - 0.08)) / 0.32);
  if (mag < 0.75) return MOVE.walk + ((MOVE.jog - MOVE.walk) * (mag - 0.4)) / 0.35;
  return MOVE.jog + (MOVE.run - MOVE.jog) * Math.min(1, (mag - 0.75) / 0.25);
}
/**
 * Unanswered hits in a row do less and less: a string of blows can't take half your health before you can react.
 * The run resets once you go CHAIN_RESET ticks without being hit.
 */
const CHAIN_STEP = 0.14;
const CHAIN_FLOOR = 0.55;
const CHAIN_RESET = 45;
export const SWITCH_TICKS = 16;
const PARRY_WINDOW = 6;
/** a fresh guard can parry only this often: mashing the shield doesn't keep a parry window open */
const PARRY_COOLDOWN = 24;
const COUNTER_TICKS = 24;
const COUNTER_MUL = 1.4;
const BUFFER_TICKS = 8;
const REGEN_DELAY = 20;
/** A held heavy charges up to this long, then lets go by itself. */
export const CHARGE_MAX = 45;
/** Charging past the normal wind-up adds up to this much damage. */
const CHARGE_BONUS = 0.5;

export type DuelAct = "light" | "heavy" | "dodge" | "jump" | "switch" | "target";
export const DUEL_ACTS: DuelAct[] = ["light", "heavy", "dodge", "jump", "switch", "target"];

/**
 * Where a clean hit landed and how hard (decided here, in the shared rules, so the server is the judge of it).
 * Zones: 1 head, 2 torso, 3 arm, 4 leg. Severity: 1 light, 2 medium, 3 heavy, 4 critical.
 */
export type HitZone = 1 | 2 | 3 | 4;
export const ZONE_NAMES = ["", "head", "torso", "arm", "leg"] as const;
// where a blow lands changes the reaction (and legs slow you), not the damage: that stays the weapon's, for balance
const ZONE_DMG = [1, 1, 1, 1, 1];
/** A knockdown: thrown to the ground, then back up. Untouchable meanwhile (no hitting a fighter who's down). */
export const DOWN_TICKS = 36;
export const RISE_TICKS = 30;
/** a fighter can be knocked down only this often */
const KNOCKDOWN_COOLDOWN = 8 * 30;
/** kneeling to pick a dropped weapon back up */
export const PICKUP_TICKS = 22;
/** how close you must be to a dropped weapon to pick it up, metres */
export const PICKUP_REACH = 0.85;
/** after a knockdown or a blow to the legs: slower on your feet, slower to get your wind back */
const WEAK = { afterRise: 75, leg: 50, move: 0.85, regen: 0.6 };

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
  | "victory"
  | "down"
  | "rise"
  | "pickup";

export interface FighterStats {
  hp: number;
  stamina: number;
  /** stamina per second */
  regen: number;
  /** damage multiplier */
  might: number;
}
export const BASE_STATS: FighterStats = { hp: 280, stamina: 100, regen: 22, might: 1 };

export interface FighterSetup {
  name: string;
  /** weapons this champion owns; the first is drawn at the start */
  arsenal: WeaponId[];
  stats?: Partial<FighterStats>;
  /** side: 0 or 1 (practice can put several on a side); defaults to the slot */
  team?: number;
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
  /** ground velocity, m/s (walking accelerates and slows rather than snapping) */
  vx: number;
  vz: number;
  /** unanswered hits taken in a row, and ticks since the last */
  chain: number;
  chainAge: number;
  /** ticks before a fresh guard can parry again */
  parryCd: number;
  /** side (fixed), the fighter faced and attacked, and who last hit you */
  team: number;
  target: number;
  by: number;
  /** the last clean hit taken: zone (HitZone, 0 none), severity (1..4) and ticks since */
  zone: number;
  sev: number;
  hurt: number;
  /** ticks before you can be knocked down again; ticks of weakness left */
  kdCd: number;
  weak: number;
  /** the arsenal slot of a weapon lying on the ground (-1: none), and where */
  dropped: number;
  dropX: number;
  dropZ: number;
  // match statistics
  dealt: number;
  taken: number;
  swings: number;
  landed: number;
  blocked: number;
  parries: number;
  dodges: number;
  evades: number;
  /** strings of two or more hits landed */
  combos: number;
}

export type DuelEvent =
  | { type: "swing"; who: number; heavy: boolean }
  | { type: "charge"; who: number }
  | { type: "hit"; who: number; target: number; dmg: number; heavy: boolean; counter: boolean; zone: HitZone; sev: number }
  | { type: "down"; who: number }
  | { type: "rise"; who: number }
  | { type: "disarm"; who: number; weapon: WeaponId }
  | { type: "pickup"; who: number; weapon: WeaponId }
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
export const SELF_EVENTS = new Set<DuelEvent["type"]>(["swing", "charge", "dodge", "jump", "land", "draw", "switch", "exhausted", "pickup"]);

export type DuelPhase = "countdown" | "fight" | "over";
export type DuelEndReason = "ko" | "time" | "forfeit";

export interface DuelResult {
  /** the winning side (0 or 1; in a 1v1 the same as the fighter), or -1 for a draw */
  winner: number;
  reason: DuelEndReason;
  ticks: number;
  /** each fighter's health at the end */
  hp: number[];
}

export interface DuelOptions {
  /** practice: no time limit */
  untimed?: boolean;
  /** a knockdown also knocks the weapon out of your hand (practice; ranked leaves it off) */
  disarm?: boolean;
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
  readonly fighters: Fighter[];
  phase: DuelPhase = "countdown";
  tick = 0;
  /** ticks of fighting so far */
  clock = 0;
  events: DuelEvent[] = [];
  result: DuelResult | null = null;
  readonly untimed: boolean;
  readonly disarm: boolean;

  /**
   * Two fighters for a duel (ranked is always one against one). Practice can add more on a side: each side lines
   * up facing the other.
   */
  constructor(
    readonly setup: FighterSetup[],
    opts: DuelOptions = {},
  ) {
    this.untimed = !!opts.untimed;
    this.disarm = !!opts.disarm;
    const teams = setup.map((s, i) => (s.team === 0 || s.team === 1 ? s.team : Math.min(1, i)));
    const count = [teams.filter((t) => t === 0).length, teams.filter((t) => t === 1).length];
    const seen = [0, 0];
    this.fighters = setup.map((s, i) => {
      const t = teams[i];
      const k = seen[t]++;
      const n = count[t];
      // a line abreast, the middle a little forward
      const x = (k - (n - 1) / 2) * 2.4;
      const z = (t === 0 ? -4.2 : 4.2) * (1 + Math.abs(x) * 0.04);
      const f = this.spawn(s, z, x);
      f.team = t;
      return f;
    });
    this.fighters.forEach((f, i) => (f.target = this.nearestEnemy(i)));
  }

  private spawn(s: FighterSetup, z: number, x = 0): Fighter {
    const stats = { ...BASE_STATS, ...(s.stats ?? {}) };
    const arsenal = s.arsenal.filter((w, i) => WEAPONS.includes(w) && s.arsenal.indexOf(w) === i);
    if (!arsenal.length) arsenal.push("sword");
    return {
      x, z, y: 0, yaw: z < 0 ? 0 : Math.PI, hp: stats.hp, st: stats.stamina, state: "idle", t: 0, weapon: 0, next: 0,
      arsenal, stats, heavy: false, combo: 0, hasHit: false, bonus: 0, stun: 0, dx: 0, dz: 0, lock: true,
      exhausted: false, sprint: false, blockAge: 99, sinceSpend: 99, counter: 0, dodgeCd: 0, jumpCd: 0, speed: 0, fwd: 0, side: 0,
      buffer: null, bufferAge: 0, held: 0, dealt: 0, taken: 0, swings: 0, landed: 0, blocked: 0, parries: 0, dodges: 0, evades: 0,
      vx: 0, vz: 0, chain: 0, chainAge: 99, combos: 0, parryCd: 0,
      team: 0, target: 0, by: 0, zone: 0, sev: 0, hurt: 999, kdCd: 0, weak: 0, dropped: -1, dropX: 0, dropZ: 0,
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

  /** Advance one tick with every fighter's controls. */
  step(inputs: DuelInput[]) {
    this.events = [];
    this.tick++;
    const n = this.fighters.length;
    if (this.phase === "over") {
      for (const f of this.fighters) f.t++;
      return;
    }
    if (this.phase === "countdown") {
      for (let i = 0; i < n; i++) this.face(i, 0.2);
      if (this.tick >= COUNTDOWN_TICKS) {
        this.phase = "fight";
        this.events.push({ type: "fight" });
      }
      return;
    }
    this.clock++;
    for (let i = 0; i < n; i++) this.control(i, inputs[i] ?? NO_INPUT);
    for (let i = 0; i < n; i++) this.advance(i);
    for (let i = 0; i < n; i++) this.strike(i);
    this.separate();
    for (const f of this.fighters) this.stamina(f);

    // a side loses when every one of its fighters is down
    const standing = [0, 1].map((t) => this.fighters.some((f) => f.team === t && f.hp > 0));
    if (!standing[0] || !standing[1]) {
      this.finish(!standing[0] && !standing[1] ? -1 : standing[0] ? 0 : 1, "ko");
    } else if (!this.untimed && this.clock >= MATCH_TICKS) {
      const share = (t: number) => {
        const fs = this.fighters.filter((f) => f.team === t);
        return fs.reduce((s, f) => s + f.hp, 0) / fs.reduce((s, f) => s + f.stats.hp, 0);
      };
      const pa = share(0);
      const pb = share(1);
      // Time: more health left (as a share of maximum) wins; within 1% is a draw.
      this.finish(Math.abs(pa - pb) < 0.01 ? -1 : pa > pb ? 0 : 1, "time");
    }
  }

  private finish(winner: number, reason: DuelEndReason) {
    this.phase = "over";
    this.result = { winner, reason, ticks: this.clock, hp: this.fighters.map((f) => r2(f.hp)) };
    this.fighters.forEach((f) => {
      f.sprint = false;
      if (f.hp <= 0) this.enter(f, "ko");
      else if (f.team === winner) this.enter(f, "victory");
      else if (f.state !== "ko") this.enter(f, "idle");
    });
    this.events.push({ type: "end" });
  }

  /** the nearest enemy still standing (or the current target if none is) */
  nearestEnemy(i: number, exclude = -1): number {
    const f = this.fighters[i];
    let best = -1;
    let bestD = Infinity;
    this.fighters.forEach((o, j) => {
      if (o.team === f.team || o.hp <= 0 || j === exclude) return;
      // prefer who you're already facing
      const off = Math.abs(wrap(Math.atan2(o.x - f.x, o.z - f.z) - f.yaw));
      const d = Math.hypot(o.x - f.x, o.z - f.z) + off * 1.2;
      if (d < bestD) [best, bestD] = [j, d];
    });
    return best >= 0 ? best : f.target;
  }

  /** switch to the next enemy, going round clockwise from the one you face */
  private nextTarget(i: number) {
    const f = this.fighters[i];
    const list = this.fighters
      .map((o, j) => ({ j, o, a: wrap(Math.atan2(o.x - f.x, o.z - f.z) - Math.atan2(this.fighters[f.target].x - f.x, this.fighters[f.target].z - f.z)) }))
      .filter((e) => e.o.team !== f.team && e.o.hp > 0 && e.j !== f.target)
      .sort((p, q) => ((p.a + Math.PI * 2) % (Math.PI * 2)) - ((q.a + Math.PI * 2) % (Math.PI * 2)));
    if (list.length) f.target = list[0].j;
  }

  private chooseTarget(i: number) {
    const f = this.fighters[i];
    const t = this.fighters[f.target];
    if (!t || t.team === f.team || t.hp <= 0 || !f.lock) f.target = this.nearestEnemy(i);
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
    if (++f.chainAge > CHAIN_RESET) f.chain = 0;
    f.sinceSpend++;
    if (f.hurt < 999) f.hurt++;
    if (f.kdCd > 0) f.kdCd--;
    if (f.weak > 0) f.weak--;
    if (f.sinceSpend > REGEN_DELAY && f.state !== "attack" && f.state !== "dodge" && f.state !== "charge" && f.state !== "down") {
      const rate = (f.stats.regen / DUEL_HZ) * (f.state === "block" ? 0.25 : 1) * (f.weak > 0 ? WEAK.regen : 1); // holding a shield up is tiring
      f.st = Math.min(f.stats.stamina, f.st + rate);
    }
    if (f.exhausted && f.st >= f.stats.stamina * 0.3) f.exhausted = false;
  }

  /** Turn toward your target. */
  private face(i: number, rate: number) {
    const f = this.fighters[i];
    const o = this.fighters[f.target];
    if (!o || o === f) return;
    f.yaw = turnToward(f.yaw, Math.atan2(o.x - f.x, o.z - f.z), rate);
  }

  /** your weapon is on the ground */
  private disarmed(f: Fighter) {
    return f.dropped >= 0 && f.dropped === f.weapon;
  }
  private nearDrop(f: Fighter) {
    return f.dropped >= 0 && Math.hypot(f.dropX - f.x, f.dropZ - f.z) <= PICKUP_REACH;
  }

  private canAct(f: Fighter): boolean {
    return f.state === "idle" || f.state === "block";
  }

  private control(i: number, raw: DuelInput) {
    const f = this.fighters[i];
    f.lock = raw.lock;
    if (raw.acts.includes("target")) this.nextTarget(i);
    this.chooseTarget(i);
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
      if (a === "target") continue;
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
    if (f.parryCd > 0) f.parryCd--;
    if (raw.block) {
      if (f.blockAge >= 99) {
        // a fresh guard: it can parry, unless you tried one a moment ago
        f.blockAge = f.parryCd > 0 ? PARRY_WINDOW + 1 : 1;
        if (f.parryCd === 0) f.parryCd = PARRY_COOLDOWN;
      } else f.blockAge = Math.min(98, f.blockAge + 1);
    } else f.blockAge = 99;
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
      if ((this.canAct(f) || chainable) && !f.exhausted && !this.disarmed(f)) {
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
      if ((act === "light" || act === "heavy") && this.disarmed(f)) {
        // no weapon in hand: an attack press beside it picks it back up
        if (this.nearDrop(f)) {
          f.sprint = false;
          this.enter(f, "pickup");
        }
      } else if (act === "light" || act === "heavy") {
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
        if (f.next === f.dropped && f.dropped !== f.weapon) {
          // the weapon you want is the one on the ground: go and get it
          if (this.nearDrop(f)) {
            f.sprint = false;
            this.enter(f, "pickup");
          }
        } else if (f.next !== f.weapon && f.arsenal.length > 1) {
          f.sprint = false;
          this.enter(f, "switch");
          this.events.push({ type: "draw", who: i, weapon: f.arsenal[f.next] });
        }
      }
    }

    // Walking, running and sprinting: free movement anywhere in the arena. Lock-on only decides which way you
    // face (the rival) and the camera; it never holds you near them or pulls you in.
    const walking = f.state === "idle" || f.state === "block" || f.state === "charge";
    const mag = Math.min(1, Math.hypot(mx, mz));
    f.sprint = walking && f.state === "idle" && !!(hold & HOLD_SPRINT) && mag > 0.4 && !f.exhausted && f.st > 0;
    let tvx = 0;
    let tvz = 0;
    if (walking) {
      if (mag > 0.08) {
        const dir = Math.atan2(mx, mz);
        let speed: number;
        if (f.sprint) {
          // a flat-out run: you face where you run, whatever the lock-on
          f.yaw = turnToward(f.yaw, dir, 0.32);
          speed = SPRINT.speed;
          this.spend(f, SPRINT.drain / DUEL_HZ);
        } else if (f.lock && (mag <= 0.8 || f.state !== "idle")) {
          // locked on and walking or jogging: keep your eyes (and shield) on the rival, step any way you like
          this.face(i, 0.35);
          const rel = wrap(dir - f.yaw);
          speed = moveSpeed(mag) * (Math.cos(rel) < -0.3 ? MOVE.back : Math.abs(Math.sin(rel)) > 0.7 ? MOVE.strafe : 1);
        } else {
          // free, or locked on but running: turn and go
          f.yaw = turnToward(f.yaw, dir, 0.45);
          speed = moveSpeed(mag);
        }
        speed *=
          WEAPON[weaponOf(f)].moveMul *
          (f.exhausted ? 0.75 : 1) *
          (f.weak > 0 ? WEAK.move : 1) *
          (f.state === "block" ? 0.55 : f.state === "charge" ? 0.3 : 1);
        tvx = Math.sin(dir) * speed;
        tvz = Math.cos(dir) * speed;
      } else if (f.lock || f.state === "charge") this.face(i, 0.35);
      // ease toward the wanted velocity: quick to start and stop, but never a snap
      const ax = tvx - f.vx;
      const az = tvz - f.vz;
      const gap = Math.hypot(ax, az);
      const speeding = tvx * tvx + tvz * tvz >= f.vx * f.vx + f.vz * f.vz;
      const rate = (speeding ? MOVE.accel : MOVE.decel) / DUEL_HZ;
      if (gap <= rate) {
        f.vx = tvx;
        f.vz = tvz;
      } else {
        f.vx += (ax / gap) * rate;
        f.vz += (az / gap) * rate;
      }
      f.x += f.vx / DUEL_HZ;
      f.z += f.vz / DUEL_HZ;
      f.speed = Math.hypot(f.vx, f.vz);
      // the legs follow the real motion relative to facing (no sliding feet while speeding up or turning)
      if (f.speed > 0.05) {
        const rel = wrap(Math.atan2(f.vx, f.vz) - f.yaw);
        f.fwd = Math.cos(rel);
        f.side = Math.sin(rel);
      } else f.fwd = f.side = 0;
    } else {
      f.vx = f.vz = 0;
      f.speed = 0;
      f.fwd = f.side = 0;
      if (f.state === "attack") {
        const a = attackOf(f);
        const o = this.fighters[f.target] ?? f;
        if (f.lock) {
          // locked on: turn onto the rival as the blow winds up, no tracking once it is falling
          if (f.t < a.windup) this.face(i, f.t < 5 ? 0.28 : 0.12);
        } else if (f.t < a.windup) {
          // free: a gentle aim assist, only for a rival already roughly in front of you and close
          const off = Math.abs(wrap(Math.atan2(o.x - f.x, o.z - f.z) - f.yaw));
          if (off < 0.9 && Math.hypot(o.x - f.x, o.z - f.z) < a.range + 1.2) this.face(i, 0.08);
        }
      }
    }
  }

  /** the tick of a light attack from which the next blow can be chained */
  private chainAt(f: Fighter) {
    const a = attackOf(f);
    return a.windup + a.active + Math.round(a.recover * 0.35);
  }

  private pickSlot(f: Fighter, pick: number) {
    if (Number.isInteger(pick) && pick >= 0 && pick < f.arsenal.length) return pick;
    let n = (f.weapon + 1) % f.arsenal.length;
    // "next weapon" skips the one lying on the ground (unless it's the only other one)
    if (n === f.dropped && f.arsenal.length > 2) n = (n + 1) % f.arsenal.length;
    return n;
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
          const o = this.fighters[f.by] ?? this.fighters[f.target];
          const d = Math.hypot(f.x - o.x, f.z - o.z) || 1;
          const push = (f.dx / DUEL_HZ) * Math.max(0, 1 - f.t / f.stun);
          f.x += ((f.x - o.x) / d) * push;
          f.z += ((f.z - o.z) / d) * push;
        }
        if (f.t >= f.stun) this.enter(f, f.blockAge < 99 ? "block" : "idle");
        break;
      case "down": {
        // thrown down, sliding back a little at first; then up again
        const o = this.fighters[f.by] ?? this.fighters[f.target];
        if (f.t <= 10 && o) {
          const d = Math.hypot(f.x - o.x, f.z - o.z) || 1;
          const push = (f.dx / DUEL_HZ) * (1 - f.t / 10);
          f.x += ((f.x - o.x) / d) * push;
          f.z += ((f.z - o.z) / d) * push;
        }
        if (f.t >= DOWN_TICKS) {
          this.enter(f, "rise");
          this.events.push({ type: "rise", who: i });
        }
        break;
      }
      case "rise":
        if (f.t >= RISE_TICKS) {
          f.weak = Math.max(f.weak, WEAK.afterRise);
          this.enter(f, f.blockAge < 99 ? "block" : "idle");
        }
        break;
      case "pickup":
        if (f.t === Math.floor(PICKUP_TICKS * 0.55)) {
          const slot = f.dropped;
          f.dropped = -1;
          if (slot >= 0) {
            f.weapon = slot;
            f.next = slot;
            this.events.push({ type: "pickup", who: i, weapon: weaponOf(f) });
          }
        }
        if (f.t >= PICKUP_TICKS) this.enter(f, "idle");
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
    // the nearest enemy inside the blow's reach and arc (never a friend, and never one already on the ground)
    let oi = -1;
    let best = Infinity;
    this.fighters.forEach((c, j) => {
      if (c.team === f.team || c.state === "ko" || c.state === "down" || c.state === "rise") return;
      const d = Math.hypot(c.x - f.x, c.z - f.z);
      if (d > a.range + BODY_R) return;
      if (Math.abs(wrap(Math.atan2(c.x - f.x, c.z - f.z) - f.yaw)) > ((a.arc + 12) * Math.PI) / 180) return;
      if (d < best) [oi, best] = [j, d];
    });
    if (oi < 0) return;
    const o = this.fighters[oi];
    const dx = o.x - f.x;
    const dz = o.z - f.z;

    // Evaded: inside a dodge's invulnerable part, or in the air over a low sweep.
    if ((o.state === "dodge" && o.t <= DODGE.iframes) || (o.state === "jump" && a.low && o.y > 0.25)) {
      if (f.t === a.windup + a.active) {
        f.hasHit = true;
        o.counter = COUNTER_TICKS;
        o.evades++;
        this.events.push({ type: "evade", who: oi });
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
      this.events.push({ type: "parry", who: oi, target: i });
      return;
    }
    if (guarding && a.guardBreak) {
      dmg *= 0.6;
      o.by = i;
      this.damage(f, o, dmg, i, oi, true, counter, 2, 3);
      if (o.hp > 0) {
        o.stun = 26;
        o.dx = 1.4;
        this.enter(o, "stagger");
      }
      this.events.push({ type: "guardbreak", who: i, target: oi });
      return;
    }
    if (guarding) {
      const ow = WEAPON[weaponOf(o)];
      const chip = dmg * (1 - ow.block * (1 - (a.pierce ?? 0)));
      this.spend(o, dmg * 1.4 * ow.guardCost * (a.guardDrain ?? 1));
      o.hp = Math.max(0, o.hp - chip);
      o.taken += chip;
      o.blocked++;
      f.dealt += chip;
      if (o.hp <= 0) {
        this.enter(o, "ko");
        this.events.push({ type: "ko", who: oi });
      } else if (o.st <= 0) {
        o.by = i;
        o.stun = 28;
        o.dx = 1.2;
        this.enter(o, "stagger");
        this.events.push({ type: "guardbreak", who: i, target: oi });
      } else {
        o.by = i;
        o.stun = Math.round((f.heavy ? 10 : 6) * ow.blockRecover);
        o.dx = f.heavy ? 1.6 : 0.8;
        this.enter(o, "blockstun");
        this.events.push({ type: "blocked", who: i, target: oi, dmg: r2(chip) });
      }
      return;
    }
    // Heavy hits and counters always stagger; light hits stagger unless the target's heavy has armour.
    const ow = WEAPON[weaponOf(o)];
    const armored = ow.heavy.armor && ((o.state === "attack" && o.heavy && o.t <= ow.heavy.windup) || o.state === "charge");
    dmg *= Math.max(CHAIN_FLOOR, 1 - CHAIN_STEP * o.chain);
    if (o.chain === 1) f.combos++;
    o.chain++;
    o.chainAge = 0;
    // where it landed and how hard
    const w = weaponOf(f);
    const zone: HitZone = a.low ? 4 : f.heavy && (w === "hammer" || w === "axe" || w === "sword") ? 1 : a.arc <= 30 ? 2 : f.swings % 3 === 2 ? 3 : 2;
    dmg *= ZONE_DMG[zone];
    const sev = f.heavy ? (counter || f.bonus >= 0.3 || o.hp - dmg < o.stats.hp * 0.2 ? 4 : 3) : counter || f.combo >= 2 ? 2 : 1;
    o.by = i;
    this.damage(f, o, dmg, i, oi, f.heavy, counter, zone, sev);
    if (o.hp <= 0) return;
    if (zone === 4) o.weak = Math.max(o.weak, WEAK.leg);
    if (sev === 4 && o.kdCd === 0) {
      // a critical blow knocks them off their feet (and, in practice, the weapon out of their hand)
      o.kdCd = KNOCKDOWN_COOLDOWN;
      o.sprint = false;
      o.y = 0;
      o.dx = 2.6;
      o.chain = 0;
      this.enter(o, "down");
      this.events.push({ type: "down", who: oi });
      if (this.disarm && o.dropped < 0) {
        const d = Math.hypot(dx, dz) || 1;
        o.dropped = o.weapon;
        o.dropX = o.x + (dx / d) * 1.6 + (dz / d) * 0.5;
        o.dropZ = o.z + (dz / d) * 1.6 - (dx / d) * 0.5;
        const r = Math.hypot(o.dropX, o.dropZ);
        if (r > ARENA_R - 0.6) {
          o.dropX *= (ARENA_R - 0.6) / r;
          o.dropZ *= (ARENA_R - 0.6) / r;
        }
        this.events.push({ type: "disarm", who: oi, weapon: weaponOf(o) });
      }
      return;
    }
    if (!armored || f.heavy) {
      o.stun = f.heavy || counter ? 18 : 10;
      o.dx = f.heavy ? 2.2 : 0.9;
      o.sprint = false;
      this.enter(o, "stagger");
      o.y = 0;
    }
  }

  private damage(f: Fighter, o: Fighter, dmg: number, who: number, target: number, heavy: boolean, counter: boolean, zone: HitZone, sev: number) {
    o.hp = Math.max(0, o.hp - dmg);
    o.taken += dmg;
    f.dealt += dmg;
    f.landed++;
    o.zone = zone;
    o.sev = sev;
    o.hurt = 0;
    this.events.push({ type: "hit", who, target, dmg: r2(dmg), heavy, counter, zone, sev });
    if (o.hp <= 0) {
      this.enter(o, "ko");
      this.events.push({ type: "ko", who: target });
    }
  }

  private separate() {
    const fs = this.fighters;
    const min = BODY_R * 2;
    for (let i = 0; i < fs.length; i++)
      for (let j = i + 1; j < fs.length; j++) {
        const a = fs[i];
        const b = fs[j];
        // the fallen are stepped over, not pushed
        if (a.state === "ko" || b.state === "ko") continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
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
  }

  // ------------------------------------------------------------ network snapshot

  /** The whole state, compactly: enough for a client to pick up the simulation from here (prediction). */
  snapshot(): DuelSnapshot {
    return {
      tick: this.tick,
      clock: this.clock,
      phase: this.phase,
      f: this.fighters.map(packFighter),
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
    this.fighters.forEach((f, i) => s.f[i] && unpackFighter(s.f[i], f));
  }
}

// The packed fighter: every field that changes during a fight, in a fixed order.
const STATES: FighterState[] = ["idle", "attack", "charge", "block", "dodge", "jump", "stagger", "blockstun", "stunned", "switch", "ko", "victory", "down", "rise", "pickup"];
const STATE_CODE = Object.fromEntries(STATES.map((s, i) => [s, i])) as Record<FighterState, number>;
const NUM_FIELDS = [
  "hp", "st", "t", "weapon", "next", "combo", "bonus", "stun", "dx", "dz", "blockAge", "sinceSpend", "counter", "dodgeCd", "jumpCd",
  "speed", "fwd", "side", "bufferAge", "held", "dealt", "taken", "swings", "landed", "blocked", "parries", "dodges", "evades",
  "vx", "vz", "chain", "chainAge", "combos", "parryCd",
  "target", "by", "zone", "sev", "hurt", "kdCd", "weak", "dropped", "dropX", "dropZ",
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
  f.dropped = f.dropped >= 0 && f.dropped < f.arsenal.length ? f.dropped | 0 : -1;
  f.target = f.target | 0;
}

export interface DuelSnapshot {
  tick: number;
  clock: number;
  phase: DuelPhase;
  f: FighterTuple[];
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
  team: number;
  target: number;
  /** the last clean hit taken (zone 1 head, 2 torso, 3 arm, 4 leg; severity 1..4) and ticks since it */
  zone: number;
  sev: number;
  hurt: number;
  weak: boolean;
  /** no weapon in hand (it's on the ground) */
  disarmed: boolean;
  /** a weapon lying on the ground, and where */
  drop: { weapon: WeaponId; x: number; z: number } | null;
}

export function viewOf(f: Fighter): FighterView {
  return {
    x: f.x, z: f.z, y: f.y, yaw: f.yaw, hp: f.hp, maxHp: f.stats.hp, st: f.st, maxSt: f.stats.stamina, state: f.state, t: f.t,
    weapon: weaponOf(f), next: f.arsenal[f.next] ?? weaponOf(f), heavy: f.heavy, combo: f.combo, stun: f.stun, speed: f.speed,
    fwd: f.fwd, side: f.side, exhausted: f.exhausted, sprint: f.sprint, lock: f.lock, counter: f.counter > 0, bonus: f.bonus,
    team: f.team, target: f.target, zone: f.zone, sev: f.sev, hurt: f.hurt, weak: f.weak > 0,
    disarmed: f.dropped >= 0 && f.dropped === f.weapon,
    drop: f.dropped >= 0 ? { weapon: f.arsenal[f.dropped] ?? weaponOf(f), x: f.dropX, z: f.dropZ } : null,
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
  medium: { react: 9, jitter: 5, defend: 0.56, parry: 0.1, dodge: 0.22, punish: 0.5, aggro: 0.055, combo: 2, heavyMix: 0.18, reserve: 12, spacing: 0.6, read: 0.2, jumpLow: 0.5, counter: 0.4, adapt: false },
  hard: { react: 6, jitter: 3, defend: 0.74, parry: 0.3, dodge: 0.3, punish: 0.8, aggro: 0.075, combo: 3, heavyMix: 0.24, reserve: 26, spacing: 0.85, read: 0.6, jumpLow: 0.85, counter: 0.75, adapt: false },
  perfect: { react: 4, jitter: 2, defend: 0.92, parry: 0.62, dodge: 0.35, punish: 1, aggro: 0.09, combo: 3, heavyMix: 0.3, reserve: 34, spacing: 1, read: 1, jumpLow: 1, counter: 1, adapt: true },
};

/**
 * Who you train against. Each is a fighting style, not a skin: it changes how the bot spaces, attacks, defends
 * and moves. Difficulty (above) is chosen separately and decides how quickly and how well it executes the style.
 */
export type BotStyle = "swordsman" | "berserker" | "guardian" | "duelist" | "spearman" | "champion";
export const BOT_STYLES: BotStyle[] = ["swordsman", "berserker", "guardian", "duelist", "spearman", "champion"];

export interface OpponentSpec {
  name: string;
  title: string;
  style: string;
  blurb: string;
  weapon: WeaponId;
  /** looks: house colour, crest, steel finish, build (visual size, 1 = normal) */
  cloth: string;
  crest: string;
  steel: "bright" | "dark" | "gilded" | "bronze" | "blued";
  build: number;
}

export const OPPONENTS: Record<BotStyle, OpponentSpec> = {
  swordsman: { name: "Ser Aldric", title: "The Swordsman", style: "Balanced", weapon: "sword", cloth: "#2f5f9e", crest: "stag", steel: "bright", build: 1,
    blurb: "Mixes attacks, defence and footwork. The best opponent to learn the basics against." },
  berserker: { name: "Hrothgar", title: "The Berserker", style: "Aggressive", weapon: "axe", cloth: "#8e2a22", crest: "bear", steel: "dark", build: 1.05,
    blurb: "Constant pressure and heavy attacks. Barely defends; makes you block, dodge and punish." },
  guardian: { name: "Dame Isolde", title: "The Guardian", style: "Defensive", weapon: "sword", cloth: "#5b6b3a", crest: "wolf", steel: "bronze", build: 1.02,
    blurb: "Walks in behind her shield, parries and counters. Patience and guard-breaking win." },
  duelist: { name: "Lucan Vey", title: "The Duelist", style: "Fast", weapon: "longsword", cloth: "#6a3d8a", crest: "raven", steel: "blued", build: 0.97,
    blurb: "Quick strings, side-steps and slides. Dodges more than he blocks; hard to pin down." },
  spearman: { name: "Brother Cadoc", title: "The Spearman", style: "Long range", weapon: "spear", cloth: "#9a7a2c", crest: "boar", steel: "bright", build: 1,
    blurb: "Keeps you at the end of his spear: pokes, steps back, sweeps your legs. Get inside it." },
  champion: { name: "The Grey Champion", title: "The Champion", style: "Advanced", weapon: "hammer", cloth: "#4a4f57", crest: "dragon", steel: "gilded", build: 1.04,
    blurb: "Uses everything: switches weapons to suit the fight, varies tactics and adapts to your habits." },
};

/** what a style changes about the bot: multipliers on skill, plus how it moves */
interface StyleMod {
  aggro: number;
  defend: number;
  parry: number;
  dodge: number;
  heavyMix: number;
  combo: number;
  counter: number;
  /** extra distance it likes to keep beyond its reach (negative: crowds you) */
  space: number;
  /** strafe strength */
  circle: number;
  /** walks in with the shield up */
  guardWalk: boolean;
  /** steps back after each string */
  hitAndRun: boolean;
  /** switches weapons to suit the fight */
  adapt: boolean;
  /** stamina it keeps in reserve, multiplier */
  reserve: number;
}
const STYLE_MOD: Record<BotStyle, StyleMod> = {
  swordsman: { aggro: 1, defend: 1, parry: 1, dodge: 1, heavyMix: 1, combo: 0, counter: 1, space: 0, circle: 1, guardWalk: false, hitAndRun: false, adapt: false, reserve: 1 },
  berserker: { aggro: 2.2, defend: 0.7, parry: 0.6, dodge: 0.5, heavyMix: 2.2, combo: 1, counter: 0.9, space: -0.4, circle: 0.3, guardWalk: false, hitAndRun: false, adapt: false, reserve: 0.3 },
  guardian: { aggro: 0.6, defend: 0.95, parry: 0.65, dodge: 0.4, heavyMix: 0.6, combo: 0, counter: 1.0, space: 0.1, circle: 0.6, guardWalk: true, hitAndRun: false, adapt: false, reserve: 1.2 },
  duelist: { aggro: 1.25, defend: 1, parry: 0.6, dodge: 2.3, heavyMix: 0.5, combo: 0, counter: 1.2, space: 0.25, circle: 2, guardWalk: false, hitAndRun: false, adapt: false, reserve: 1 },
  spearman: { aggro: 1.5, defend: 1, parry: 1, dodge: 1.3, heavyMix: 1.2, combo: 0, counter: 1.1, space: 0.1, circle: 0.8, guardWalk: false, hitAndRun: true, adapt: false, reserve: 0.8 },
  champion: { aggro: 1.05, defend: 1.05, parry: 1.1, dodge: 1.1, heavyMix: 1, combo: 0, counter: 1.1, space: 0, circle: 1.2, guardWalk: false, hitAndRun: false, adapt: true, reserve: 1 },
};

/** what the group coordinator tells one bot this tick */
export interface BotPlan {
  /** its turn to attack */
  attack: boolean;
  /** the angle around the target (from the target, world) it should hold, or null */
  slot: number | null;
  /** its friends (fighter indices), to keep clear of */
  allies: number[];
}

/**
 * Several computer fighters against one target take turns: a few hold the "attack token" at a time (one, or two
 * at the harder levels with three or more), the rest circle at their own places around the target, so they
 * surround and flank instead of queuing or striking all at once. The token passes on after a while, or as soon
 * as its holder is knocked about.
 */
export class BotSquad {
  private holders = new Map<number, number>();
  private waitingSince = new Map<number, number>();
  constructor(
    private bots: number[],
    private tokens: number,
    private turnTicks = 120,
  ) {}

  plans(d: Duel): Map<number, BotPlan> {
    const out = new Map<number, BotPlan>();
    const alive = this.bots.filter((i) => d.fighters[i].hp > 0);
    // hand back the token when the turn is up or the holder is in trouble
    for (const [i, since] of this.holders) {
      const f = d.fighters[i];
      const bad = f.hp <= 0 || f.state === "down" || f.state === "rise" || f.state === "stunned" || f.dropped === f.weapon;
      const busy = f.state === "attack" || f.state === "charge";
      if (bad || (d.tick - since > this.turnTicks && !busy)) {
        this.holders.delete(i);
        this.waitingSince.set(i, d.tick);
      }
    }
    const want = Math.min(alive.length, alive.length >= 3 ? this.tokens : 1);
    const queue = alive.filter((i) => !this.holders.has(i)).sort((a, b) => (this.waitingSince.get(a) ?? -1) - (this.waitingSince.get(b) ?? -1));
    while (this.holders.size < want && queue.length) {
      const i = queue.shift()!;
      this.holders.set(i, d.tick);
    }
    // places around each target: spread evenly, in the order they already stand (no crossing paths)
    const byTarget = new Map<number, number[]>();
    for (const i of alive) {
      const t = d.fighters[i].target;
      byTarget.set(t, [...(byTarget.get(t) ?? []), i]);
    }
    for (const [t, group] of byTarget) {
      const tf = d.fighters[t];
      const ang = (i: number) => Math.atan2(d.fighters[i].x - tf.x, d.fighters[i].z - tf.z);
      const mean = Math.atan2(group.reduce((s, i) => s + Math.sin(ang(i)), 0), group.reduce((s, i) => s + Math.cos(ang(i)), 0));
      // order round the target measured from the group's middle (no jump where the angle wraps)
      const sorted = [...group].sort((a, b) => wrap(ang(a) - mean) - wrap(ang(b) - mean));
      const spread = sorted.length <= 1 ? 0 : Math.min(Math.PI * 2 - (Math.PI * 2) / sorted.length, (sorted.length - 1) * 1.15);
      sorted.forEach((i, k) => {
        const slot = sorted.length <= 1 ? null : mean - spread / 2 + (spread * k) / (sorted.length - 1);
        out.set(i, { attack: this.holders.has(i), slot, allies: this.bots.filter((j) => j !== i) });
      });
    }
    return out;
  }
}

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

  private style: StyleMod;
  private runUntil = 0;
  /** how long the rival has been hiding behind the shield */
  private opGuard = 0;

  constructor(
    private me: number,
    level: BotLevel = "medium",
    seed = 1,
    style: BotStyle = "swordsman",
  ) {
    const base = BOT_SKILL[level] ?? BOT_SKILL.medium;
    const m = (this.style = STYLE_MOD[style] ?? STYLE_MOD.swordsman);
    const cap = (v: number, hi = 0.97) => Math.max(0, Math.min(hi, v));
    this.skill = {
      ...base,
      aggro: base.aggro * m.aggro,
      defend: cap(base.defend * m.defend),
      parry: cap(base.parry * m.parry, 0.9),
      dodge: cap(base.dodge * m.dodge, 0.8),
      heavyMix: cap(base.heavyMix * m.heavyMix, 0.7),
      combo: Math.max(1, base.combo + m.combo),
      counter: cap(base.counter * m.counter, 1),
      adapt: base.adapt || m.adapt,
      reserve: base.reserve * m.reserve,
    };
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

  /**
   * One tick of the bot's controls. In a group fight `plan` says whether it may attack now (the group takes turns)
   * and which side of the target it should hold (so they surround rather than queue).
   */
  input(d: Duel, plan?: BotPlan): DuelInput {
    const me = d.fighters[this.me];
    const op = d.fighters[me.target] ?? d.fighters[1 - this.me];
    const acts: DuelAct[] = [];
    const out: DuelInput = { mx: 0, mz: 0, block: false, lock: true, hold: 0, acts, pick: -1 };
    if (d.phase !== "fight" || me.hp <= 0) return out;
    const sk = this.skill;
    const dx = op.x - me.x;
    const dz = op.z - me.z;
    const dist = Math.hypot(dx, dz);
    const ux = dx / (dist || 1);
    const uz = dz / (dist || 1);
    // knocked down: nothing to do but get up
    if (me.state === "down" || me.state === "rise" || me.state === "pickup") return out;
    // the weapon was knocked from its hand: go and pick it up (shield raised if the rival is close)
    if (me.dropped >= 0 && me.dropped === me.weapon) {
      const wx = me.dropX - me.x;
      const wz = me.dropZ - me.z;
      const wd = Math.hypot(wx, wz);
      if (wd <= PICKUP_REACH * 0.9) acts.push("light");
      else {
        out.mx = wx / wd;
        out.mz = wz / wd;
        out.lock = false;
        out.block = dist < 2.2 && me.st > 20 && this.rnd() < sk.defend;
      }
      return out;
    }
    const allies = plan?.allies ?? [];
    const mayAttack = plan ? plan.attack : true;
    // never swing through a friend: hold the blow if one stands between you and the target
    const blocked = allies.some((j) => {
      const a = d.fighters[j];
      if (a.hp <= 0) return false;
      const ax = a.x - me.x;
      const az = a.z - me.z;
      const along = ax * ux + az * uz;
      return along > 0 && along < dist && Math.abs(ax * uz - az * ux) < 0.7;
    });
    const myW = WEAPON[weaponOf(me)];
    const reach = myW.light[0].range;
    const opReach = WEAPON[weaponOf(op)].light[0].range;
    if (sk.read > 0) this.learn(op, dist);
    this.opGuard = op.state === "block" || op.state === "blockstun" ? this.opGuard + 1 : Math.max(0, this.opGuard - 2);
    const turtling = this.opGuard > 40;
    const breaks = (w: WeaponId) => !!(WEAPON[w].heavy.guardBreak || WEAPON[w].heavy.pierce || WEAPON[w].heavy.guardDrain);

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

    // ---- against a rival who just hides behind the shield, a thinking bot takes out something that breaks it
    if (turtling && sk.read >= 0.6 && me.state === "idle" && !breaks(weaponOf(me)) && dist > reach) {
      const slot = (["hammer", "axe", "longsword"] as WeaponId[]).map((w) => me.arsenal.indexOf(w)).find((i) => i >= 0);
      if (slot !== undefined && slot >= 0) {
        acts.push("switch");
        out.pick = slot;
        return out;
      }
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
    if ((me.state === "idle" || me.state === "block") && !blocked) {
      if (me.counter > 0 && dist < reach + 0.4 && this.rnd() < sk.counter) {
        acts.push(op.state === "stunned" && me.st > 30 ? "heavy" : "light");
        this.wantCombo = Math.max(0, sk.combo - 1);
        this.mode = "counter";
      } else if (mayAttack && opOpen && dist < reach + 0.35 && this.rnd() < sk.punish && !me.exhausted) {
        acts.push(op.state === "stunned" && me.st > 35 && this.rnd() < 0.6 ? "heavy" : "light");
        this.wantCombo = this.rnd() < sk.punish ? sk.combo - 1 : 0;
        this.mode = "attack";
      } else if (mayAttack && dist < reach + 0.15 && rested && !me.exhausted && this.rnd() < sk.aggro) {
        // A blocker gets guard-break heavies; everyone else mostly light strings.
        const vsBlocker = (op.state === "block" || turtling) && breaks(weaponOf(me)) && me.st > 30 && this.rnd() < 0.3 + sk.read * 0.6;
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
    const st = this.style;
    if (st.hitAndRun && me.state === "attack" && me.t === attackLength(attackOf(me)) - 2 && this.wantCombo <= 0) this.runUntil = d.tick + 18;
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
    let want = reach - 0.2 + st.space;
    // waiting for its turn in a group: a ring just outside the rival's reach
    if (!mayAttack) want = Math.max(want, opReach + 1.3);
    if (d.tick < this.runUntil) want = Math.max(want, opReach + 0.6);
    if (this.mode === "recover") want = Math.max(reach, opReach) + 1.8;
    else if (baiting && !opOpen) want = opReach + 0.35;
    else if (opReach > reach + 0.4 && sk.spacing > 0.7 && !st.hitAndRun) want = reach - 0.45; // get inside a spear
    // a spearman whose rival got inside his point steps back out
    if (st.hitAndRun && dist < reach - 0.9 && !opOpen) want = reach - 0.1;
    let mx = 0;
    let mz = 0;
    const slack = 0.25 + (1 - sk.spacing) * 0.6;
    // in a group, the one whose turn it is closes to striking distance (not loiter just outside it)
    const ahead = plan?.attack && this.mode !== "recover" ? Math.min(slack, Math.max(0.05, reach + 0.1 - want)) : slack;
    if (dist > want + ahead) {
      mx = ux;
      mz = uz;
    } else if (dist < want - slack) {
      mx = -ux;
      mz = -uz;
    }
    const circ = (this.mode === "circle" || this.mode === "recover" ? 0.8 : 0.35) * st.circle;
    mx += uz * this.strafe * circ;
    mz += -ux * this.strafe * circ;
    if (dist > reach + 3) {
      mx = ux;
      mz = uz;
    }
    if (plan && plan.slot !== null) {
      // hold its own side of the target (surround and flank), easing round to it
      const sx = op.x + Math.sin(plan.slot) * want - me.x;
      const sz = op.z + Math.cos(plan.slot) * want - me.z;
      const sd = Math.hypot(sx, sz);
      if (sd > 0.5) {
        const k = Math.min(1, sd / 2);
        mx = mx * 0.45 + (sx / sd) * k;
        mz = mz * 0.45 + (sz / sd) * k;
      }
    }
    // keep a little room between friends
    for (const j of allies) {
      const a = d.fighters[j];
      if (a.hp <= 0) continue;
      const ax = me.x - a.x;
      const az = me.z - a.z;
      const ad = Math.hypot(ax, az);
      if (ad < 1.6 && ad > 1e-3) {
        mx += (ax / ad) * (1.6 - ad) * 0.9;
        mz += (az / ad) * (1.6 - ad) * 0.9;
      }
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
    // the guardian advances behind a raised shield (dropping it to strike)
    if (st.guardWalk && me.state !== "attack" && dist < opReach + 1.6 && dist > reach - 0.1 && !me.exhausted && me.st > 25 && acts.length === 0) out.block = true;
    // the plain swordsman fiddles with its weapons now and then (the others keep their signature weapon)
    if (!sk.adapt && this.style === STYLE_MOD.swordsman && me.state === "idle" && this.rnd() < 0.0015) acts.push("switch");
    return out;
  }
}
