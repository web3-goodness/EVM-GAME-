// Commanded battles: a deterministic fixed-tick simulation driven by the player's inputs.
//
// The player deploys squads (where and when) and gives them orders during the fight; the simulation does the rest.
// Integer math only (positions in centimetres), a seeded RNG, and a recorded input log: the same seed + the same
// inputs always give the same result, so a server can replay a recorded battle to verify it before it counts.
// The 3D view (src/three/) only draws snapshots of this simulation; it never decides anything.

import { counterPct, hpPerLevel } from "./battle";
import { Building, Unit, type GameConfig } from "./rules";

export const TICK_HZ = 10;
/** Half-size of the playable square, cm. */
export const FIELD = 6500;
/** Troops may be deployed at least this far from the base centre, cm. */
export const DEPLOY_R = 3800;
/** Radius of the defensive wall ring, cm. */
export const WALL_R = 2600;
export const WALL_SEGMENTS = 12;
/** Buildings are sturdier here than in the one-shot chain formula, so fights last long enough to command. */
const HP_SCALE = 12;
const TOWER_RANGE = 2400;
const TOWER_INTERVAL = 15;
const CRY_TICKS = 8 * TICK_HZ;
const CRY_COOLDOWN = 25 * TICK_HZ;
const RETARGET_EVERY = 10;
const GARRISON_ENGAGE = 1500;
const GARRISON_LEASH = 2200;

export type Team = 0 | 1; // 0 = attacker, 1 = defender
export type Order = "charge" | "hold" | "move" | "focus" | "retreat";

export interface UnitKind {
  /** cm per tick */
  speed: number;
  /** attack reach, cm, measured from the edge of the target */
  range: number;
  /** ticks between attacks */
  interval: number;
  /** body radius, cm */
  radius: number;
  /** only attacks buildings and walls */
  siege: boolean;
  /** distance at which it switches to enemy troops, cm (0 = never) */
  aggro: number;
  projectile: "none" | "arrow" | "boulder";
  /** cm per tick */
  projSpeed: number;
}

export const KINDS: UnitKind[] = [
  { speed: 30, range: 150, interval: 10, radius: 45, siege: false, aggro: 700, projectile: "none", projSpeed: 0 }, // Spearman
  { speed: 28, range: 1300, interval: 12, radius: 40, siege: false, aggro: 1500, projectile: "arrow", projSpeed: 250 }, // Archer
  { speed: 60, range: 200, interval: 12, radius: 90, siege: false, aggro: 900, projectile: "none", projSpeed: 0 }, // Cavalry
  { speed: 14, range: 2200, interval: 40, radius: 120, siege: true, aggro: 0, projectile: "boulder", projSpeed: 120 }, // Catapult
];

/** Where each building of the defender's base stands (the wall is a ring, see WALL_R). */
export const LAYOUT: { b: Building; x: number; z: number; r: number }[] = [
  { b: Building.TownHall, x: 0, z: 0, r: 650 },
  { b: Building.GoldMine, x: 1100, z: 1400, r: 450 },
  { b: Building.Farm, x: -1000, z: -1500, r: 550 },
  { b: Building.IronMine, x: -900, z: 1700, r: 450 },
  { b: Building.Storage, x: 1700, z: 0, r: 400 },
  { b: Building.Barracks, x: -1700, z: 300, r: 500 },
  { b: Building.Tower, x: 1000, z: -1100, r: 300 },
];

