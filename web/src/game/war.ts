// Modern Warfare: the battle rules. One commander per army, two armies, mirrored bases.
//
// A fixed 10 Hz simulation with a seeded RNG. In a live match the game server runs it and the browsers only draw what it
// sends; in practice the browser runs the very same rules, and the computer commander (warAI.ts) plays through the very
// same validated commands as a person. Nothing here is practice-only. The 3D view never decides anything.
//
// Units are commanded as squads (a rifle squad is ten soldiers, a tank is a squad of one). Every soldier and vehicle is
// still simulated on its own: position, facing, health, magazine, ammunition, suppression, cover.

export const WAR_HZ = 10;
/** Half-sizes of the field, cm (260 m × 160 m). */
export const FIELD_X = 13000;
export const FIELD_Z = 8000;
/** A match lasts at most 2 minutes; at the whistle the higher score wins (equal scores: a draw). */
export const MATCH_TICKS = 2 * 60 * WAR_HZ;
/** The same for both sides, always. */
export const LIMITS = { supply: 1000, infantry: 160, vehicles: 14, artillery: 4 };
// Paced for a 2-minute match: enough to field an opening force at once, and an army within the first minute.
export const START_FUNDS = 1200;
/** funds per tick from your HQ, and from each capture point you hold */
export const BASE_INCOME = 2;
export const POINT_INCOME = 1;
/** around your HQ: vehicles are repaired, ammunition restocked and infantry squads brought back to strength */
export const BASE_R = 4500;
export const QUEUE_MAX = 5;
export const MAX_COMMANDS_PER_TICK = 16;
const CAPTURE_FULL = 300;

export type Side = 0 | 1;
export type UnitKind = "rifle" | "at" | "light" | "mbt" | "arty";
export type StructKind = "hq" | "barracks" | "depot" | "bunker";
export type Cls = "inf" | "veh" | "arty" | "struct";
export type Factory = "barracks" | "depot";

export interface WeaponDef {
  name: "rifle" | "rocket" | "autocannon" | "cannon" | "howitzer" | "mg";
  /** cm */
  range: number;
  minRange: number;
  /** ticks between shots in a magazine */
  interval: number;
  mag: number;
  /** ticks to reload a magazine */
  reload: number;
  /** base hit chance at point blank */
  acc: number;
  /** damage to infantry, to vehicles (before facing), to structures */
  soft: number;
  armour: number;
  struct: number;
  /** splash radius, cm */
  aoe: number;
  /** rounds carried (-1: as many as you like); restocked at your base */
  ammo: number;
  indirect: boolean;
  /** ticks a shell flies */
  flight: number;
  /** base scatter of an indirect shell, cm (plus 4% of the distance) */
  scatter: number;
}

export interface KindDef {
  title: string;
  cls: Cls;
  /** soldiers (or vehicles) in the squad */
  size: number;
  /** funds to build */
  cost: number;
  /** supply the whole squad takes up while it exists (each soldier or vehicle its share) */
  supply: number;
  /** ticks to build */
  build: number;
  hp: number;
  /** cm per tick at full speed */
  speed: number;
  /** hull turn rate, rad per tick (vehicles); infantry turn freely */
  turn: number;
  /** cm per tick² */
  accel: number;
  /** turret traverse, rad per tick (0: no turret) */
  turret: number;
  radius: number;
  sight: number;
  /** damage taken from the front, side, rear (vehicles) */
  facing: [number, number, number];
  weapon: WeaponDef;
  from: Factory;
  /** what it would rather shoot at */
  prefers: "inf" | "veh";
}

const W = (w: Partial<WeaponDef> & Pick<WeaponDef, "name" | "range">): WeaponDef => ({
  minRange: 0, interval: 1, mag: 1, reload: 30, acc: 0.5, soft: 0, armour: 0, struct: 0, aoe: 0, ammo: -1, indirect: false, flight: 0, scatter: 0, ...w,
});

export const KINDS: Record<UnitKind, KindDef> = {
  rifle: {
    title: "Rifle squad", cls: "inf", size: 10, cost: 60, supply: 40, build: 48, hp: 100, speed: 36, turn: 1, accel: 99, turret: 0, radius: 40, sight: 5500,
    facing: [1, 1, 1], from: "barracks", prefers: "inf",
    weapon: W({ name: "rifle", range: 4500, interval: 9, mag: 10, reload: 35, acc: 0.42, soft: 14, armour: 0.4, struct: 2 }),
  },
  at: {
    title: "Anti-armour team", cls: "inf", size: 4, cost: 70, supply: 24, build: 56, hp: 100, speed: 32, turn: 1, accel: 99, turret: 0, radius: 40, sight: 5000,
    facing: [1, 1, 1], from: "barracks", prefers: "veh",
    weapon: W({ name: "rocket", range: 4000, interval: 1, mag: 1, reload: 60, acc: 0.62, soft: 18, armour: 190, struct: 110, aoe: 150, ammo: 5 }),
  },
  light: {
    title: "Light tank", cls: "veh", size: 1, cost: 70, supply: 36, build: 68, hp: 900, speed: 80, turn: 0.1, accel: 6, turret: 0.15, radius: 170, sight: 6500,
    facing: [0.8, 1.1, 1.5], from: "depot", prefers: "inf",
    weapon: W({ name: "autocannon", range: 5200, interval: 4, mag: 8, reload: 35, acc: 0.45, soft: 20, armour: 28, struct: 22, aoe: 100, ammo: 160 }),
  },
  mbt: {
    title: "Main battle tank", cls: "veh", size: 1, cost: 120, supply: 55, build: 104, hp: 1600, speed: 52, turn: 0.06, accel: 3, turret: 0.08, radius: 220, sight: 6000,
    facing: [0.5, 1, 1.5], from: "depot", prefers: "veh",
    weapon: W({ name: "cannon", range: 6000, reload: 65, acc: 0.7, soft: 70, armour: 320, struct: 220, aoe: 350, ammo: 30 }),
  },
  arty: {
    title: "Artillery", cls: "arty", size: 1, cost: 90, supply: 45, build: 96, hp: 600, speed: 28, turn: 0.05, accel: 2, turret: 0, radius: 200, sight: 3000,
    facing: [1, 1.2, 1.5], from: "depot", prefers: "inf",
    weapon: W({ name: "howitzer", range: 17000, minRange: 3500, reload: 85, soft: 85, armour: 120, struct: 170, aoe: 700, ammo: 24, indirect: true, flight: 35, scatter: 500 }),
  },
};
export const UNIT_KINDS = Object.keys(KINDS) as UnitKind[];

export interface StructDef {
  title: string;
  hp: number;
  radius: number;
  weapon: WeaponDef | null;
  sight: number;
}
export const STRUCTS: Record<StructKind, StructDef> = {
  hq: { title: "Headquarters", hp: 8000, radius: 900, weapon: null, sight: 6000 },
  barracks: { title: "Barracks", hp: 3000, radius: 700, weapon: null, sight: 4000 },
  depot: { title: "Vehicle depot", hp: 3000, radius: 800, weapon: null, sight: 4000 },
  bunker: { title: "Bunker", hp: 2200, radius: 350, sight: 5600, weapon: W({ name: "mg", range: 5200, interval: 2, mag: 25, reload: 30, acc: 0.3, soft: 11, armour: 1, struct: 1 }) },
};

/** side 0's base; side 1's is its mirror image (x → −x) */
const BASE_LAYOUT: { kind: StructKind; x: number; z: number }[] = [
  { kind: "hq", x: -11500, z: 0 },
  { kind: "barracks", x: -10200, z: -2600 },
  { kind: "depot", x: -10200, z: 2600 },
  { kind: "bunker", x: -8300, z: -1600 },
  { kind: "bunker", x: -8300, z: 1600 },
];
const SPAWN: Record<Factory, [number, number]> = { barracks: [-9200, -2600], depot: [-9000, 2600] };
const HOME: [number, number] = [-7600, 0];

