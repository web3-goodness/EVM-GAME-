// In-browser engine that follows the same rules as the Solidity contracts.
// Lets the game be played and designed before a chain is running. State persists in localStorage.
// Includes AI colonies to raid, so battles can be played solo.

import {
  FOOD_PER_HOUSING,
  MATCH_RANGE,
  NEWBIE_PROTECTION,
  REPEAT_WINDOW,
  SHIELD_PER_STAR,
  battleInput,
  lootable,
  simulate,
  trophyDelta,
} from "./battle";
import {
  GameError,
  type BattleRecord,
  type ColonySummary,
  type GameClient,
  type ScoutReport,
  type ShopCatalog,
  type ShopItem,
  type TargetInfo,
  type WalletState,
} from "./client";
import { COSMETICS, GEM_PACKS, SLOTS, speedUpCost } from "./cosmetics";
import {
  Building,
  DEFAULT_CONFIG,
  STARTING_RESOURCES,
  Unit,
  accrue,
  armyCapacity,
  economy,
  upgradeCost,
  upgradeTime,
  type ColonySnapshot,
  type GameConfig,
  type Ledger,
  type Res3,
} from "./rules";

interface DemoColony {
  name: string;
  levels: number[];
  upgrading: boolean;
  upgradeTarget: Building;
  upgradeEndsAt: number;
  ledger: Ledger;
  army: number[];
  queue: { unit: Unit; remaining: number; timePerUnit: number; startedAt: number } | null;
  foundedAt?: number;
  trophies?: number;
  shieldUntil?: number;
  hasAttacked?: boolean;
  isBot?: boolean;
  botArmy?: number[]; // bots retrain to this once their shield ends
}

type StoredBattle = Omit<BattleRecord, "seed"> & { seed: string };

interface DemoState {
  colonies: Record<string, DemoColony>;
  nextId: number;
  battles?: StoredBattle[];
  lastAttackAt?: Record<string, number>;
  botsVersion?: number;
  // Phase 4 economy mirror
  gems?: number;
  owned?: number[];
  sold?: Record<string, number>;
  equipped?: Record<string, number[]>;
}

// Same catalog as Deploy.s.sol _seedCatalog: [id, price, maxSupply]
const CATALOG: [number, number, number][] = [
  [1, 80, 0], [2, 80, 0], [3, 200, 0], [11, 150, 0], [12, 150, 0], [13, 300, 500],
  [21, 120, 0], [22, 350, 250], [31, 100, 0], [32, 100, 0], [100, 500, 0],
];
const GEMS_PER_MINUTE = 1;
const STARTER_GEMS = 250; // demo only: lets you try the shop without paying

const STORAGE_KEY = "empire-wars:demo:v1";
const PLAYER = "0xDe00000000000000000000000000000000000001";
const BOT_OWNER = "0xB070000000000000000000000000000000000000";
const BOTS_VERSION = 1;
const now = () => Math.floor(Date.now() / 1000);

// [TownHall, GoldMine, Farm, IronMine, Storage, Barracks, Tower, Wall]
const BOTS: { name: string; levels: number[]; army: number[]; trophies: number; res: number }[] = [
  { name: "Mossy Hollow", levels: [1, 1, 1, 0, 1, 0, 0, 0], army: [0, 0, 0, 0], trophies: 0, res: 1500 },
  { name: "Pebble Ford", levels: [2, 2, 1, 1, 2, 1, 0, 1], army: [4, 0, 0, 0], trophies: 20, res: 3000 },
  { name: "Briar Keep", levels: [2, 1, 2, 1, 2, 2, 1, 2], army: [6, 4, 0, 0], trophies: 60, res: 4000 },
  { name: "Amber Vale", levels: [3, 3, 3, 2, 3, 2, 2, 2], army: [8, 6, 0, 0], trophies: 120, res: 8000 },
  { name: "Ironroot", levels: [4, 3, 3, 4, 4, 4, 3, 4], army: [10, 8, 3, 0], trophies: 200, res: 15000 },
  { name: "Cinder March", levels: [5, 5, 4, 4, 5, 5, 4, 5], army: [12, 10, 5, 1], trophies: 320, res: 25000 },
  { name: "Stormwatch", levels: [7, 6, 6, 6, 7, 7, 6, 7], army: [20, 16, 10, 3], trophies: 500, res: 50000 },
  { name: "The Obsidian Crown", levels: [10, 10, 10, 10, 10, 10, 10, 10], army: [40, 30, 20, 8], trophies: 900, res: 150000 },
];

