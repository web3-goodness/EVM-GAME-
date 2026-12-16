import type { Building, ColonySnapshot, GameConfig, Unit } from "./rules";

export type ClientMode = "demo" | "chain";

export interface ColonySummary {
  id: string;
  name: string;
  owner: string;
  trophies: number;
  shieldUntil: number;
  townHall: number;
  inBattle: boolean;
  isBot?: boolean;
}

export interface TargetInfo extends ColonySummary {
  /** Resources an attacker could take at 100% destruction. */
  lootable: number[];
}

/** What an attacker can see before a raid. Everything is public on-chain anyway. */
export interface ScoutReport {
  levels: number[];
  garrison: number[];
}

export interface BattleRecord {
  id: string;
  attackerId: string;
  defenderId: string;
  attackerName: string;
  defenderName: string;
  sent: number[];
  garrison: number[];
  defenderLevels: number[];
  seed: bigint;
  repeat: boolean;
  attackerLosses: number[];
  defenderLosses: number[];
  loot: number[];
  destructionBps: number;
  stars: number;
  attackerTrophyDelta: number;
  defenderTrophyDelta: number;
  time: number;
}

/** One interface for the in-browser demo engine and the real contracts. */
export interface GameClient {
  readonly mode: ClientMode;
  readonly address: string;
  readonly networkLabel: string;
  /** Custodial play shows the player's name instead of a wallet address. */
  readonly identity?: string;
  loadConfig(): Promise<GameConfig>;
  findMyColony(): Promise<string | null>;
  loadColony(id: string): Promise<ColonySnapshot>;
  foundColony(name: string): Promise<string>;
  startUpgrade(id: string, building: Building): Promise<void>;
  train(id: string, unit: Unit, count: number): Promise<void>;
  // Phase 3: raids
  listTargets(myId: string): Promise<TargetInfo[]>;
  scout(targetId: string): Promise<ScoutReport>;
  attack(myId: string, targetId: string, sent: number[]): Promise<BattleRecord>;
  leaderboard(): Promise<ColonySummary[]>;
  battleLog(myId: string): Promise<BattleRecord[]>;
  // Phase 4: economy (Vyper Gems / Cosmetics / Shop)
  wallet(colonyId: string | null): Promise<WalletState>;
  shopCatalog(): Promise<ShopCatalog>;
  /** Starts a gem purchase. Returns a URL to redirect to (real checkout) or null if gems were credited directly. */
  buyGems(packId: string): Promise<string | null>;
  buyItem(itemId: number): Promise<void>;
  speedUpUpgrade(colonyId: string): Promise<void>;
  speedUpTraining(colonyId: string): Promise<void>;
  equip(colonyId: string, itemId: number): Promise<void>;
  unequip(colonyId: string, slot: number): Promise<void>;
}

export interface ShopItem {
  id: number;
  price: number;
  slot: number;
  maxSupply: number; // 0 = unlimited
  sold: number;
  active: boolean;
}

export interface ShopCatalog {
  items: ShopItem[];
  gemsPerMinute: number;
}

export interface WalletState {
  gems: number;
  /** Cosmetic ids this wallet holds. */
  owned: number[];
  /** Equipped item id per slot [banner, roofs, walls, troops]; 0 = default. */
  appearance: number[];
}

/** A contract revert, by custom error name, the same in both modes. */
export class GameError extends Error {
  constructor(
    public readonly errorName: string,
    public readonly args: readonly unknown[] = [],
  ) {
    super(errorName);
  }
}