export interface Circle {
  x: number;
  z: number;
  r: number;
}
/** houses block movement and line of sight; forests hide (and slow) whoever is inside them */
export const HOUSES: Circle[] = mirror([
  { x: -1400, z: -900, r: 450 }, { x: -1400, z: 900, r: 450 }, { x: -3500, z: -5600, r: 500 }, { x: -3500, z: 5600, r: 500 },
]).concat([{ x: 0, z: -1900, r: 500 }, { x: 0, z: 1900, r: 500 }]);
export const FORESTS: Circle[] = mirror([
  { x: -5200, z: -3400, r: 1600 }, { x: -5200, z: 3600, r: 1700 }, { x: -2000, z: -6400, r: 1300 }, { x: -2000, z: 6500, r: 1300 },
]);
export const POINTS: Circle[] = [
  { x: 0, z: 0, r: 1500 },
  { x: 0, z: -5500, r: 1300 },
  { x: 0, z: 5500, r: 1300 },
];
/** the nearest cover to a spot (inside a wood's edge, or tucked against a house), if one is close; else the spot */
export function coverNear(x: number, z: number): [number, number] {
  let best: [number, number] = [x, z];
  let bd = Infinity;
  for (const f of FORESTS) {
    const d = len(x - f.x, z - f.z);
    if (d <= f.r * 0.8) return [x, z]; // already in the trees
    if (d < f.r + 1200 && d - f.r < bd) {
      bd = d - f.r;
      best = [f.x + ((x - f.x) / d) * f.r * 0.7, f.z + ((z - f.z) / d) * f.r * 0.7];
    }
  }
  for (const h of HOUSES) {
    const d = len(x - h.x, z - h.z);
    if (d <= h.r + 200) return [x, z]; // already by a house
    if (d < h.r + 1000 && d - h.r < bd) {
      bd = d - h.r;
      best = [h.x + ((x - h.x) / d) * (h.r + 150), h.z + ((z - h.z) / d) * (h.r + 150)];
    }
  }
  return best;
}

function mirror(c: Circle[]): Circle[] {
  return c.flatMap((o) => [o, { ...o, x: -o.x }]);
}
/** a point of side 0's map, as side `s` sees it */
export const sideX = (s: Side, x: number) => (s === 0 ? x : -x);

export type Order =
  | { t: "hold"; x: number; z: number }
  | { t: "move"; x: number; z: number; stand?: true }
  | { t: "attackMove"; x: number; z: number; stand?: true }
  | { t: "attack"; target: number }
  | { t: "fireAt"; x: number; z: number }
  | { t: "defend"; x: number; z: number; r: number }
  | { t: "patrol"; x: number; z: number; x2: number; z2: number; leg: 0 | 1 }
  | { t: "follow"; squad: number }
  | { t: "retreat" }
  | { t: "regroup"; x: number; z: number }
  | { t: "return" };
export type OrderType = Order["t"];

export type OrderSpec =
  | { t: "hold" | "retreat" | "return" | "regroup" }
  | { t: "move" | "attackMove" | "fireAt" | "defend"; x: number; z: number; /** on arrival, stand ground (defend, use cover) instead of holding */ stand?: boolean }
  | { t: "attack"; target: number }
  | { t: "patrol"; x: number; z: number }
  | { t: "follow"; squad: number };

export type WarCommand =
  | { c: "order"; squads: number[]; o: OrderSpec }
  | { c: "build"; kind: UnitKind }
  | { c: "cancel"; at: Factory }
  | { c: "rally"; x: number; z: number }
  | { c: "surrender" };

export interface Ent {
  id: number;
  side: Side;
  kind: UnitKind | StructKind;
  cls: Cls;
  squad: number;
  x: number;
  z: number;
  /** hull facing: forward is (sin yaw, cos yaw) */
  yaw: number;
  /** turret (or weapon) facing, world */
  tyaw: number;
  speed: number;
  hp: number;
  maxHp: number;
  radius: number;
  target: number;
  cd: number;
  mag: number;
  reload: number;
  ammo: number;
  maxAmmo: number;
  /** 0..1, from being shot at; pinned above 0.6 */
  sup: number;
  /** ticks without moving */
  still: number;
  moving: boolean;
  /** last tick it fired, and was hit */
  fired: number;
  hit: number;
  /** its number among its own side's units: what spreads its work over the ticks, the same for both sides */
  n: number;
  /** formation place in its squad */
  ox: number;
  oz: number;
  alive: boolean;
}

export interface Squad {
  id: number;
  side: Side;
  kind: UnitKind;
  members: number[];
  /** full strength */
  size: number;
  order: Order;
  goalX: number;
  goalZ: number;
  /** stopped to fight */
  engaged: boolean;
  quiet: number;
  /** formation facing */
  fx: number;
  fz: number;
  /** its number among its own side's squads */
  n: number;
  /** where the fight is: the middle of what its soldiers are shooting at */
  hotX: number;
  hotZ: number;
}

export interface Job {
  kind: UnitKind;
  left: number;
}

export interface Commander {
  side: Side;
  funds: number;
  queue: Record<Factory, Job[]>;
  rally: [number, number];
  destroyed: number;
  structDmg: number;
  surrendered: boolean;
  cmds: number;
  rejected: number;
}

export interface CapturePoint extends Circle {
  /** −300 (side 1) … +300 (side 0) */
  progress: number;
  owner: Side | -1;
}

interface Shell {
  side: Side;
  from: number;
  x: number;
  z: number;
  land: number;
  w: WeaponDef;
}

export type WarEvent =
  | { e: "shot"; from: number; to: number; w: WeaponDef["name"]; hit: boolean; x: number; z: number; x2: number; z2: number }
  | { e: "shell"; from: number; x: number; z: number; land: number }
  | { e: "boom"; x: number; z: number; r: number; big: boolean }
  | { e: "die"; id: number; kind: Ent["kind"]; side: Side; x: number; z: number }
  | { e: "spawn"; squad: number; side: Side; kind: UnitKind }
  | { e: "capture"; point: number; side: Side | -1 }
  | { e: "reject"; side: Side; why: string };

export interface WarResult {
  winner: Side | -1;
  reason: "hq" | "time" | "surrender";
  score: [number, number];
}

export interface WarOptions {
  seed?: number;
  /** both sides draw their luck from identically seeded streams (mirror tests: the game should then stay a mirror image) */
  mirrorLuck?: boolean;
  /** match length in ticks */
  ticks?: number;
  funds?: number;
}

const wrap = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
/** length of (x, z): much faster than Math.hypot, which matters a few hundred thousand times a second */
const len = (x: number, z: number) => Math.sqrt(x * x + z * z);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
function mulberry(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** does the segment a→b pass through a house? */
function blocked(ax: number, az: number, bx: number, bz: number): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  for (const h of HOUSES) {
    const t = clamp(((h.x - ax) * dx + (h.z - az) * dz) / l2, 0, 1);
    const px = ax + dx * t - h.x;
    const pz = az + dz * t - h.z;
    if (px * px + pz * pz < h.r * h.r * 0.8) return true;
  }
  return false;
}
export const inForest = (x: number, z: number) => FORESTS.some((f) => (x - f.x) ** 2 + (z - f.z) ** 2 < f.r * f.r);
export const nearHouse = (x: number, z: number) => HOUSES.some((h) => len(x - h.x, z - h.z) < h.r + 260);

export class War {
  tick = 0;
  phase: "fight" | "over" = "fight";
  result: WarResult | null = null;
  ents: Ent[] = [];
  squads = new Map<number, Squad>();
  cmd: [Commander, Commander];
  points: CapturePoint[];
  shells: Shell[] = [];
  events: WarEvent[] = [];
  readonly ticks: number;
  /** each side's own luck: one side's shots never move the other side's dice */
  private rng: [() => number, () => number];
  private count: [number, number] = [0, 0];
  private squadCount: [number, number] = [0, 0];
  private nextId = 1;
  /** this tick's hits, applied together once everyone has fired (so nobody shoots first just by being earlier in the list) */
  private hits: { by: Ent; t: Ent; w: WeaponDef }[] = [];
  private blasts: { side: Side; by: Ent; x: number; z: number; w: WeaponDef; skip: number }[] = [];
  /** this tick's suppression (target, amount, …), also applied once everyone has fired */
  private sups: (Ent | number)[] = [];
  private nextSquad = 1;
  /** fine 5 m cells of each side's soldiers and vehicles, for keeping apart */
  private grid: [Map<number, number[]>, Map<number, number[]>] = [new Map(), new Map()];
  /** coarse 20 m cells per side, for finding targets */
  private coarse: [Map<number, Ent[]>, Map<number, Ent[]>] = [new Map(), new Map()];