// Wall sector boundaries every 30 degrees, as fixed integer vectors (x, z) * 10000: no trigonometry in the sim.
const SECTOR_B: [number, number][] = [
  [10000, 0], [8660, 5000], [5000, 8660], [0, 10000], [-5000, 8660], [-8660, 5000],
  [-10000, 0], [-8660, -5000], [-5000, -8660], [0, -10000], [5000, -8660], [8660, -5000],
];
// Segment centres at 15 + 30k degrees on the ring.
const SEG_DIR: [number, number][] = [
  [9659, 2588], [7071, 7071], [2588, 9659], [-2588, 9659], [-7071, 7071], [-9659, 2588],
  [-9659, -2588], [-7071, -7071], [-2588, -9659], [2588, -9659], [7071, -7071], [9659, -2588],
];
export const WALL_SEG_POS = SEG_DIR.map(([x, z]) => [Math.trunc((x * WALL_R) / 10000), Math.trunc((z * WALL_R) / 10000)] as [number, number]);
const SEG_RADIUS = 380;

export function sectorOf(x: number, z: number): number {
  for (let i = 0; i < WALL_SEGMENTS; i++) {
    const a = SECTOR_B[i];
    const b = SECTOR_B[(i + 1) % WALL_SEGMENTS];
    if (a[0] * z - a[1] * x >= 0 && b[0] * z - b[1] * x < 0) return i;
  }
  return 0;
}

