import { Building, type GameConfig } from "./rules";

export interface BuildingMeta {
  name: string;
  blurb: string;
  color: number; // main wall color for the isometric scene
  roof: number;
  icon: string;
}

export const BUILDING_META: BuildingMeta[] = [
  { name: "Town Hall", blurb: "The heart of your colony. Its level caps every other building.", color: 0xd9c7a1, roof: 0x3d6fb6, icon: "🏛️" },
  { name: "Gold Mine", blurb: "Digs gold from the hills.", color: 0x8a7a5c, roof: 0xe8b923, icon: "⛏️" },
  { name: "Farm", blurb: "Grows food to feed your soldiers.", color: 0xb08a55, roof: 0x7fb045, icon: "🌾" },
  { name: "Iron Mine", blurb: "Extracts iron for weapons and walls.", color: 0x6e737a, roof: 0x9aa3ad, icon: "⚒️" },
  { name: "Storage", blurb: "Warehouses that raise how much of each resource you can hold.", color: 0xa8774a, roof: 0x7a4f2c, icon: "📦" },
  { name: "Barracks", blurb: "Trains soldiers. Higher levels unlock stronger units and more army space.", color: 0xc9b39a, roof: 0xb23a3a, icon: "⚔️" },
  { name: "Tower", blurb: "Archer tower that defends against raids (battles arrive in Phase 3).", color: 0x9c9587, roof: 0x5b4a8a, icon: "🗼" },
  { name: "Wall", blurb: "Palisade around your colony that slows attackers (battles arrive in Phase 3).", color: 0x8f6a43, roof: 0x8f6a43, icon: "🧱" },
];

export const UNIT_META = [
  { name: "Spearman", icon: "🛡️", blurb: "Cheap front line. Strong against Cavalry." },
  { name: "Archer", icon: "🏹", blurb: "Ranged and fragile. Strong against Spearmen." },
  { name: "Cavalry", icon: "🐎", blurb: "Fast and tough. Strong against Archers." },
  { name: "Catapult", icon: "🪨", blurb: "Siege engine. Smashes buildings and walls." },
];

export const RESOURCE_META = [
  { name: "Gold", icon: "🪙", color: "#f2c230" },
  { name: "Food", icon: "🌾", color: "#8bc34a" },
  { name: "Iron", icon: "⛓️", color: "#b0bec5" },
];

/** What a building does at a given level, in words. */
export function effectText(cfg: GameConfig, b: Building, level: number): string {
  const out = cfg.buildings[b].baseOutput;
  switch (b) {
    case Building.TownHall:
      return `+${(out * level * level).toLocaleString()} storage · buildings up to Lv ${level}`;
    case Building.GoldMine:
      return `${(out * level).toLocaleString()} gold / hour`;
    case Building.Farm:
      return `${(out * level).toLocaleString()} food / hour`;
    case Building.IronMine:
      return `${(out * level).toLocaleString()} iron / hour`;
    case Building.Storage:
      return `+${(out * level * level).toLocaleString()} storage for each resource`;
    case Building.Barracks:
      return `${out * level} army space`;
    case Building.Tower:
    case Building.Wall:
      return `${out * level} defense`;
  }
}

export function fmtNum(x: number): string {
  if (x >= 1_000_000) return (x / 1_000_000).toFixed(x >= 10_000_000 ? 0 : 1) + "M";
  if (x >= 10_000) return (x / 1000).toFixed(x >= 100_000 ? 0 : 1) + "k";
  return Math.floor(x).toLocaleString();
}

export function fmtTime(sec: number): string {
  sec = Math.max(0, Math.ceil(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return s ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}