  constructor(opts: WarOptions = {}) {
    const seed = opts.seed ?? 1;
    this.rng = [mulberry(seed), mulberry(opts.mirrorLuck ? seed : (seed ^ 0x5bd1e995) >>> 0)];
    this.ticks = opts.ticks ?? MATCH_TICKS;
    const funds = opts.funds ?? START_FUNDS;
    const mk = (side: Side): Commander => ({
      side, funds, queue: { barracks: [], depot: [] }, rally: [sideX(side, HOME[0]), HOME[1]], destroyed: 0, structDmg: 0, surrendered: false, cmds: 0, rejected: 0,
    });
    this.cmd = [mk(0), mk(1)];
    this.points = POINTS.map((p) => ({ ...p, progress: 0, owner: -1 }));
    for (const side of [0, 1] as Side[])
      for (const b of BASE_LAYOUT) {
        const d = STRUCTS[b.kind];
        this.addEnt(side, b.kind, "struct", -1, sideX(side, b.x), b.z, side === 0 ? Math.PI / 2 : -Math.PI / 2, d.hp, d.radius, d.weapon);
      }
  }

  // ------------------------------------------------------------------ queries

  ent(id: number): Ent | undefined {
    return id > 0 ? this.ents[id - 1] : undefined;
  }
  structure(side: Side, kind: StructKind): Ent | undefined {
    return this.ents.find((e) => e.alive && e.side === side && e.kind === kind);
  }
  squadsOf(side: Side): Squad[] {
    return [...this.squads.values()].filter((s) => s.side === side);
  }
  /** what a commander has in use: supply, infantry places, vehicles, guns (queued units count) */
  usage(side: Side) {
    let supply = 0;
    let infantry = 0;
    let vehicles = 0;
    let artillery = 0;
    const add = (k: UnitKind) => {
      const d = KINDS[k];
      supply += d.supply;
      if (d.cls === "inf") infantry += d.size;
      else if (d.cls === "veh") vehicles += d.size;
      else artillery += d.size;
    };
    // what is alive counts (a squad that has lost men frees their share), and so does what is waiting to be built
    for (const s of this.squads.values()) {
      if (s.side !== side) continue;
      const d = KINDS[s.kind];
      const alive = s.members.reduce((n, id) => n + (this.ents[id - 1].alive ? 1 : 0), 0);
      supply += (d.supply * alive) / d.size;
      if (d.cls === "inf") infantry += alive;
      else if (d.cls === "veh") vehicles += alive;
      else artillery += alive;
    }
    for (const f of ["barracks", "depot"] as Factory[]) for (const j of this.cmd[side].queue[f]) add(j.kind);
    supply = Math.round(supply);
    return { supply, infantry, vehicles, artillery };
  }
  /** can this commander build one more of these right now? (and if not, why) */
  canBuild(side: Side, kind: UnitKind): string | null {
    const d = KINDS[kind];
    if (!d) return "unknown unit";
    const c = this.cmd[side];
    if (!this.structure(side, d.from)) return `${STRUCTS[d.from].title} destroyed`;
    if (c.queue[d.from].length >= QUEUE_MAX) return "queue full";
    if (c.funds < d.cost) return "not enough funds";
    const u = this.usage(side);
    if (u.supply + d.supply > LIMITS.supply) return "supply limit";
    if (d.cls === "inf" && u.infantry + d.size > LIMITS.infantry) return "infantry limit";
    if (d.cls === "veh" && u.vehicles + d.size > LIMITS.vehicles) return "vehicle limit";
    if (d.cls === "arty" && u.artillery + d.size > LIMITS.artillery) return "artillery limit";
    return null;
  }
  centroid(s: Squad): [number, number] {
    let x = 0;
    let z = 0;
    let n = 0;
    for (const id of s.members) {
      const e = this.ents[id - 1];
      if (!e.alive) continue;
      x += e.x;
      z += e.z;
      n++;
    }
    return n ? [x / n, z / n] : [s.goalX, s.goalZ];
  }
  /** can `side` see this enemy (any of its soldiers, vehicles or buildings in sight, with a clear view)? */
  spotted(side: Side, t: Ent): boolean {
    if (t.cls === "struct") return true;
    const hidden = t.cls === "inf" && inForest(t.x, t.z);
    for (const e of this.ents) {
      if (!e.alive || e.side !== side) continue;
      const sight = hidden ? 2500 : e.cls === "struct" ? STRUCTS[e.kind as StructKind].sight : KINDS[e.kind as UnitKind].sight;
      const d2 = (e.x - t.x) ** 2 + (e.z - t.z) ** 2;
      if (d2 < sight * sight && !blocked(e.x, e.z, t.x, t.z)) return true;
    }
    return false;
  }
  /** victory points: enemy value destroyed, damage done to enemy buildings, capture points held */
  score(side: Side): number {
    const c = this.cmd[side];
    return Math.round(c.destroyed + c.structDmg / 10 + this.points.filter((p) => p.owner === side).length * 60);
  }

  // ------------------------------------------------------------------ commands (the only way in, for people and the computer alike)

  /** Apply one command from `side`. Returns why it was refused, or null. Bad commands are ignored, never trusted. */
  command(side: Side, raw: unknown): string | null {
    const why = this.validate(side, raw);
    if (why) {
      this.cmd[side].rejected++;
      this.events.push({ e: "reject", side, why });
    }
    return why;
  }

  private validate(side: Side, raw: unknown): string | null {
    if (this.phase !== "fight") return "match over";
    const c = this.cmd[side];
    if (++c.cmds > MAX_COMMANDS_PER_TICK) return "too many commands";
    if (!raw || typeof raw !== "object") return "bad command";
    const m = raw as Record<string, unknown>;
    switch (m.c) {
      case "surrender":
        c.surrendered = true;
        return null;
      case "rally": {
        if (!isNum(m.x) || !isNum(m.z)) return "bad position";
        if (sideX(side, m.x) > 0) return "rally point must be on your half";
        c.rally = [clamp(m.x, -FIELD_X, FIELD_X), clamp(m.z, -FIELD_Z, FIELD_Z)];
        return null;
      }
      case "build": {
        const kind = m.kind as UnitKind;
        if (!UNIT_KINDS.includes(kind)) return "unknown unit";
        const no = this.canBuild(side, kind);
        if (no) return no;
        const d = KINDS[kind];
        c.funds -= d.cost;
        c.queue[d.from].push({ kind, left: d.build });
        return null;
      }
      case "cancel": {
        const at = m.at as Factory;
        if (at !== "barracks" && at !== "depot") return "bad factory";
        const j = c.queue[at].pop();
        if (!j) return "nothing to cancel";
        c.funds += KINDS[j.kind].cost;
        return null;
      }
      case "order": {
        if (!Array.isArray(m.squads) || m.squads.length === 0 || m.squads.length > 60) return "bad squads";
        const list: Squad[] = [];
        for (const id of m.squads) {
          const s = isNum(id) ? this.squads.get(id) : undefined;
          if (!s || s.side !== side) return "not your squad";
          if (!list.includes(s)) list.push(s);
        }
        const o = m.o as Record<string, unknown> | undefined;
        if (!o || typeof o !== "object") return "bad order";
        const t = o.t as OrderType;
        const pos = () => (isNum(o.x) && isNum(o.z) ? [clamp(o.x, -FIELD_X, FIELD_X), clamp(o.z, -FIELD_Z, FIELD_Z)] : null);
        switch (t) {
          case "hold":
            for (const s of list) {
              const [x, z] = this.centroid(s);
              this.give(s, { t: "hold", x, z }, x, z);
            }
            return null;
          case "retreat":
          case "return":
            list.forEach((s, k) => {
              const [x, z] = this.home(side, k);
              this.give(s, t === "retreat" ? { t: "retreat" } : { t: "return" }, x, z);
            });
            return null;
          case "regroup": {
            // meet at the middle of the selected squads
            let x = 0;
            let z = 0;
            for (const s of list) {
              const [a, b] = this.centroid(s);
              x += a / list.length;
              z += b / list.length;
            }
            this.formUp(list, x, z, (s, gx, gz) => ({ t: "regroup", x: gx, z: gz }));
            return null;
          }
          case "move":
          case "attackMove":
          case "defend":
          case "fireAt": {
            const p = pos();
            if (!p) return "bad position";
            if (t === "fireAt") {
              const guns = list.filter((s) => KINDS[s.kind].weapon.indirect);
              if (!guns.length) return "only artillery can fire at a position";
              for (const s of guns) {
                const [x, z] = this.centroid(s);
                this.give(s, { t: "fireAt", x: p[0], z: p[1] }, x, z);
              }
              return null;
            }
            const stand = (o as { stand?: unknown }).stand === true && t !== "defend";
            this.formUp(list, p[0], p[1], (s, gx, gz) => (t === "defend" ? { t, x: gx, z: gz, r: 2500 } : stand ? { t, x: gx, z: gz, stand: true } : { t, x: gx, z: gz }));
            return null;
          }
          case "patrol": {
            const p = pos();
            if (!p) return "bad position";
            for (const s of list) {
              const [x, z] = this.centroid(s);
              this.give(s, { t: "patrol", x: p[0], z: p[1], x2: x, z2: z, leg: 0 }, p[0], p[1]);
            }
            return null;
          }
          case "attack": {
            const target = isNum(o.target) ? this.ent(o.target) : undefined;
            if (!target || !target.alive || target.side === side) return "bad target";
            for (const s of list) this.give(s, { t: "attack", target: target.id }, target.x, target.z);
            return null;
          }
          case "follow": {
            const lead = isNum(o.squad) ? this.squads.get(o.squad) : undefined;
            if (!lead || lead.side !== side) return "bad squad to follow";
            for (const s of list) if (s !== lead) this.give(s, { t: "follow", squad: lead.id }, s.goalX, s.goalZ);
            return null;
          }
          default:
            return "unknown order";
        }
      }
      default:
        return "unknown command";
    }
  }