function randomSeed(): bigint {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return BigInt("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));
}

export class DemoClient implements GameClient {
  readonly mode = "demo" as const;
  readonly address = PLAYER;
  readonly networkLabel = "Demo (in-browser)";
  private cfg: GameConfig = DEFAULT_CONFIG;
  private state: DemoState;

  constructor() {
    const raw = localStorage.getItem(STORAGE_KEY);
    this.state = raw ? (JSON.parse(raw) as DemoState) : { colonies: {}, nextId: 1 };
    this.state.battles ??= [];
    this.state.lastAttackAt ??= {};
    this.state.gems ??= STARTER_GEMS;
    this.state.owned ??= [];
    this.state.sold ??= {};
    this.state.equipped ??= {};
    if (this.state.botsVersion !== BOTS_VERSION) this.addBots();
  }

  static reset() {
    localStorage.removeItem(STORAGE_KEY);
  }

  async loadConfig() {
    return this.cfg;
  }

  async findMyColony() {
    const id = Object.keys(this.state.colonies).find((k) => !this.state.colonies[k].isBot);
    return id ?? null;
  }

  async loadColony(id: string): Promise<ColonySnapshot> {
    const c = this.get(id);
    const t = now();
    // Mirrors the contract views: effective levels, finished units counted.
    const levels = [...c.levels];
    let upgrading = c.upgrading;
    if (upgrading && t >= c.upgradeEndsAt) {
      levels[c.upgradeTarget] += 1;
      upgrading = false;
    }
    const army = [...c.army];
    let queue: ColonySnapshot["queue"] = null;
    if (c.queue) {
      const done = finished(c.queue, t);
      army[c.queue.unit] += done;
      if (c.queue.remaining - done > 0) {
        queue = {
          unit: c.queue.unit,
          remaining: c.queue.remaining - done,
          finishesAt: c.queue.startedAt + c.queue.remaining * c.queue.timePerUnit,
        };
      }
    }
    return {
      id,
      name: c.name,
      owner: c.isBot ? BOT_OWNER : PLAYER,
      levels,
      upgrading,
      upgradeTarget: c.upgradeTarget,
      upgradeEndsAt: c.upgradeEndsAt,
      ledger: c.ledger,
      army,
      queue,
      snapshotTime: t,
      trophies: c.trophies ?? 0,
      shieldUntil: this.shieldOf(c),
    };
  }

  async foundColony(name: string) {
    if (await this.findMyColony()) throw new GameError("AlreadyFounded");
    const len = new TextEncoder().encode(name).length;
    if (len < 3 || len > 24) throw new GameError("InvalidName");
    const t = now();
    const levels = [0, 0, 0, 0, 0, 0, 0, 0];
    levels[Building.TownHall] = 1;
    levels[Building.GoldMine] = 1;
    levels[Building.Farm] = 1;
    levels[Building.Storage] = 1;
    const s = STARTING_RESOURCES;
    const { rate, cap } = economy(this.cfg, levels);
    const id = String(this.state.nextId++);
    this.state.colonies[id] = {
      name,
      levels,
      upgrading: false,
      upgradeTarget: Building.TownHall,
      upgradeEndsAt: 0,
      ledger: { stored: [s, s, s], rate, cap, lastUpdate: t },
      army: [0, 0, 0, 0],
      queue: null,
      foundedAt: t,
      trophies: 0,
    };
    this.save();
    return id;
  }

  async startUpgrade(id: string, b: Building) {
    return this.atomic(() => this.doStartUpgrade(id, b));
  }

  private doStartUpgrade(id: string, b: Building) {
    const c = this.get(id);
    this.sync(c);
    if (c.upgrading) throw new GameError("BuilderBusy", [c.upgradeEndsAt]);
    const to = c.levels[b] + 1;
    if (to > this.cfg.buildings[b].maxLevel) throw new GameError("MaxLevelReached");
    if (b !== Building.TownHall && to > c.levels[Building.TownHall]) throw new GameError("TownHallTooLow", [to]);
    this.spend(c, upgradeCost(this.cfg, b, to));
    c.upgrading = true;
    c.upgradeTarget = b;
    c.upgradeEndsAt = now() + upgradeTime(this.cfg, b, to);
    this.save();
  }

  async train(id: string, unit: Unit, count: number) {
    return this.atomic(() => this.doTrain(id, unit, count));
  }

  private doTrain(id: string, unit: Unit, count: number) {
    const c = this.get(id);
    if (count <= 0) throw new GameError("ZeroCount");
    this.sync(c);
    this.collect(c);
    if (c.queue) throw new GameError("TrainingBusy");
    const spec = this.cfg.units[unit];
    const bl = c.levels[Building.Barracks];
    if (bl < spec.barracksLevel) throw new GameError("BarracksTooLow", [spec.barracksLevel]);
    const used = c.army.reduce((sum, n, i) => sum + n * this.cfg.units[i].housing, 0);
    const needed = count * spec.housing;
    const capacity = armyCapacity(this.cfg, bl);
    if (used + needed > capacity) throw new GameError("ArmyFull", [used, needed, capacity]);
    this.spend(c, spec.cost.map((x) => x * count) as Res3);
    c.queue = { unit, remaining: count, timePerUnit: spec.trainTime, startedAt: now() };
    this.save();
  }

  // ------------------------------------------------------------------ raids (mirror BattleEngine.sol)

  async listTargets(myId: string): Promise<TargetInfo[]> {
    this.refreshBots();
    return Object.keys(this.state.colonies)
      .filter((id) => id !== myId)
      .map((id) => {
        const c = this.state.colonies[id];
        return { ...this.summary(id), lootable: lootable(this.balances(c), c.levels[Building.Storage]) };
      });
  }

  async scout(targetId: string): Promise<ScoutReport> {
    this.refreshBots();
    const c = this.get(targetId);
    this.sync(c);
    this.collect(c);
    return { levels: [...c.levels], garrison: [...c.army] };
  }

  async attack(myId: string, targetId: string, sent: number[]): Promise<BattleRecord> {
    return this.atomic(() => this.doAttack(myId, targetId, sent));
  }

  private doAttack(myId: string, targetId: string, sent: number[]): BattleRecord {
    this.refreshBots();
    const a = this.get(myId);
    const d = this.get(targetId);
    if (!d.isBot && !a.isBot) throw new GameError("CannotAttackSelf");
    const t = now();
    const shield = this.shieldOf(d);
    if (shield > t) throw new GameError("TargetShielded", [shield]);
    const at = a.trophies ?? 0;
    const dt = d.trophies ?? 0;
    if (dt + MATCH_RANGE < at) throw new GameError("OutOfRange", [at, dt]);

    this.sync(a);
    this.sync(d);
    this.collect(a);
    this.collect(d);
    const housing = sent.reduce((s, n, i) => s + n * this.cfg.units[i].housing, 0);
    if (housing === 0) throw new GameError("NoUnitsSent");
    this.spend(a, [0, housing * FOOD_PER_HOUSING, 0]);
    sent.forEach((n, i) => {
      if (a.army[i] < n) throw new GameError("NotEnoughUnits", [i]);
    });
    a.army = a.army.map((n, i) => n - sent[i]);
    a.shieldUntil = 0;
    a.hasAttacked = true;

    const garrison = [...d.army];
    const levels = [...d.levels];
    const pairKey = `${myId}:${targetId}`;
    const last = this.state.lastAttackAt![pairKey] ?? 0;
    const repeat = last !== 0 && t < last + REPEAT_WINDOW;
    const seed = randomSeed();
    const r = simulate(battleInput(this.cfg, sent, garrison, levels, seed));

    // Units
    const attackerLosses = sent.map((n, i) => n - r.attackerSurvivors[i]);
    const defenderLosses = garrison.map((n, i) => Math.min(n - r.garrisonSurvivors[i], d.army[i]));
    a.army = a.army.map((n, i) => n + r.attackerSurvivors[i]);
    d.army = d.army.map((n, i) => n - defenderLosses[i]);

    // Loot
    const avail = lootable(this.balances(d), d.levels[Building.Storage]);
    const aBal = this.balances(a);
    const loot = avail.map((x, i) => {
      let l = Math.floor((x * r.destructionBps) / 10_000);
      if (repeat) l = Math.floor(l / 2);
      const room = Math.max(0, a.ledger.cap[i] - aBal[i]);
      return Math.min(l, room);
    }) as Res3;
    if (loot.some((x) => x > 0)) {
      this.spend(d, loot);
      a.ledger = { ...a.ledger, stored: a.ledger.stored.map((s, i) => s + loot[i]) as Res3 };
    }

    // Trophies & shield
    const [da, dd] = trophyDelta(at, dt, r.stars, repeat);
    a.trophies = Math.max(0, at + da);
    d.trophies = Math.max(0, dt + dd);
    if (r.stars > 0) d.shieldUntil = t + SHIELD_PER_STAR * r.stars;
    this.state.lastAttackAt![pairKey] = t;

    const record: BattleRecord = {
      id: String(this.state.battles!.length + 1),
      attackerId: myId,
      defenderId: targetId,
      attackerName: a.name,
      defenderName: d.name,
      sent,
      garrison,
      defenderLevels: levels,
      seed,
      repeat,
      attackerLosses,
      defenderLosses,
      loot,
      destructionBps: r.destructionBps,
      stars: r.stars,
      attackerTrophyDelta: da,
      defenderTrophyDelta: dd,
      time: t,
    };
    this.state.battles!.push({ ...record, seed: seed.toString() });
    this.save();
    return record;
  }

  async leaderboard(): Promise<ColonySummary[]> {
    return Object.keys(this.state.colonies)
      .map((id) => this.summary(id))
      .sort((x, y) => y.trophies - x.trophies);
  }

  async battleLog(myId: string): Promise<BattleRecord[]> {
    return this.state
      .battles!.filter((b) => b.attackerId === myId || b.defenderId === myId)
      .map((b) => ({ ...b, seed: BigInt(b.seed) }))
      .reverse();
  }

  // ------------------------------------------------------------------ economy (mirror Gems.vy / Shop.vy)

  async wallet(colonyId: string | null): Promise<WalletState> {
    const owned = this.state.owned!;
    const eq = (colonyId && this.state.equipped![colonyId]) || [0, 0, 0, 0];
    return { gems: this.state.gems!, owned: [...owned], appearance: eq.map((id) => (owned.includes(id) ? id : 0)) };
  }

  async shopCatalog(): Promise<ShopCatalog> {
    const items: ShopItem[] = CATALOG.map(([id, price, maxSupply]) => ({
      id,
      price,
      slot: COSMETICS.find((c) => c.id === id)!.slot,
      maxSupply,
      sold: this.state.sold![id] ?? 0,
      active: true,
    }));
    return { items, gemsPerMinute: GEMS_PER_MINUTE };
  }

  /** Demo "checkout": credits the gems at once. Chain mode goes through the payment server. */
  async buyGems(packId: string) {
    const pack = GEM_PACKS.find((p) => p.id === packId);
    if (!pack) throw new GameError("Shop: unknown pack");
    this.state.gems! += pack.gems;
    this.save();
    return null;
  }

  async buyItem(itemId: number) {
    return this.atomic(() => {
      const item = CATALOG.find((c) => c[0] === itemId);
      if (!item) throw new GameError("Shop: not for sale");
      const [, price, max] = item;
      const sold = this.state.sold![itemId] ?? 0;
      if (max !== 0 && sold >= max) throw new GameError("Shop: sold out");
      if (this.state.owned!.includes(itemId)) throw new GameError("Shop: already owned");
      this.spendGems(price);
      this.state.sold![itemId] = sold + 1;
      this.state.owned!.push(itemId);
      this.save();
    });
  }

  async speedUpUpgrade(colonyId: string) {
    return this.atomic(() => {
      const c = this.mine(colonyId);
      const t = now();
      if (!c.upgrading || t >= c.upgradeEndsAt) throw new GameError("Shop: nothing to speed up");
      this.spendGems(speedUpCost(c.upgradeEndsAt - t, GEMS_PER_MINUTE));
      c.upgradeEndsAt = t;
      this.sync(c);
      this.save();
    });
  }

  async speedUpTraining(colonyId: string) {
    return this.atomic(() => {
      const c = this.mine(colonyId);
      this.collect(c);
      const t = now();
      const q = c.queue;
      const endsAt = q ? q.startedAt + q.remaining * q.timePerUnit : 0;
      if (!q || endsAt <= t) throw new GameError("Shop: nothing to speed up");
      this.spendGems(speedUpCost(endsAt - t, GEMS_PER_MINUTE));
      c.army[q.unit] += q.remaining;
      c.queue = null;
      this.save();
    });
  }

  async equip(colonyId: string, itemId: number) {
    this.mine(colonyId);
    const meta = COSMETICS.find((c) => c.id === itemId);
    if (!meta) throw new GameError("Shop: unknown item");
    if (meta.slot >= SLOTS.length) throw new GameError("Shop: not equippable");
    if (!this.state.owned!.includes(itemId)) throw new GameError("Shop: you don't own this");
    const eq = (this.state.equipped![colonyId] ??= [0, 0, 0, 0]);
    eq[meta.slot] = itemId;
    this.save();
  }

  async unequip(colonyId: string, slot: number) {
    this.mine(colonyId);
    if (slot >= SLOTS.length) throw new GameError("Shop: invalid slot");
    const eq = (this.state.equipped![colonyId] ??= [0, 0, 0, 0]);
    eq[slot] = 0;
    this.save();
  }

  private spendGems(amount: number) {
    if (this.state.gems! < amount) throw new GameError("Gems: not enough gems");
    this.state.gems! -= amount;
  }

  private mine(id: string) {
    const c = this.get(id);
    if (c.isBot) throw new GameError("Shop: not your colony");
    return c;
  }

  // ------------------------------------------------------------------ internals (mirror Solidity)

  private summary(id: string): ColonySummary {
    const c = this.state.colonies[id];
    return {
      id,
      name: c.name,
      owner: c.isBot ? BOT_OWNER : PLAYER,
      trophies: c.trophies ?? 0,
      shieldUntil: this.shieldOf(c),
      townHall: c.levels[Building.TownHall],
      inBattle: false,
      isBot: c.isBot,
    };
  }

  private shieldOf(c: DemoColony): number {
    let s = c.shieldUntil ?? 0;
    if (!c.hasAttacked) s = Math.max(s, (c.foundedAt ?? 0) + NEWBIE_PROTECTION);
    return s;
  }

  private balances(c: DemoColony): number[] {
    c.ledger = accrue(c.ledger, now());
    return [...c.ledger.stored];
  }

  private addBots() {
    const t = now();
    for (const [id, c] of Object.entries(this.state.colonies)) if (c.isBot) delete this.state.colonies[id];
    BOTS.forEach((b, i) => {
      const { rate, cap } = economy(this.cfg, b.levels);
      this.state.colonies[String(101 + i)] = {
        name: b.name,
        levels: [...b.levels],
        upgrading: false,
        upgradeTarget: Building.TownHall,
        upgradeEndsAt: 0,
        ledger: { stored: cap.map((c) => Math.min(c, b.res)) as Res3, rate, cap, lastUpdate: t },
        army: [...b.army],
        queue: null,
        foundedAt: 0,
        trophies: b.trophies,
        hasAttacked: true,
        isBot: true,
        botArmy: [...b.army],
      };
    });
    this.state.botsVersion = BOTS_VERSION;
    this.save();
  }

  /** Bots retrain their garrison once their shield is over. */
  private refreshBots() {
    const t = now();
    for (const c of Object.values(this.state.colonies)) {
      if (c.isBot && c.botArmy && t >= (c.shieldUntil ?? 0)) c.army = [...c.botArmy];
    }
  }

  private get(id: string) {
    const c = this.state.colonies[id];
    if (!c) throw new GameError("UnknownColony");
    return c;
  }

  private sync(c: DemoColony) {
    if (!c.upgrading || now() < c.upgradeEndsAt) return;
    c.levels[c.upgradeTarget] += 1;
    c.upgrading = false;
    const { rate, cap } = economy(this.cfg, c.levels);
    c.ledger = { ...accrue(c.ledger, Math.min(c.upgradeEndsAt, now())), rate, cap };
  }

  private collect(c: DemoColony) {
    if (!c.queue) return;
    const done = finished(c.queue, now());
    if (!done) return;
    c.army[c.queue.unit] += done;
    if (done === c.queue.remaining) c.queue = null;
    else {
      c.queue.remaining -= done;
      c.queue.startedAt += done * c.queue.timePerUnit;
    }
  }

  private spend(c: DemoColony, amounts: Res3) {
    c.ledger = accrue(c.ledger, now());
    amounts.forEach((a, i) => {
      if (c.ledger.stored[i] < a) throw new GameError("InsufficientResources", [i, c.ledger.stored[i], a]);
    });
    c.ledger = { ...c.ledger, stored: c.ledger.stored.map((s, i) => s - amounts[i]) as Res3 };
  }

  /** Like a transaction: if anything throws, every change is rolled back. */
  private atomic<T>(fn: () => T): T {
    const backup = JSON.stringify(this.state);
    try {
      return fn();
    } catch (e) {
      this.state = JSON.parse(backup) as DemoState;
      throw e;
    }
  }

  private save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  }
}

function finished(q: { remaining: number; timePerUnit: number; startedAt: number }, t: number) {
  if (q.timePerUnit === 0) return q.remaining;
  return Math.min(q.remaining, Math.floor((t - q.startedAt) / q.timePerUnit));
}