export function isqrt(n: number): number {
  if (n <= 0) return 0;
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** Small deterministic PRNG (xorshift32). */
class Rng {
  private s: number;
  constructor(seed: bigint) {
    this.s = Number(seed % 0xfffffffbn) | 0 || 0x9e3779b9;
  }
  next(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x;
    return x >>> 0;
  }
  range(lo: number, hi: number): number {
    return lo + (this.next() % (hi - lo + 1));
  }
}

// ------------------------------------------------------------------ inputs (the recorded part)

export type BattleCommand =
  | { type: "deploy"; unit: Unit; count: number; x: number; z: number }
  | { type: "order"; squad: number; order: "charge" | "hold" | "retreat" }
  | { type: "order"; squad: number; order: "move"; x: number; z: number }
  | { type: "order"; squad: number; order: "focus"; building: number }
  | { type: "cry"; squad: number }
  | { type: "end" };

export type TimedCommand = BattleCommand & { t: number };

// ------------------------------------------------------------------ state

export interface SimUnit {
  id: number;
  team: Team;
  kind: Unit;
  squad: number; // -1 for the garrison
  x: number;
  z: number;
  px: number; // position at the previous tick (for smooth drawing)
  pz: number;
  hp: number;
  maxHp: number;
  cooldown: number;
  /** what it is attacking or walking to: "u"nit, "b"uilding, "w"all segment */
  target: { t: "u" | "b" | "w"; id: number } | null;
  moving: boolean;
  lastAttack: number;
  /** facing, as a direction vector (unnormalised) */
  fx: number;
  fz: number;
  alive: boolean;
  diedAt: number;
  retreated: boolean;
  postX: number;
  postZ: number;
  retargetAt: number;
}

export interface SimBuilding {
  id: number;
  b: Building;
  level: number;
  x: number;
  z: number;
  r: number;
  hp: number;
  maxHp: number;
  destroyedAt: number;
  lastHit: number;
}

export interface SimSquad {
  id: number;
  kind: Unit;
  order: Order;
  moveX: number;
  moveZ: number;
  focus: number;
  cryUntil: number;
  cryReadyAt: number;
  units: number[];
}

export interface Projectile {
  id: number;
  kind: "arrow" | "boulder";
  team: Team;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  launch: number;
  arrive: number;
  target: { t: "u" | "b" | "w"; id: number };
  dmg: number;
}

export type BattleEvent =
  | { type: "death"; unit: number }
  | { type: "destroyed"; building: number }
  | { type: "wallBreached"; segment: number }
  | { type: "hit"; x: number; z: number; big: boolean }
  | { type: "towerShot"; projectile: number };

export interface BattleSetup {
  cfg: GameConfig;
  levels: number[];
  /** troops available to the attacker */
  army: number[];
  garrison: number[];
  seed: bigint;
  durationTicks: number;
}

export interface TacticalResult {
  stars: number;
  destructionBps: number;
  townHallDestroyed: boolean;
  /** attacker troops lost, per unit type */
  attackerLosses: number[];
  garrisonLosses: number[];
  ticks: number;
  log: TimedCommand[];
}

const KIND_DMG_VS_BUILDING = (kind: Unit, b: "b" | "w", building?: Building) =>
  kind === Unit.Catapult ? (b === "w" || building === Building.Tower ? 300 : 200) : 100;

export class TacticalBattle {
  readonly setup: BattleSetup;
  tick = 0;
  units: SimUnit[] = [];
  buildings: SimBuilding[] = [];
  /** wall segment hit points (empty if the base has no wall) */
  wall: number[] = [];
  wallMax = 0;
  squads: SimSquad[] = [];
  projectiles: Projectile[] = [];
  /** troops still waiting to be deployed */
  reserve: number[];
  towerReady = 0;
  ended = false;
  log: TimedCommand[] = [];
  /** events of the last tick, for the view */
  events: BattleEvent[] = [];
  private rng: Rng;
  private pending: BattleCommand[] = [];
  private nextId = 1;
  private totalHp = 0;

  constructor(setup: BattleSetup) {
    this.setup = setup;
    this.rng = new Rng(setup.seed);
    this.reserve = [...setup.army];
    const { levels } = setup;
    for (const slot of LAYOUT) {
      const level = levels[slot.b];
      if (level <= 0) continue;
      const hp = level * hpPerLevel(slot.b) * HP_SCALE;
      this.buildings.push({ id: this.buildings.length, b: slot.b, level, x: slot.x, z: slot.z, r: slot.r, hp, maxHp: hp, destroyedAt: -1, lastHit: -100 });
      this.totalHp += hp;
    }
    if (levels[Building.Wall] > 0) {
      const segHp = Math.trunc((levels[Building.Wall] * hpPerLevel(Building.Wall) * HP_SCALE) / WALL_SEGMENTS);
      this.wall = new Array(WALL_SEGMENTS).fill(segHp);
      this.wallMax = segHp;
    }
    // Garrison posts in a ring around the town hall.
    const g: Unit[] = [];
    setup.garrison.forEach((n, k) => {
      for (let i = 0; i < n; i++) g.push(k as Unit);
    });
    g.forEach((kind, i) => {
      const dir = SEG_DIR[(i * 5) % WALL_SEGMENTS];
      const dist = 1000 + (i % 3) * 180;
      const x = Math.trunc((dir[0] * dist) / 10000);
      const z = Math.trunc((dir[1] * dist) / 10000);
      this.units.push(this.makeUnit(1, kind, -1, x, z));
    });
  }

  private makeUnit(team: Team, kind: Unit, squad: number, x: number, z: number): SimUnit {
    const maxHp = this.setup.cfg.units[kind].hitpoints;
    return {
      id: this.nextId++, team, kind, squad, x, z, px: x, pz: z, hp: maxHp, maxHp, cooldown: 0, target: null, moving: false,
      lastAttack: -100, fx: -x || 1, fz: -z, alive: true, diedAt: -1, retreated: false, postX: x, postZ: z, retargetAt: 0,
    };
  }

  // ---------------------------------------------------------------- public API

  /** Queue a command for the next tick. Invalid commands are dropped (and not recorded). */
  command(c: BattleCommand) {
    if (!this.ended) this.pending.push(c);
  }

  canDeployAt(x: number, z: number): boolean {
    return Math.abs(x) <= FIELD && Math.abs(z) <= FIELD && x * x + z * z >= DEPLOY_R * DEPLOY_R;
  }

  get destructionBps(): number {
    if (this.totalHp === 0) return 10_000;
    let left = 0;
    for (const b of this.buildings) left += Math.max(0, b.hp);
    return Math.trunc(((this.totalHp - left) * 10_000) / this.totalHp);
  }

  get townHallDestroyed(): boolean {
    const th = this.buildings.find((b) => b.b === Building.TownHall);
    return !!th && th.hp <= 0;
  }

  get stars(): number {
    const d = this.destructionBps;
    return (d >= 5000 ? 1 : 0) + (this.townHallDestroyed ? 1 : 0) + (d === 10_000 ? 1 : 0);
  }

  get timeLeftTicks(): number {
    return Math.max(0, this.setup.durationTicks - this.tick);
  }

  result(): TacticalResult {
    const attackerLosses = [0, 0, 0, 0];
    const garrisonLosses = [0, 0, 0, 0];
    for (const u of this.units) {
      if (u.alive || u.retreated) continue;
      (u.team === 0 ? attackerLosses : garrisonLosses)[u.kind]++;
    }
    return {
      stars: this.stars,
      destructionBps: this.destructionBps,
      townHallDestroyed: this.townHallDestroyed,
      attackerLosses,
      garrisonLosses,
      ticks: this.tick,
      log: this.log,
    };
  }

  /** Advance one tick. */
  step() {
    if (this.ended) return;
    this.events = [];
    for (const u of this.units) {
      u.px = u.x;
      u.pz = u.z;
    }
    for (const c of this.pending) this.apply(c);
    this.pending = [];
    if (this.ended) return;

    this.towerFire();
    for (const u of this.units) if (u.alive) this.act(u);
    this.separate();
    this.landProjectiles();
    this.tick++;

    const anyBuilding = this.buildings.some((b) => b.hp > 0);
    const attackersLeft = this.units.some((u) => u.team === 0 && u.alive) || this.reserve.some((n) => n > 0);
    const inFlight = this.projectiles.some((p) => p.team === 0);
    if (this.tick >= this.setup.durationTicks || !anyBuilding || (!attackersLeft && !inFlight)) this.ended = true;
  }

  // ---------------------------------------------------------------- commands

  private apply(c: BattleCommand) {
    const t = this.tick;
    if (c.type === "end") {
      this.log.push({ ...c, t });
      this.ended = true;
      return;
    }
    if (c.type === "deploy") {
      const count = Math.min(c.count, this.reserve[c.unit] ?? 0);
      if (count <= 0 || !this.canDeployAt(c.x, c.z)) return;
      this.reserve[c.unit] -= count;
      const squad: SimSquad = { id: this.squads.length, kind: c.unit, order: "charge", moveX: 0, moveZ: 0, focus: -1, cryUntil: -1, cryReadyAt: 0, units: [] };
      this.squads.push(squad);
      // Rows of five, facing the base.
      const len = isqrt(c.x * c.x + c.z * c.z) || 1;
      const dx = Math.trunc((-c.x * 1000) / len);
      const dz = Math.trunc((-c.z * 1000) / len);
      const gap = KINDS[c.unit].radius * 2 + 40;
      for (let i = 0; i < count; i++) {
        const row = Math.trunc(i / 5);
        const col = (i % 5) - 2;
        const side = col * gap;
        const back = -row * gap;
        const x = c.x + Math.trunc((-dz * side + dx * back) / 1000);
        const z = c.z + Math.trunc((dx * side + dz * back) / 1000);
        const u = this.makeUnit(0, c.unit, squad.id, x, z);
        u.fx = dx;
        u.fz = dz;
        this.units.push(u);
        squad.units.push(u.id);
      }
      this.log.push({ ...c, count, t });
      return;
    }
    const squad = this.squads[c.squad];
    if (!squad) return;
    if (c.type === "cry") {
      if (t < squad.cryReadyAt) return;
      squad.cryUntil = t + CRY_TICKS;
      squad.cryReadyAt = t + CRY_COOLDOWN;
      this.log.push({ ...c, t });
      return;
    }
    if (c.order === "move") {
      if (Math.abs(c.x) > FIELD || Math.abs(c.z) > FIELD) return;
      squad.moveX = c.x;
      squad.moveZ = c.z;
    }
    if (c.order === "focus") {
      const b = this.buildings[c.building];
      if (!b || b.hp <= 0) return;
      squad.focus = c.building;
    }
    squad.order = c.order;
    for (const id of squad.units) {
      const u = this.unit(id);
      if (u) u.target = null;
    }
    this.log.push({ ...c, t });
  }

  // ---------------------------------------------------------------- helpers

  private unitMap = new Map<number, SimUnit>();
  unit(id: number): SimUnit | undefined {
    if (this.unitMap.size !== this.units.length) {
      this.unitMap.clear();
      for (const u of this.units) this.unitMap.set(u.id, u);
    }
    return this.unitMap.get(id);
  }

  private targetPos(tg: { t: "u" | "b" | "w"; id: number }): { x: number; z: number; r: number; alive: boolean } {
    if (tg.t === "u") {
      const u = this.unit(tg.id);
      return u ? { x: u.x, z: u.z, r: KINDS[u.kind].radius, alive: u.alive } : { x: 0, z: 0, r: 0, alive: false };
    }
    if (tg.t === "b") {
      const b = this.buildings[tg.id];
      return { x: b.x, z: b.z, r: b.r, alive: b.hp > 0 };
    }
    const [x, z] = WALL_SEG_POS[tg.id];
    return { x, z, r: SEG_RADIUS, alive: (this.wall[tg.id] ?? 0) > 0 };
  }

  private nearestEnemyUnit(u: SimUnit, within: number, fromX = u.x, fromZ = u.z): SimUnit | null {
    let best: SimUnit | null = null;
    let bestD = within * within;
    for (const o of this.units) {
      if (!o.alive || o.team === u.team) continue;
      const dx = o.x - fromX;
      const dz = o.z - fromZ;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  private nearestBuilding(u: SimUnit): number {
    let best = -1;
    let bestD = Infinity;
    for (const b of this.buildings) {
      if (b.hp <= 0) continue;
      const dx = b.x - u.x;
      const dz = b.z - u.z;
      const d = isqrt(dx * dx + dz * dz) - b.r;
      if (d < bestD) {
        bestD = d;
        best = b.id;
      }
    }
    return best;
  }

  private inRange(u: SimUnit, tg: { x: number; z: number; r: number }): boolean {
    const dx = tg.x - u.x;
    const dz = tg.z - u.z;
    const reach = KINDS[u.kind].range + tg.r + KINDS[u.kind].radius;
    return dx * dx + dz * dz <= reach * reach;
  }

  // ---------------------------------------------------------------- per-unit behaviour

  private act(u: SimUnit) {
    if (u.cooldown > 0) u.cooldown--;
    u.moving = false;
    const kind = KINDS[u.kind];
    const squad = u.squad >= 0 ? this.squads[u.squad] : null;
    const buffed = !!squad && squad.cryUntil > this.tick;
    const speed = buffed ? Math.trunc((kind.speed * 130) / 100) : kind.speed;

    if (u.team === 1) return this.actDefender(u, speed);

    const order = squad!.order;
    if (order === "retreat") {
      const len = isqrt(u.x * u.x + u.z * u.z) || 1;
      const gx = Math.trunc((u.x * (FIELD + 200)) / len);
      const gz = Math.trunc((u.z * (FIELD + 200)) / len);
      this.moveToward(u, gx, gz, speed, 0);
      if (u.x * u.x + u.z * u.z >= (FIELD - 300) * (FIELD - 300)) {
        u.alive = false;
        u.retreated = true;
      }
      return;
    }

    // Pick a target.
    if (u.target && !this.targetPos(u.target).alive) u.target = null;
    if (order === "focus") {
      const b = this.buildings[squad!.focus];
      if (!b || b.hp <= 0) squad!.order = "charge";
      else if (!u.target || u.target.t !== "w") u.target = { t: "b", id: b.id };
    }
    if (order === "hold" || order === "move") {
      // Fight only what is already in reach.
      if (!u.target || !this.inRange(u, this.targetPos(u.target))) u.target = this.anyInRange(u);
    }
    if (squad!.order === "charge" && (!u.target || this.tick >= u.retargetAt)) {
      u.retargetAt = this.tick + RETARGET_EVERY;
      const keepWall = u.target?.t === "w";
      const foe = kind.aggro > 0 ? this.nearestEnemyUnit(u, kind.aggro) : null;
      if (foe) u.target = { t: "u", id: foe.id };
      else if (!keepWall) {
        const b = this.nearestBuilding(u);
        u.target = b >= 0 ? { t: "b", id: b } : null;
      }
    }

    if (u.target) {
      const tp = this.targetPos(u.target);
      if (this.inRange(u, tp)) return this.strike(u, u.target, tp, buffed);
      if (order === "hold") return;
      if (order === "move") return this.walkOrder(u, squad!, speed);
      this.moveToward(u, tp.x, tp.z, speed, kind.range + tp.r);
      return;
    }
    if (order === "move") this.walkOrder(u, squad!, speed);
  }

  private walkOrder(u: SimUnit, squad: SimSquad, speed: number) {
    // Each unit keeps its offset from the squad's centre so the formation survives the march.
    const members = squad.units.map((id) => this.unit(id)!).filter((m) => m.alive);
    let cx = 0;
    let cz = 0;
    for (const m of members) {
      cx += m.x;
      cz += m.z;
    }
    cx = Math.trunc(cx / members.length);
    cz = Math.trunc(cz / members.length);
    const ox = Math.max(-400, Math.min(400, u.x - cx));
    const oz = Math.max(-400, Math.min(400, u.z - cz));
    const gx = squad.moveX + ox;
    const gz = squad.moveZ + oz;
    const dx = gx - u.x;
    const dz = gz - u.z;
    if (dx * dx + dz * dz <= 60 * 60) {
      if (members.every((m) => {
        const ex = squad.moveX - m.x;
        const ez = squad.moveZ - m.z;
        return ex * ex + ez * ez <= 700 * 700;
      })) squad.order = "hold";
      return;
    }
    this.moveToward(u, gx, gz, speed, 0);
  }

  private anyInRange(u: SimUnit): { t: "u" | "b" | "w"; id: number } | null {
    const kind = KINDS[u.kind];
    if (!kind.siege) {
      const foe = this.nearestEnemyUnit(u, kind.range + kind.radius + 120);
      if (foe) return { t: "u", id: foe.id };
    }
    for (const b of this.buildings) if (b.hp > 0 && this.inRange(u, b)) return { t: "b", id: b.id };
    for (let i = 0; i < this.wall.length; i++) {
      if (this.wall[i] <= 0) continue;
      const [x, z] = WALL_SEG_POS[i];
      if (this.inRange(u, { x, z, r: SEG_RADIUS })) return { t: "w", id: i };
    }
    return null;
  }

  private actDefender(u: SimUnit, speed: number) {
    const kind = KINDS[u.kind];
    if (u.target && !this.targetPos(u.target).alive) u.target = null;
    if (u.target) {
      const tp = this.targetPos(u.target);
      const lx = tp.x - u.postX;
      const lz = tp.z - u.postZ;
      if (lx * lx + lz * lz > GARRISON_LEASH * GARRISON_LEASH) u.target = null;
    }
    if (!u.target || this.tick >= u.retargetAt) {
      u.retargetAt = this.tick + RETARGET_EVERY;
      const foe = this.nearestEnemyUnit(u, GARRISON_ENGAGE + kind.range, u.postX, u.postZ);
      u.target = foe ? { t: "u", id: foe.id } : null;
    }
    if (u.target) {
      const tp = this.targetPos(u.target);
      if (this.inRange(u, tp)) return this.strike(u, u.target, tp, false);
      this.moveToward(u, tp.x, tp.z, speed, kind.range + tp.r);
      return;
    }
    this.moveToward(u, u.postX, u.postZ, speed, 0);
  }

  private moveToward(u: SimUnit, gx: number, gz: number, speed: number, stopAt: number) {
    const dx = gx - u.x;
    const dz = gz - u.z;
    const len = isqrt(dx * dx + dz * dz);
    if (len === 0) return;
    const step = Math.min(speed, Math.max(0, len - stopAt));
    if (step <= 0) return;
    const nx = u.x + Math.trunc((dx * step) / len);
    const nz = u.z + Math.trunc((dz * step) / len);
    u.fx = dx;
    u.fz = dz;

    // Attackers cannot walk through a standing wall: they stop and break the segment in their way.
    if (u.team === 0 && this.wall.length > 0) {
      const edge = WALL_R + KINDS[u.kind].radius + 60;
      const before = u.x * u.x + u.z * u.z;
      const after = nx * nx + nz * nz;
      if (before >= edge * edge && after < edge * edge) {
        const seg = sectorOf(nx, nz);
        if (this.wall[seg] > 0) {
          if (KINDS[u.kind].siege || u.target?.t !== "u") u.target = { t: "w", id: seg };
          return;
        }
      }
    }
    u.x = Math.max(-FIELD - 400, Math.min(FIELD + 400, nx));
    u.z = Math.max(-FIELD - 400, Math.min(FIELD + 400, nz));
    u.moving = true;
  }

  private strike(u: SimUnit, tg: { t: "u" | "b" | "w"; id: number }, tp: { x: number; z: number }, buffed: boolean) {
    u.fx = tp.x - u.x;
    u.fz = tp.z - u.z;
    if (u.cooldown > 0) return;
    const kind = KINDS[u.kind];
    if (kind.siege && tg.t === "u") return;
    u.cooldown = kind.interval;
    u.lastAttack = this.tick;

    let dmg = (this.setup.cfg.units[u.kind].attack * kind.interval) / TICK_HZ;
    if (tg.t === "u") dmg = (dmg * counterPct(u.kind, this.unit(tg.id)!.kind)) / 100;
    else dmg = (dmg * KIND_DMG_VS_BUILDING(u.kind, tg.t, tg.t === "b" ? this.buildings[tg.id].b : undefined)) / 100;
    if (buffed) dmg = (dmg * 140) / 100;
    dmg = Math.trunc((dmg * this.rng.range(90, 110)) / 100);
    if (dmg < 1) dmg = 1;

    if (kind.projectile === "none") {
      this.damage(tg, dmg, false);
      return;
    }
    const dx = tp.x - u.x;
    const dz = tp.z - u.z;
    const flight = Math.max(2, Math.ceil(isqrt(dx * dx + dz * dz) / kind.projSpeed));
    this.projectiles.push({
      id: this.nextId++, kind: kind.projectile, team: u.team, fromX: u.x, fromZ: u.z, toX: tp.x, toZ: tp.z,
      launch: this.tick, arrive: this.tick + flight, target: tg, dmg,
    });
  }

  private towerFire() {
    const tower = this.buildings.find((b) => b.b === Building.Tower && b.hp > 0);
    if (!tower || this.tick < this.towerReady) return;
    let best: SimUnit | null = null;
    let bestD = TOWER_RANGE * TOWER_RANGE;
    for (const o of this.units) {
      if (!o.alive || o.team !== 0) continue;
      const dx = o.x - tower.x;
      const dz = o.z - tower.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    if (!best) return;
    this.towerReady = this.tick + TOWER_INTERVAL;
    const per = this.setup.cfg.buildings[Building.Tower].baseOutput;
    const dmg = Math.trunc((tower.level * per * TOWER_INTERVAL) / TICK_HZ / 4);
    const flight = Math.max(2, Math.ceil(isqrt(bestD) / 260));
    const p: Projectile = {
      id: this.nextId++, kind: "arrow", team: 1, fromX: tower.x, fromZ: tower.z, toX: best.x, toZ: best.z,
      launch: this.tick, arrive: this.tick + flight, target: { t: "u", id: best.id }, dmg,
    };
    this.projectiles.push(p);
    this.events.push({ type: "towerShot", projectile: p.id });
  }

  private landProjectiles() {
    const still: Projectile[] = [];
    for (const p of this.projectiles) {
      if (p.arrive > this.tick) {
        still.push(p);
        continue;
      }
      this.damage(p.target, p.dmg, p.kind === "boulder");
    }
    this.projectiles = still;
  }

  private damage(tg: { t: "u" | "b" | "w"; id: number }, dmg: number, big: boolean) {
    if (tg.t === "u") {
      const o = this.unit(tg.id);
      if (!o || !o.alive) return;
      o.hp -= dmg;
      this.events.push({ type: "hit", x: o.x, z: o.z, big });
      if (o.hp <= 0) {
        o.alive = false;
        o.diedAt = this.tick;
        this.events.push({ type: "death", unit: o.id });
      }
      return;
    }
    if (tg.t === "b") {
      const b = this.buildings[tg.id];
      if (b.hp <= 0) return;
      b.hp -= dmg;
      b.lastHit = this.tick;
      this.events.push({ type: "hit", x: b.x, z: b.z, big });
      if (b.hp <= 0) {
        b.hp = 0;
        b.destroyedAt = this.tick;
        this.events.push({ type: "destroyed", building: b.id });
      }
      return;
    }
    if ((this.wall[tg.id] ?? 0) <= 0) return;
    this.wall[tg.id] -= dmg;
    const [x, z] = WALL_SEG_POS[tg.id];
    this.events.push({ type: "hit", x, z, big });
    if (this.wall[tg.id] <= 0) {
      this.wall[tg.id] = 0;
      this.events.push({ type: "wallBreached", segment: tg.id });
    }
  }

  /** Keep bodies from stacking on top of each other. */
  private separate() {
    const live = this.units.filter((u) => u.alive);
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j];
        const min = KINDS[a.kind].radius + KINDS[b.kind].radius;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        if (Math.abs(dx) >= min || Math.abs(dz) >= min) continue;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = isqrt(d2);
        const push = Math.trunc((min - d) / 2) + 1;
        const ux = d === 0 ? (a.id % 2 ? 1000 : -1000) : Math.trunc((dx * 1000) / d);
        const uz = d === 0 ? 0 : Math.trunc((dz * 1000) / d);
        a.x -= Math.trunc((ux * push) / 1000);
        a.z -= Math.trunc((uz * push) / 1000);
        b.x += Math.trunc((ux * push) / 1000);
        b.z += Math.trunc((uz * push) / 1000);
      }
    }
    // Crowding must not shove attackers through a standing wall.
    if (this.wall.length === 0) return;
    for (const u of live) {
      if (u.team !== 0) continue;
      const edge = WALL_R + KINDS[u.kind].radius + 60;
      if (u.px * u.px + u.pz * u.pz >= edge * edge && u.x * u.x + u.z * u.z < edge * edge && this.wall[sectorOf(u.x, u.z)] > 0) {
        u.x = u.px;
        u.z = u.pz;
      }
    }
  }
}

/** Replay a recorded battle from its inputs (what a server does to verify a result). */
export function replay(setup: BattleSetup, log: TimedCommand[]): TacticalResult {
  const sim = new TacticalBattle(setup);
  let i = 0;
  while (!sim.ended) {
    while (i < log.length && log[i].t === sim.tick) {
      const { t: _t, ...cmd } = log[i++];
      sim.command(cmd as BattleCommand);
    }
    sim.step();
  }
  return sim.result();
}