  /** spread a group's goals across the direction of travel, so squads don't pile into one spot */
  private formUp(list: Squad[], x: number, z: number, make: (s: Squad, gx: number, gz: number) => Order) {
    let cx = 0;
    let cz = 0;
    for (const s of list) {
      const [a, b] = this.centroid(s);
      cx += a / list.length;
      cz += b / list.length;
    }
    let dx = x - cx;
    let dz = z - cz;
    const l = len(dx, dz);
    if (l < 1) [dx, dz] = [1, 0];
    else [dx, dz] = [dx / l, dz / l];
    const px = -dz;
    const pz = dx;
    // side 1 lays its lines out as the mirror image of side 0's (the same squads end up in the same rows)
    const sgn = list[0].side === 0 ? 1 : -1;
    const width = (s: Squad) => (KINDS[s.kind].cls === "inf" ? (KINDS[s.kind].size > 5 ? 1500 : 900) : 800);
    const sorted = [...list].sort((a, b) => {
      const [ax, az] = this.centroid(a);
      const [bx, bz] = this.centroid(b);
      return sgn * (ax * px + az * pz - (bx * px + bz * pz));
    });
    // rows of at most 60 m across; the rest form up behind
    const rows: Squad[][] = [[]];
    let used = 0;
    for (const s of sorted) {
      if (used + width(s) > 6000 && rows[rows.length - 1].length) {
        rows.push([]);
        used = 0;
      }
      rows[rows.length - 1].push(s);
      used += width(s);
    }
    const place = new Map<Squad, [number, number]>();
    rows.forEach((row, r) => {
      const total = row.reduce((v, q) => v + width(q), 0);
      let at = -total / 2;
      for (const s of row) {
        const off = sgn * (at + width(s) / 2);
        at += width(s);
        place.set(s, [off, -r * 1300]);
      }
    });
    for (const s of sorted) {
      const [off, back] = place.get(s)!;
      const gx = clamp(x + px * off + dx * back, -FIELD_X, FIELD_X);
      const gz = clamp(z + pz * off + dz * back, -FIELD_Z, FIELD_Z);
      s.fx = dx;
      s.fz = dz;
      this.give(s, make(s, gx, gz), gx, gz);
    }
  }

  private home(side: Side, k: number): [number, number] {
    return [sideX(side, -9000), clamp(((k % 5) - 2) * 1000, -FIELD_Z, FIELD_Z)];
  }

  private give(s: Squad, o: Order, gx: number, gz: number) {
    s.order = o;
    s.goalX = gx;
    s.goalZ = gz;
    s.engaged = false;
    s.quiet = 0;
    for (const id of s.members) {
      const e = this.ents[id - 1];
      if (o.t === "attack") e.target = o.target;
      else if (o.t === "retreat") e.target = -1;
    }
  }

  // ------------------------------------------------------------------ the tick

  /** One tick. `commands[side]` are that commander's commands this tick (people and computer alike). */
  step(commands: [unknown[], unknown[]] = [[], []]) {
    this.events = [];
    if (this.phase !== "fight") return;
    for (const side of [0, 1] as Side[]) {
      this.cmd[side].cmds = 0;
      for (const c of commands[side] ?? []) this.command(side, c);
    }
    this.economy();
    this.capture();
    this.buildGrid();
    for (const s of this.squads.values()) this.lead(s);
    // everyone aims and fires at where things stand at the start of the tick, then everyone moves: nobody acts on what
    // the other side has already done this tick just by coming later in the list
    for (const e of this.ents) if (e.alive) this.aim(e);
    for (let i = 0; i < this.sups.length; i += 2) {
      const t = this.sups[i] as Ent;
      t.sup = Math.min(1, t.sup + (this.sups[i + 1] as number));
    }
    this.sups.length = 0;
    // decisions about where to go use where everyone stood at the start of the tick
    for (const e of this.ents) {
      this.snapX[e.id - 1] = e.x;
      this.snapZ[e.id - 1] = e.z;
    }
    for (const e of this.ents) if (e.alive && e.cls !== "struct") this.act(e);
    for (const e of this.ents) if (e.alive && e.cls !== "struct") this.separate(e);
    for (const e of this.ents) if (e.alive && e.cls !== "struct") this.settle(e);
    for (const h of this.hits) this.damage(h.by, h.t, h.w, 1);
    for (const b of this.blasts) this.splash(b.side, b.by, b.x, b.z, b.w, b.skip);
    this.hits.length = 0;
    this.blasts.length = 0;
    this.landShells();
    this.base();
    this.cleanup();
    this.tick++;
    this.decide();
  }

  private addEnt(side: Side, kind: Ent["kind"], cls: Cls, squad: number, x: number, z: number, yaw: number, hp: number, radius: number, w: WeaponDef | null): Ent {
    const e: Ent = {
      id: this.nextId++, side, kind, cls, squad, x, z, yaw, tyaw: yaw, speed: 0, hp, maxHp: hp, radius, target: -1, cd: 0, mag: w?.mag ?? 0, reload: 0,
      ammo: w?.ammo ?? 0, maxAmmo: w?.ammo ?? 0, sup: 0, still: 99, moving: false, fired: -99, hit: -99, n: this.count[side]++, ox: 0, oz: 0, alive: true,
    };
    this.ents.push(e);
    return e;
  }

  private weaponOf(e: Ent): WeaponDef | null {
    return e.cls === "struct" ? STRUCTS[e.kind as StructKind].weapon : KINDS[e.kind as UnitKind].weapon;
  }

  private economy() {
    for (const c of this.cmd) {
      if (this.structure(c.side, "hq")) c.funds += BASE_INCOME;
      c.funds += this.points.filter((p) => p.owner === c.side).length * POINT_INCOME;
      for (const f of ["barracks", "depot"] as Factory[]) {
        const q = c.queue[f];
        if (!q.length) continue;
        if (!this.structure(c.side, f)) {
          // the building is gone: what was waiting is refunded
          for (const j of q) c.funds += KINDS[j.kind].cost;
          q.length = 0;
          continue;
        }
        if (--q[0].left <= 0) this.spawn(c.side, q.shift()!.kind, f);
      }
    }
  }

