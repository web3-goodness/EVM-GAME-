// Mirrors contracts/src/GameConfig.sol + ResourceLedger.sol math. Keep in sync with Solidity.

export enum Building {
  TownHall,
  GoldMine,
  Farm,
  IronMine,
  Storage,
  Barracks,
  Tower,
  Wall,
}
export enum Unit {
  Spearman,
  Archer,
  Cavalry,
  Catapult,
}
export const BUILDINGS: Building[] = [0, 1, 2, 3, 4, 5, 6, 7];
export const UNITS: Unit[] = [0, 1, 2, 3];
export const RESOURCE_NAMES = ["Gold", "Food", "Iron"] as const;

export type Res3 = [number, number, number];

export interface BuildingSpec {
  baseCost: Res3;
  baseTime: number;
  maxLevel: number;
  baseOutput: number;
}
export interface UnitSpec {
  cost: Res3;
  trainTime: number;
  barracksLevel: number;
  housing: number;
  attack: number;
  hitpoints: number;
}
export interface GameConfig {
  buildings: BuildingSpec[];
  units: UnitSpec[];
}

export const STARTING_RESOURCES = 500;

const b = (baseCost: Res3, baseTime: number, maxLevel: number, baseOutput: number): BuildingSpec => ({
  baseCost,
  baseTime,
  maxLevel,
  baseOutput,
});
const u = (
  cost: Res3,
  trainTime: number,
  barracksLevel: number,
  housing: number,
  attack: number,
  hitpoints: number,
): UnitSpec => ({ cost, trainTime, barracksLevel, housing, attack, hitpoints });

/** Same values as GameConfig._setDefaults(). Chain mode reads the live values instead. */
export const DEFAULT_CONFIG: GameConfig = {
  buildings: [
    b([500, 500, 150], 60, 10, 1000), // TownHall
    b([100, 150, 50], 30, 10, 200), // GoldMine
    b([150, 100, 50], 30, 10, 200), // Farm
    b([150, 150, 0], 20, 10, 160), // IronMine (faster to build, more iron: iron was the bottleneck)
    b([200, 100, 100], 45, 10, 2500), // Storage
    b([300, 200, 100], 60, 10, 20), // Barracks
    b([400, 100, 220], 90, 10, 50), // Tower
    b([100, 0, 180], 40, 10, 30), // Wall
  ],
  units: [
    u([0, 50, 20], 20, 1, 1, 10, 60), // Spearman
    u([30, 40, 10], 25, 2, 1, 14, 35), // Archer
    u([60, 80, 40], 45, 4, 3, 30, 140), // Cavalry
    u([100, 40, 120], 90, 6, 5, 80, 90), // Catapult
  ],
};

// ------------------------------------------------------------------ formulas

export const upgradeCost = (cfg: GameConfig, bld: Building, toLevel: number): Res3 =>
  cfg.buildings[bld].baseCost.map((c) => c * toLevel * toLevel) as Res3;

export const upgradeTime = (cfg: GameConfig, bld: Building, toLevel: number): number =>
  cfg.buildings[bld].baseTime * toLevel * toLevel;

export const armyCapacity = (cfg: GameConfig, barracksLevel: number): number =>
  cfg.buildings[Building.Barracks].baseOutput * barracksLevel;

export function economy(cfg: GameConfig, levels: number[]): { rate: Res3; cap: Res3 } {
  const out = (x: Building) => cfg.buildings[x].baseOutput;
  const rate: Res3 = [
    out(Building.GoldMine) * levels[Building.GoldMine],
    out(Building.Farm) * levels[Building.Farm],
    out(Building.IronMine) * levels[Building.IronMine],
  ];
  const th = levels[Building.TownHall];
  const st = levels[Building.Storage];
  const c = out(Building.TownHall) * th * th + out(Building.Storage) * st * st;
  return { rate, cap: [c, c, c] };
}

export function produced(stored: number, rate: number, cap: number, dt: number): number {
  if (stored >= cap) return stored;
  const next = stored + Math.floor((rate * dt) / 3600);
  return next > cap ? cap : next;
}

export interface Ledger {
  stored: Res3;
  rate: Res3;
  cap: Res3;
  lastUpdate: number;
}

export function accrue(l: Ledger, toTime: number): Ledger {
  if (toTime <= l.lastUpdate) return l;
  const dt = toTime - l.lastUpdate;
  return {
    ...l,
    stored: l.stored.map((s, i) => produced(s, l.rate[i], l.cap[i], dt)) as Res3,
    lastUpdate: toTime,
  };
}

// ------------------------------------------------------------------ snapshots & live view

