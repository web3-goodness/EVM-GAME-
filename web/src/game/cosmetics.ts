// Display data for cosmetic items. Prices, supply and ownership live on-chain (Shop.vy / Cosmetics.vy);
// ids here must match the catalog seeded by contracts/script/Deploy.s.sol.

export const SLOTS = ["Banner", "Roofs", "Walls", "Troops"] as const;
export const SLOT_COLLECTIBLE = 255;

export interface CosmeticMeta {
  id: number;
  name: string;
  slot: number; // 0..3, or SLOT_COLLECTIBLE
  color: number; // main tint used by the scene
  accent?: number;
  blurb: string;
}

export const COSMETICS: CosmeticMeta[] = [
  { id: 1, name: "Crimson Banner", slot: 0, color: 0xc62828, blurb: "Flags in deep crimson over your Town Hall and Barracks." },
  { id: 2, name: "Royal Blue Banner", slot: 0, color: 0x1e5bd8, blurb: "Flags in royal blue." },
  { id: 3, name: "Golden Banner", slot: 0, color: 0xffc400, accent: 0xfff59d, blurb: "Shining gold flags." },
  { id: 11, name: "Frost Roofs", slot: 1, color: 0x9fd8ef, blurb: "Ice-blue roofs on your main buildings." },
  { id: 12, name: "Jade Roofs", slot: 1, color: 0x2e9e6a, blurb: "Polished jade roof tiles." },
  { id: 13, name: "Obsidian Roofs", slot: 1, color: 0x26232b, accent: 0x9c27b0, blurb: "Limited: only 500 will ever exist." },
  { id: 21, name: "Stone Bastion", slot: 2, color: 0x7d8288, blurb: "Grey stone walls from level 1." },
  { id: 22, name: "Gilded Walls", slot: 2, color: 0xd4a62a, blurb: "Limited: only 250 will ever exist." },
  { id: 31, name: "Shadow Legion", slot: 3, color: 0x37254d, blurb: "Your raiders march in dark violet." },
  { id: 32, name: "Sunfire Legion", slot: 3, color: 0xff7a1a, blurb: "Your raiders march in blazing orange." },
  { id: 100, name: "Season 1 Pass", slot: SLOT_COLLECTIBLE, color: 0xffd54a, blurb: "Collectible proof you played Season 1." },
];

export const cosmetic = (id: number) => COSMETICS.find((c) => c.id === id);

/** The scene's view of what a colony has equipped, per slot (0 = default). */
export interface Look {
  banner?: CosmeticMeta;
  roof?: CosmeticMeta;
  wall?: CosmeticMeta;
  troops?: CosmeticMeta;
}

export function lookOf(appearance: readonly number[] | undefined): Look {
  const a = appearance ?? [];
  return { banner: cosmetic(a[0]), roof: cosmetic(a[1]), wall: cosmetic(a[2]), troops: cosmetic(a[3]) };
}

export const lookKey = (l: Look) => [l.banner?.id, l.roof?.id, l.wall?.id, l.troops?.id].map((x) => x ?? 0).join(",");

// ------------------------------------------------------------------ gems for real money

export interface GemPack {
  id: string;
  gems: number;
  usd: number;
  tag?: string;
}

/** Same list as server/src/packs.ts: the server is the source of truth for prices. */
export const GEM_PACKS: GemPack[] = [
  { id: "pouch", gems: 100, usd: 0.99 },
  { id: "sack", gems: 550, usd: 4.99, tag: "+10%" },
  { id: "chest", gems: 1200, usd: 9.99, tag: "+20%" },
  { id: "vault", gems: 2600, usd: 19.99, tag: "Best value" },
];

/** Mirrors Shop.vy `_speed_up_cost`. */
export function speedUpCost(secondsLeft: number, gemsPerMinute: number): number {
  if (secondsLeft <= 0) return 0;
  return Math.ceil(secondsLeft / 60) * gemsPerMinute;
}