  private spawn(side: Side, kind: UnitKind, f: Factory) {
    const d = KINDS[kind];
    const s: Squad = { id: this.nextSquad++, side, kind, members: [], size: d.size, order: { t: "hold", x: 0, z: 0 }, goalX: 0, goalZ: 0, engaged: false, quiet: 0, fx: side === 0 ? 1 : -1, fz: 0, n: this.squadCount[side]++, hotX: 0, hotZ: 0 };
    const [sx, sz] = SPAWN[f];
    const x0 = sideX(side, sx);
    for (let i = 0; i < d.size; i++) {
      const e = this.addEnt(side, kind, d.cls, s.id, x0 + sideX(side, (this.rng[side]() - 0.5) * 300), sz + (i - d.size / 2) * 120, side === 0 ? Math.PI / 2 : -Math.PI / 2, d.hp, d.radius, d.weapon);
      this.slot(e, i, d.size);
      s.members.push(e.id);
    }
    this.squads.set(s.id, s);
    const [rx, rz] = this.cmd[side].rally;
    const r = this.rng[side];
    this.give(s, { t: "attackMove", x: rx, z: rz }, rx + sideX(side, (r() - 0.5) * 1600), rz + (r() - 0.5) * 1600);
    this.events.push({ e: "spawn", squad: s.id, side, kind });
  }

  /** place in formation: two ranks for a big squad, a line for a small one */
  private slot(e: Ent, i: number, size: number) {
    if (size === 1) return;
    const perRank = size > 6 ? Math.ceil(size / 2) : size;
    const rank = Math.floor(i / perRank);
    const file = i % perRank;
    e.ox = (file - (perRank - 1) / 2) * 260; // across
    e.oz = -rank * 260; // behind
  }

  private capture() {
    this.points.forEach((p, i) => {
      let n0 = 0;
      let n1 = 0;
      for (const e of this.ents) {
        if (!e.alive || e.cls === "struct" || e.cls === "arty") continue;
        if ((e.x - p.x) ** 2 + (e.z - p.z) ** 2 < p.r * p.r) e.side === 0 ? n0++ : n1++;
      }
      if (n0 && !n1) p.progress = Math.min(CAPTURE_FULL, p.progress + Math.min(5, n0));
      else if (n1 && !n0) p.progress = Math.max(-CAPTURE_FULL, p.progress - Math.min(5, n1));
      const was = p.owner;
      if (p.progress >= CAPTURE_FULL) p.owner = 0;
      else if (p.progress <= -CAPTURE_FULL) p.owner = 1;
      else if ((p.owner === 0 && p.progress <= 0) || (p.owner === 1 && p.progress >= 0)) p.owner = -1;
      if (p.owner !== was) this.events.push({ e: "capture", point: i, side: p.owner });
    });
  }

  private buildGrid() {
    this.blocks = [...HOUSES];
    for (const b of this.ents) if (b.alive && b.cls === "struct") this.blocks.push({ x: b.x, z: b.z, r: b.radius });
    this.grid[0].clear();
    this.grid[1].clear();
    this.coarse[0].clear();
    this.coarse[1].clear();
    for (const e of this.ents) {
      if (!e.alive) continue;
      const ck = this.ccell(e.x, e.z);
      const m = this.coarse[e.side];
      const a = m.get(ck);
      if (a) a.push(e);
      else m.set(ck, [e]);
    }
    for (const e of this.ents) {
      if (!e.alive || e.cls === "struct") continue;
      const k = this.cell(e.x, e.z);
      const g = this.grid[e.side];
      const a = g.get(k);
      if (a) a.push(e.id);
      else g.set(k, [e.id]);
    }
  }
  private ccell(x: number, z: number) {
    return (Math.floor((x + 20000) / 2000) << 8) | Math.floor((z + 20000) / 2000);
  }
  private cell(x: number, z: number) {
    return (Math.floor((x + 20000) / 500) << 8) | Math.floor((z + 20000) / 500);
  }

  /** squad-level: where it is going, and whether it has stopped to fight */
  private lead(s: Squad) {
    const o = s.order;
    const [cx, cz] = this.centroid(s);
    const arrived = len(cx - s.goalX, cz - s.goalZ) < (KINDS[s.kind].cls === "inf" ? 500 : 350);
    // anyone in the squad with a live target in range?
    let fighting = false;
    let hx = 0;
    let hz = 0;
    let hn = 0;
    for (const id of s.members) {
      const e = this.ents[id - 1];
      if (!e.alive || e.target <= 0) continue;
      const t = this.ents[e.target - 1];
      if (!t.alive) continue;
      if (e.fired > this.tick - 25) fighting = true;
      hx += t.x;
      hz += t.z;
      hn++;
    }
    if (hn) {
      s.hotX = hx / hn;
      s.hotZ = hz / hn;
    }
    s.quiet = fighting ? 0 : s.quiet + 1;
    switch (o.t) {
      case "move":
      case "regroup":
        if (arrived) {
          if (o.t === "move" && o.stand) this.standGround(s, s.goalX, s.goalZ);
          else s.order = { t: "hold", x: s.goalX, z: s.goalZ };
        }
        s.engaged = false;
        break;
      case "retreat":
        s.engaged = false;
        if (arrived) s.order = { t: "hold", x: s.goalX, z: s.goalZ };
        break;
      case "attackMove":
        s.engaged = fighting || (s.engaged && s.quiet < 12);
        if (arrived && !s.engaged) {
          if (o.stand) this.standGround(s, s.goalX, s.goalZ);
          else s.order = { t: "hold", x: s.goalX, z: s.goalZ };
        }
        break;
      case "return":
        s.engaged = fighting || (s.engaged && s.quiet < 12);
        if (arrived && !s.engaged) s.order = { t: "defend", x: s.goalX, z: s.goalZ, r: 4000 };
        break;
      case "patrol":
        s.engaged = fighting || (s.engaged && s.quiet < 12);
        if (arrived && !s.engaged) {
          const leg: 0 | 1 = o.leg === 0 ? 1 : 0;
          s.order = { ...o, leg };
          s.goalX = leg === 0 ? o.x : o.x2;
          s.goalZ = leg === 0 ? o.z : o.z2;
        }
        break;
      case "hold":
      case "fireAt":
        s.engaged = true;
        break;
      case "defend": {
        // see off anyone who comes near the place, but don't chase far
        if ((this.tick + s.n) % 5 !== 0) {
          s.engaged = fighting || (s.engaged && s.quiet < 12) || arrived;
          break;
        }
        const foe = this.nearestFoe(s.side, o.x, o.z, o.r);
        if (foe && len(foe.x - o.x, foe.z - o.z) < o.r) {
          s.goalX = foe.x;
          s.goalZ = foe.z;
          s.engaged = fighting;
        } else {
          s.goalX = o.x;
          s.goalZ = o.z;
          s.engaged = fighting || arrived;
        }
        break;
      }
      case "follow": {
        const lead = this.squads.get(o.squad);
        if (!lead) {
          s.order = { t: "hold", x: cx, z: cz };
          break;
        }
        const [lx, lz] = this.centroid(lead);
        s.goalX = lx - lead.fx * 900;
        s.goalZ = lz - lead.fz * 900;
        s.fx = lead.fx;
        s.fz = lead.fz;
        s.engaged = fighting || (s.engaged && s.quiet < 12);
        break;
      }
      case "attack": {
        const t = this.ent(o.target);
        if (!t || !t.alive) {
          // that one is down: take on the rest of its squad, or stop
          const sq = t ? this.squads.get(t.squad) : undefined;
          const next = sq?.members.map((id) => this.ents[id - 1]).find((m) => m.alive);
          if (next) {
            s.order = { t: "attack", target: next.id };
            for (const id of s.members) this.ents[id - 1].target = next.id;
          } else s.order = { t: "hold", x: cx, z: cz };
          break;
        }
        s.goalX = t.x;
        s.goalZ = t.z;
        s.engaged = false;
        break;
      }
    }
  }

  /**
   * A squad that has got where it was sent (or finished its target) stands its ground on its own: it defends the spot,
   * seeing off enemies that come near and coming back afterwards, rather than freezing in place. Infantry step into
   * cover (a wood or the lee of a house) close to the spot when there is some. Guns keep a strict hold.
   */
  private standGround(s: Squad, x: number, z: number) {
    const cls = KINDS[s.kind].cls;
    if (cls === "arty") {
      s.order = { t: "hold", x, z };
      return;
    }
    // into cover only while it's quiet: in the middle of a fight, stay on the enemy rather than walk off to a wood
    if (cls === "inf" && !this.nearestFoe(s.side, x, z, 4500)) {
      const [cx, cz] = coverNear(x, z);
      if (len(cx - x, cz - z) <= 700) [x, z] = [cx, cz]; // a short step, never far from where they were sent
    }
    s.goalX = x;
    s.goalZ = z;
    s.order = { t: "defend", x, z, r: cls === "inf" ? 2200 : 2600 };
  }