/** What the client knows about a colony at `snapshotTime` (same shape in demo and chain mode). */
export interface ColonySnapshot {
  id: string;
  name: string;
  owner: string;
  levels: number[]; // effective at snapshotTime
  upgrading: boolean;
  upgradeTarget: Building;
  upgradeEndsAt: number;
  ledger: Ledger;
  army: number[]; // including units finished by snapshotTime
  queue: { unit: Unit; remaining: number; finishesAt: number } | null;
  snapshotTime: number;
  trophies: number;
  /** When this colony can next be attacked (shield or new-colony protection). */
  shieldUntil: number;
}

/** The colony as it is at `now`, computed locally between refreshes. */
export interface LiveColony {
  levels: number[];
  upgrading: boolean;
  upgradeTarget: Building;
  upgradeEndsAt: number;
  /** Full duration of the running upgrade, for progress bars. */
  upgradeTotal: number;
  resources: Res3;
  rate: Res3;
  cap: Res3;
  army: number[];
  queue: { unit: Unit; remaining: number; finishesAt: number; timePerUnit: number } | null;
  housingUsed: number;
  armyCapacity: number;
}

const sameEcon = (l: Ledger, e: { rate: Res3; cap: Res3 }) =>
  l.rate.every((r, i) => r === e.rate[i]) && l.cap.every((c, i) => c === e.cap[i]);

export function liveColony(s: ColonySnapshot, cfg: GameConfig, now: number): LiveColony {
  const levels = [...s.levels];
  let upgrading = s.upgrading;
  if (upgrading && now >= s.upgradeEndsAt) {
    levels[s.upgradeTarget] += 1;
    upgrading = false;
  }

  // Resources: if an upgrade finished after the ledger last settled, production switches at the finish time.
  let ledger = s.ledger;
  const econ = economy(cfg, levels);
  if (
    !upgrading &&
    s.upgradeEndsAt > ledger.lastUpdate &&
    s.upgradeEndsAt <= now &&
    !sameEcon(ledger, econ)
  ) {
    ledger = { ...accrue(ledger, s.upgradeEndsAt), rate: econ.rate, cap: econ.cap };
  }
  ledger = accrue(ledger, now);

  // Army: units keep finishing one by one.
  const army = [...s.army];
  let queue: LiveColony["queue"] = null;
  if (s.queue && s.queue.remaining > 0) {
    const tpu = cfg.units[s.queue.unit].trainTime;
    const left = tpu === 0 ? 0 : Math.min(s.queue.remaining, Math.ceil(Math.max(0, s.queue.finishesAt - now) / tpu));
    army[s.queue.unit] += s.queue.remaining - left;
    if (left > 0) queue = { unit: s.queue.unit, remaining: left, finishesAt: s.queue.finishesAt, timePerUnit: tpu };
  }
  let housingUsed = 0;
  for (const un of UNITS) {
    housingUsed += (army[un] + (queue && queue.unit === un ? queue.remaining : 0)) * cfg.units[un].housing;
  }

  return {
    levels,
    upgrading,
    upgradeTarget: s.upgradeTarget,
    upgradeEndsAt: s.upgradeEndsAt,
    upgradeTotal: upgrading ? upgradeTime(cfg, s.upgradeTarget, levels[s.upgradeTarget] + 1) : 0,
    resources: ledger.stored,
    rate: ledger.rate,
    cap: ledger.cap,
    army,
    queue,
    housingUsed,
    armyCapacity: armyCapacity(cfg, levels[Building.Barracks]),
  };
}

// ------------------------------------------------------------------ UI helpers that mirror contract checks

export type UpgradeBlock =
  | { kind: "max" }
  | { kind: "townhall"; required: number }
  | { kind: "busy"; building: Building; endsAt: number }
  | { kind: "resources"; missing: Res3 }
  | null;

export function upgradeBlock(cfg: GameConfig, c: LiveColony, bld: Building): UpgradeBlock {
  const to = c.levels[bld] + 1;
  if (to > cfg.buildings[bld].maxLevel) return { kind: "max" };
  if (bld !== Building.TownHall && to > c.levels[Building.TownHall]) return { kind: "townhall", required: to };
  if (c.upgrading) return { kind: "busy", building: c.upgradeTarget, endsAt: c.upgradeEndsAt };
  const cost = upgradeCost(cfg, bld, to);
  const missing = cost.map((x, i) => Math.max(0, x - c.resources[i])) as Res3;
  if (missing.some((m) => m > 0)) return { kind: "resources", missing };
  return null;
}

export function maxTrainable(cfg: GameConfig, c: LiveColony, unit: Unit): number {
  const spec = cfg.units[unit];
  let max = Math.floor((c.armyCapacity - c.housingUsed) / spec.housing);
  spec.cost.forEach((x, i) => {
    if (x > 0) max = Math.min(max, Math.floor(c.resources[i] / x));
  });
  return Math.max(0, max);
}
