/** Gem packs for sale. The server is the source of truth for prices; web/src/game/cosmetics.ts mirrors this for display. */
export interface GemPack {
  id: string;
  gems: number;
  /** Price in US cents. */
  cents: number;
}

export const GEM_PACKS: GemPack[] = [
  { id: "pouch", gems: 100, cents: 99 },
  { id: "sack", gems: 550, cents: 499 },
  { id: "chest", gems: 1200, cents: 999 },
  { id: "vault", gems: 2600, cents: 1999 },
];

export const packById = (id: unknown) => GEM_PACKS.find((p) => p.id === id);