  private nearestFoe(side: Side, x: number, z: number, r: number): Ent | null {
    let best: Ent | null = null;
    let bd = r * r;
    for (const e of this.ents) {
      if (!e.alive || e.side === side || e.cls === "struct") continue;
      const d = (e.x - x) ** 2 + (e.z - z) ** 2;
      if (d < bd && this.spotted(side, e)) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  /** one soldier, vehicle or bunker: choose a target and shoot */
  private aim(e: Ent) {
    const w = this.weaponOf(e);
    if (e.cd > 0) e.cd--;
    if (e.reload > 0 && --e.reload === 0) e.mag = w?.mag ?? 0;
    e.sup = Math.max(0, e.sup - 0.01);
    if (!w) return;
    if (e.cls === "struct") {
      if ((this.tick + e.n) % 5 === 0) e.target = this.pickTarget(e, w, null);
      this.fire(e, w);
      return;
    }
    const o = this.squads.get(e.squad)!.order;
    if (o.t === "retreat") return;
    if ((this.tick + e.n) % 5 === 0) {
      if (w.indirect) e.target = o.t === "fireAt" ? -1 : this.pickShellTarget(e, w);
      else {
        const ordered = o.t === "attack" ? this.ent(o.target) : undefined;
        e.target = this.pickTarget(e, w, ordered && ordered.alive ? ordered : null);
      }
    }
    this.fire(e, w);
  }

  /** one soldier or vehicle: where to stand, and getting there */
  private act(e: Ent) {
    const w = this.weaponOf(e);
    const s = this.squads.get(e.squad)!;
    const d = KINDS[e.kind as UnitKind];
    const o = s.order;
    // where to stand
    let gx: number;
    let gz: number;
    // a gun crew sets up to fire when it has something to shoot, unless it has been told to go somewhere
    const going = o.t === "move" || o.t === "retreat" || o.t === "regroup" || o.t === "return";
    let stop = s.engaged || (w?.indirect && !going && (o.t === "fireAt" || e.target > 0));
    if (o.t === "attack") {
      const t = this.ent(o.target);
      if (t && t.alive) {
        const tx = this.snapX[t.id - 1];
        const tz = this.snapZ[t.id - 1];
        const dist = len(tx - e.x, tz - e.z) - t.radius;
        const reach = (w?.range ?? 0) * 0.85;
        if (dist < reach && !blocked(e.x, e.z, tx, tz)) stop = true;
      }
    }
    const hasTarget = e.target > 0 && this.ents[e.target - 1].alive;
    // formation place, as an offset in the world: forward (fx, fz) × rank, plus sideways × file. Side 1's sideways is
    // mirrored, so its squads stand as the exact mirror image of side 0's (the map is a left-right mirror)
    const lat = e.side === 0 ? e.ox : -e.ox;
    const offX = s.fx * e.oz - s.fz * lat;
    const offZ = s.fz * e.oz + s.fx * lat;
    if (stop && s.engaged && !hasTarget && !w?.indirect && o.t !== "hold" && o.t !== "fireAt") {
      // the squad is fighting but this one can't reach anyone: move up toward the fight, keeping its place
      gx = s.hotX + offX;
      gz = s.hotZ + offZ;
    } else if (stop) {
      gx = e.x;
      gz = e.z;
    } else {
      // formation place: rotate the slot by the squad's facing
      gx = s.goalX + offX;
      gz = s.goalZ + offZ;
      if (o.t === "attack") {
        // close in on the target, each from its own place in the line
        gx = s.goalX + (e.x - s.goalX) * 0.15 - s.fz * lat;
        gz = s.goalZ + (e.z - s.goalZ) * 0.15 + s.fx * lat;
      }
    }
    this.move(e, d, gx, gz, o.t === "retreat");
  }

  private pickTarget(e: Ent, w: WeaponDef, ordered: Ent | null): number {
    const prefers = e.cls === "struct" ? "inf" : KINDS[e.kind as UnitKind].prefers;
    const reach = w.range;
    if (ordered && this.canHit(e, ordered, reach)) return ordered.id;
    let best = -1;
    let bs = Infinity;
    const foes = this.coarse[e.side === 0 ? 1 : 0];
    const r = Math.ceil((reach + 1000) / 2000);
    const cx = Math.floor((e.x + 20000) / 2000);
    const cz = Math.floor((e.z + 20000) / 2000);
    for (let ix = cx - r; ix <= cx + r; ix++)
      for (let iz = cz - r; iz <= cz + r; iz++) {
        const cellList = foes.get((ix << 8) | iz);
        if (!cellList) continue;
        for (const t of cellList) {
      if (!t.alive) continue;
      const d = len(t.x - e.x, t.z - e.z) - t.radius;
      if (d > reach) continue;
      const kind = t.cls === "inf" ? "inf" : t.cls === "struct" ? "struct" : "veh";
      // rifles can't hurt armour: they shoot at it only if there's nothing better
      let score = d * (kind === prefers ? 1 : kind === "struct" ? 2.2 : 1.6);
      if (w.armour < 2 && kind !== "inf") score *= 4;
      if (t.id === e.target) score *= 0.8; // stay on the one you're shooting at
      if (score < bs && this.canHit(e, t, reach)) {
        bs = score;
        best = t.id;
      }
        }
      }
    return best;
  }

  private canHit(e: Ent, t: Ent, reach: number): boolean {
    const d = len(t.x - e.x, t.z - e.z) - t.radius;
    if (d > reach) return false;
    if (t.cls === "inf" && inForest(t.x, t.z) && d > 2500) return false;
    return !blocked(e.x, e.z, t.x, t.z);
  }

  /** the gun crews pick the densest group of enemies someone on their side can see */
  private pickShellTarget(e: Ent, w: WeaponDef): number {
    if ((this.tick + e.n) % 20 !== 0) return e.target > 0 && this.ents[e.target - 1].alive ? e.target : -1;
    let best = -1;
    let bs = 0;
    for (const t of this.ents) {
      if (!t.alive || t.side === e.side) continue;
      const d = len(t.x - e.x, t.z - e.z);
      if (d > w.range || d < w.minRange) continue;
      if (t.cls === "struct") {
        if (bs < 1.5) {
          bs = 1.5;
          best = t.id;
        }
        continue;
      }
      let n = 0;
      const cx = Math.floor((t.x + 20000) / 2000);
      const cz = Math.floor((t.z + 20000) / 2000);
      for (let ix = cx - 1; ix <= cx + 1; ix++)
        for (let iz = cz - 1; iz <= cz + 1; iz++)
          for (const u of this.coarse[t.side].get((ix << 8) | iz) ?? [])
            if (u.alive && u.cls !== "struct" && (u.x - t.x) ** 2 + (u.z - t.z) ** 2 < w.aoe * w.aoe * 2) n += u.cls === "inf" ? 1 : 2;
      if (n > bs && this.spotted(e.side, t)) {
        bs = n;
        best = t.id;
      }
    }
    return best;
  }

  private move(e: Ent, d: KindDef, gx: number, gz: number, hurry: boolean) {
    let dx = gx - e.x;
    let dz = gz - e.z;
    const dist = len(dx, dz);
    const pinned = e.cls === "inf" && e.sup > 0.6;
    const near = this.obstacles(e);
    let max = d.speed * (pinned ? 0.4 : 1) * (hurry && e.cls === "inf" ? 1.15 : 1) * (inForest(e.x, e.z) ? (e.cls === "inf" ? 0.8 : 0.55) : 1);
    if (dist < 40) {
      e.speed = Math.max(0, e.speed - d.accel);
      if (e.cls === "inf") e.speed = 0;
      else {
        // a vehicle rolls to a halt; it doesn't stop dead
        e.x += Math.sin(e.yaw) * e.speed;
        e.z += Math.cos(e.yaw) * e.speed;
      }
      e.still++;
      e.moving = e.speed > 1;
    } else {
      dx /= dist;
      dz /= dist;
      // steer round houses and buildings
      for (const h of near) {
        const hx = h.x - e.x;
        const hz = h.z - e.z;
        const hd = len(hx, hz);
        const clear = h.r + e.radius + 150;
        if (hd < clear + 600 && hx * dx + hz * dz > 0) {
          // go round it on the side the goal is on: the tangent that agrees with where we want to go
          let tx = -hz / hd;
          let tz = hx / hd;
          const agree = tx * dx + tz * dz;
          // dead ahead: pass on the +z side whichever way you face, so both armies do the mirror image of each other
          if (agree < 0 || (Math.abs(agree) < 1e-6 && tz < 0)) {
            tx = -tx;
            tz = -tz;
          }
          const k = clamp((clear + 600 - hd) / 600, 0, 1);
          // and stop pushing into it
          const into = (dx * hx + dz * hz) / hd;
          dx += tx * k * 1.2 - (hx / hd) * into * k;
          dz += tz * k * 1.2 - (hz / hd) * into * k;
          const l = len(dx, dz);
          dx /= l;
          dz /= l;
        }
      }
      if (e.cls === "inf") {
        e.speed = Math.min(max, dist);
        e.yaw = Math.atan2(dx, dz);
      } else {
        // a vehicle turns at its own rate, slows down for sharp turns and accelerates gradually
        const want = Math.atan2(dx, dz);
        const diff = wrap(want - e.yaw);
        e.yaw = wrap(e.yaw + clamp(diff, -d.turn, d.turn));
        if (Math.abs(diff) > 0.9) max *= 0.25;
        else if (Math.abs(diff) > 0.4) max *= 0.6;
        if (dist < 600) max = Math.min(max, dist * 0.12 + 5);
        e.speed = e.speed < max ? Math.min(max, e.speed + d.accel) : Math.max(max, e.speed - d.accel * 2);
        dx = Math.sin(e.yaw);
        dz = Math.cos(e.yaw);
      }
      e.x += dx * e.speed;
      e.z += dz * e.speed;
      e.moving = e.speed > 1;
      e.still = e.moving ? 0 : e.still + 1;
    }
  }

  /**
   * Keep apart from everyone nearby. Worked out for everyone from where they all stand after driving, then applied
   * together, so nobody is shoved by someone who simply moved earlier in the list. Someone standing still only every
   * other tick. Your own side is looked at first and the enemy after (the same for both armies), and in a crowd only
   * the nearest few count.
   */
  private separate(e: Ent) {
    const i0 = e.id - 1;
    this.pushX[i0] = 0;
    this.pushZ[i0] = 0;
    if (!e.moving && (this.tick + e.n) % 2 === 0) return;
    const k0 = this.cell(e.x, e.z);
    const dir = e.side === 0 ? 1 : -1;
    let checked = 0;
    let ax = 0;
    let az = 0;
    for (const side of e.side === 0 ? [0, 1] : [1, 0])
      for (let i = -1; i <= 1; i++)
        for (let oz = -1; oz <= 1; oz++) {
          const list = this.grid[side].get(k0 + ((i * dir) << 8) + oz);
          if (!list) continue;
          for (const id of list) {
            if (id === e.id) continue;
            if (++checked > 32) break;
            const o = this.ents[id - 1];
            if (!o.alive) continue;
            const px = e.x - o.x;
            const pz = e.z - o.z;
            const pd = len(px, pz);
            const need = e.radius + o.radius + (e.cls === "inf" && o.cls === "inf" ? 60 : 40);
            if (pd < need && pd > 0.01) {
              // the lighter one gives way
              const share = e.cls === "inf" && o.cls !== "inf" ? 0.9 : e.cls !== "inf" && o.cls === "inf" ? 0.1 : 0.5;
              ax += (px / pd) * (need - pd) * share;
              az += (pz / pd) * (need - pd) * share;
            }
          }
        }
    this.pushX[i0] = ax;
    this.pushZ[i0] = az;
  }

  private settle(e: Ent) {
    e.x += this.pushX[e.id - 1] ?? 0;
    e.z += this.pushZ[e.id - 1] ?? 0;
    for (const h of this.obstacles(e)) {
      const px = e.x - h.x;
      const pz = e.z - h.z;
      const pd = len(px, pz) || 1;
      const need = h.r + e.radius;
      if (pd < need) {
        e.x = h.x + (px / pd) * need;
        e.z = h.z + (pz / pd) * need;
      }
    }
    e.x = clamp(e.x, -FIELD_X + e.radius, FIELD_X - e.radius);
    e.z = clamp(e.z, -FIELD_Z + e.radius, FIELD_Z - e.radius);
  }
  private pushX: number[] = [];
  private snapX: number[] = [];
  private snapZ: number[] = [];
  private pushZ: number[] = [];

  private blocks: Circle[] = [];
  private near: Circle[] = [];
  /** houses and buildings close to `e` (a reused list: read it before the next call) */
  private obstacles(e: Ent): Circle[] {
    const out = this.near;
    out.length = 0;
    for (const h of this.blocks) if (Math.abs(h.x - e.x) < h.r + 1600 && Math.abs(h.z - e.z) < h.r + 1600) out.push(h);
    return out;
  }

  private fire(e: Ent, w: WeaponDef) {
    if (e.cd > 0 || e.reload > 0 || e.mag <= 0) return;
    if (w.ammo >= 0 && e.ammo <= 0) return;
    let tx: number;
    let tz: number;
    let t: Ent | undefined;
    if (w.indirect) {
      const s = this.squads.get(e.squad);
      if (e.still < 15) return; // the gun has to be set up
      if (s?.order.t === "fireAt") {
        tx = s.order.x;
        tz = s.order.z;
      } else {
        t = this.ent(e.target);
        if (!t || !t.alive) return;
        tx = t.x;
        tz = t.z;
      }
      const dist = len(tx - e.x, tz - e.z);
      if (dist > w.range || dist < w.minRange) return;
      // a blind shot (nobody watching the spot) scatters more
      const watched = t ? this.spotted(e.side, t) : false;
      const spread = (w.scatter + dist * 0.04) * (watched ? 1 : 1.5) * Math.sqrt(this.rng[e.side]());
      const a = this.rng[e.side]() * Math.PI * 2;
      const lx = tx + sideX(e.side, Math.sin(a) * spread);
      const lz = tz + Math.cos(a) * spread;
      this.shells.push({ side: e.side, from: e.id, x: lx, z: lz, land: this.tick + w.flight, w });
      this.events.push({ e: "shell", from: e.id, x: lx, z: lz, land: this.tick + w.flight });
      e.tyaw = Math.atan2(tx - e.x, tz - e.z);
      this.spend(e, w);
      return;
    }
    t = this.ent(e.target);
    if (!t || !t.alive || !this.canHit(e, t, w.range)) return;
    // face it: infantry turn at once, a turret traverses at its own rate
    const want = Math.atan2(t.x - e.x, t.z - e.z);
    const tr = e.cls === "struct" ? 0.3 : KINDS[e.kind as UnitKind].turret;
    if (tr > 0) {
      const diff = wrap(want - e.tyaw);
      e.tyaw = wrap(e.tyaw + clamp(diff, -tr, tr));
      if (Math.abs(diff) > 0.12) return;
    } else {
      e.tyaw = want;
      if (!e.moving) e.yaw = want;
    }
    const dist = len(t.x - e.x, t.z - e.z) - t.radius;
    const cover = t.cls === "inf" ? (inForest(t.x, t.z) ? (t.moving ? 0.75 : 0.5) : !t.moving && nearHouse(t.x, t.z) ? 0.55 : 1) : 1;
    const size = t.cls === "struct" ? 1.8 : t.cls === "inf" ? 1 : 1.25;
    let p = w.acc * (1 - 0.5 * (dist / w.range) ** 2) * cover * size * (t.moving ? 0.85 : 1) * (e.moving ? 0.6 : 1) * (1 - 0.45 * Math.min(1, e.sup));
    p = Math.min(0.95, p);
    const rnd = this.rng[e.side];
    const hit = rnd() < p;
    let ix = t.x;
    let iz = t.z;
    if (!hit) {
      const a = rnd() * Math.PI * 2;
      const m = t.radius + 150 + rnd() * 250;
      ix += sideX(e.side, Math.sin(a) * m);
      iz += Math.cos(a) * m;
    }
    this.events.push({ e: "shot", from: e.id, to: t.id, w: w.name, hit, x: e.x, z: e.z, x2: ix, z2: iz });
    if (t.cls === "inf") this.sups.push(t, w.name === "mg" || w.name === "autocannon" ? 0.1 : 0.06);
    if (hit) this.hits.push({ by: e, t, w });
    if (w.aoe > 0) this.blasts.push({ side: e.side, by: e, x: ix, z: iz, w, skip: hit ? t.id : -1 });
    this.spend(e, w);
  }

  private spend(e: Ent, w: WeaponDef) {
    e.fired = this.tick;
    e.mag--;
    if (w.ammo >= 0) e.ammo--;
    if (e.mag <= 0) e.reload = w.reload;
    else e.cd = w.interval;
  }

  private damage(by: Ent | null, t: Ent, w: WeaponDef, k: number) {
    let dmg: number;
    if (t.cls === "inf") dmg = w.soft;
    else if (t.cls === "struct") dmg = w.struct;
    else {
      // tanks are tough at the front and soft at the back
      const f = KINDS[t.kind as UnitKind].facing;
      let mul = f[1];
      if (by) {
        const a = Math.abs(wrap(Math.atan2(by.x - t.x, by.z - t.z) - t.yaw));
        mul = a < Math.PI / 4 ? f[0] : a > (Math.PI * 3) / 4 ? f[2] : f[1];
      }
      dmg = w.armour * mul;
    }
    dmg *= k;
    if (dmg <= 0) return;
    const before = t.hp;
    t.hp -= dmg;
    t.hit = this.tick;
    const side = t.side === 0 ? 1 : 0;
    const done = Math.min(before, dmg);
    if (t.cls === "struct") this.cmd[side].structDmg += done;
    if (t.hp <= 0 && t.alive) this.kill(t);
  }

  private splash(side: Side, by: Ent | null, x: number, z: number, w: WeaponDef, skip: number) {
    const big = w.aoe >= 300;
    if (big) this.events.push({ e: "boom", x, z, r: w.aoe, big: w.aoe >= 600 });
    for (const u of this.ents) {
      if (!u.alive || u.id === skip || u.side === side) continue;
      const d = len(u.x - x, u.z - z) - (u.cls === "struct" ? u.radius : 0);
      if (u.cls === "inf" && d < w.aoe * 1.6) u.sup = Math.min(1, u.sup + 0.35 * (1 - Math.max(0, d) / (w.aoe * 1.6)));
      if (d >= w.aoe) continue;
      const f = 1 - Math.max(0, d) / w.aoe;
      const cover = u.cls === "inf" && (inForest(u.x, u.z) || nearHouse(u.x, u.z)) ? 0.5 : 1;
      this.damage(by, u, w, f * (u.cls === "inf" ? 0.8 * cover : u.cls === "struct" ? (d <= 0 ? 1 : 0.5) : 0.3));
    }
  }

  private landShells() {
    const still: Shell[] = [];
    for (const s of this.shells) {
      if (s.land > this.tick) {
        still.push(s);
        continue;
      }
      this.splash(s.side, this.ent(s.from) ?? null, s.x, s.z, s.w, -1);
    }
    this.shells = still;
  }

  private kill(t: Ent) {
    t.alive = false;
    t.hp = 0;
    const by = t.side === 0 ? 1 : 0;
    this.cmd[by].destroyed += t.cls === "struct" ? 0 : KINDS[t.kind as UnitKind].cost / KINDS[t.kind as UnitKind].size;
    this.events.push({ e: "die", id: t.id, kind: t.kind, side: t.side, x: t.x, z: t.z });
    if (t.cls !== "struct") this.events.push({ e: "boom", x: t.x, z: t.z, r: t.cls === "inf" ? 0 : 500, big: t.cls !== "inf" });
  }

  /** at home: repairs, ammunition, and bringing infantry squads back up to strength */
  private base() {
    for (const side of [0, 1] as Side[]) {
      const hq = this.structure(side, "hq");
      if (!hq) continue;
      const depot = this.structure(side, "depot");
      const barracks = this.structure(side, "barracks");
      const c = this.cmd[side];
      for (const e of this.ents) {
        if (!e.alive || e.side !== side || e.cls === "struct") continue;
        if ((e.x - hq.x) ** 2 + (e.z - hq.z) ** 2 > BASE_R * BASE_R) continue;
        const calm = this.tick - e.hit > 30;
        if (e.cls === "inf" && calm) e.hp = Math.min(e.maxHp, e.hp + 1);
        if (e.cls !== "inf" && depot && calm) e.hp = Math.min(e.maxHp, e.hp + 4);
        if (e.maxAmmo > 0 && e.ammo < e.maxAmmo && (this.tick + e.n) % 5 === 0) e.ammo++;
      }
      if (!barracks || this.tick % 20 !== 0) continue;
      for (const s of this.squads.values()) {
        if (s.side !== side || KINDS[s.kind].cls !== "inf") continue;
        const alive = s.members.filter((id) => this.ents[id - 1].alive);
        if (alive.length >= s.size || alive.length === 0) continue;
        const [cx, cz] = this.centroid(s);
        if ((cx - hq.x) ** 2 + (cz - hq.z) ** 2 > BASE_R * BASE_R) continue;
        const each = Math.ceil(KINDS[s.kind].cost / s.size);
        if (c.funds < each) continue;
        const u = this.usage(side);
        if (u.supply + KINDS[s.kind].supply / s.size > LIMITS.supply || u.infantry + 1 > LIMITS.infantry) continue;
        c.funds -= each;
        const d = KINDS[s.kind];
        const [sx, sz] = SPAWN.barracks;
        const e = this.addEnt(side, s.kind, d.cls, s.id, sideX(side, sx), sz, side === 0 ? Math.PI / 2 : -Math.PI / 2, d.hp, d.radius, d.weapon);
        const free = s.members.findIndex((id) => !this.ents[id - 1].alive);
        this.slot(e, free, s.size);
        s.members[free] = e.id;
      }
    }
  }

  private cleanup() {
    for (const [id, s] of this.squads) if (s.members.every((m) => !this.ents[m - 1].alive)) this.squads.delete(id);
  }

  private decide() {
    const hq0 = this.structure(0, "hq");
    const hq1 = this.structure(1, "hq");
    let r: WarResult | null = null;
    const score: [number, number] = [this.score(0), this.score(1)];
    if (this.cmd[0].surrendered || this.cmd[1].surrendered) {
      r = { winner: this.cmd[0].surrendered && this.cmd[1].surrendered ? -1 : this.cmd[0].surrendered ? 1 : 0, reason: "surrender", score };
    } else if (!hq0 || !hq1) r = { winner: !hq0 && !hq1 ? -1 : hq0 ? 0 : 1, reason: "hq", score };
    else if (this.tick >= this.ticks) r = { winner: score[0] === score[1] ? -1 : score[0] > score[1] ? 0 : 1, reason: "time", score };
    if (r) {
      this.result = r;
      this.phase = "over";
    }
  }

  /**
   * Scenario set-up for tests and training drills only: put a squad straight onto the field, holding where it stands.
   * It is not a command (nothing a player sends can reach it) and it does not touch funds; a live match never calls it.
   */
  place(side: Side, kind: UnitKind, x: number, z: number, yaw = side === 0 ? Math.PI / 2 : -Math.PI / 2): Squad {
    const d = KINDS[kind];
    const s: Squad = { id: this.nextSquad++, side, kind, members: [], size: d.size, order: { t: "hold", x, z }, goalX: x, goalZ: z, engaged: true, quiet: 0, fx: Math.sin(yaw), fz: Math.cos(yaw), n: this.squadCount[side]++, hotX: x, hotZ: z };
    for (let i = 0; i < d.size; i++) {
      const e = this.addEnt(side, kind, d.cls, s.id, x, z, yaw, d.hp, d.radius, d.weapon);
      this.slot(e, i, d.size);
      const lat = side === 0 ? e.ox : -e.ox;
      e.x = x + s.fx * e.oz - s.fz * lat;
      e.z = z + s.fz * e.oz + s.fx * lat;
      s.members.push(e.id);
    }
    this.squads.set(s.id, s);
    return s;
  }

  /** a compact fingerprint of the whole state (determinism tests, and later the server's replay check) */
  hash(): number {
    let h = 2166136261;
    const mix = (v: number) => {
      h ^= Math.round(v * 10) | 0;
      h = Math.imul(h, 16777619);
    };
    for (const e of this.ents) {
      mix(e.x);
      mix(e.z);
      mix(e.hp);
      mix(e.alive ? 1 : 0);
    }
    for (const c of this.cmd) mix(c.funds);
    mix(this.tick);
    return h >>> 0;
  }
}
