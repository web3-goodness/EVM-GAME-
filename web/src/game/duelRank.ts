// Champion Duel ranks: the visible badge (from battle points) and the hidden matchmaking rating (Elo).
// Shared by the server (matchmaking, rating changes) and the browser (badges on screen). No browser or Node APIs.

export type Tier = "bronze" | "silver" | "gold" | "platinum" | "diamond" | "legendary";
export const TIERS: Tier[] = ["bronze", "silver", "gold", "platinum", "diamond", "legendary"];
export const TIER_NAME: Record<Tier, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
  diamond: "Diamond",
  legendary: "Legendary",
};
/** Battle points where each tier starts. */
export const TIER_FROM: Record<Tier, number> = { bronze: 0, silver: 300, gold: 700, platinum: 1200, diamond: 1800, legendary: 2600 };
export const TIER_COLOR: Record<Tier, string> = {
  bronze: "#b8794a",
  silver: "#c3cad3",
  gold: "#e6b84a",
  platinum: "#7fd3c8",
  diamond: "#8fb6ff",
  legendary: "#ff7a59",
};

export interface Badge {
  tier: Tier;
  /** 3, 2 or 1 within the tier (I is the top); 0 for Legendary */
  div: number;
  /** e.g. "Gold II" */
  name: string;
  /** 0..17: one step per division, for comparing how far apart two players are */
  rank: number;
  /** points where this division starts and the next one does (null at the top) */
  from: number;
  next: number | null;
  /** 0..1 through this division */
  progress: number;
}

const ROMAN = ["", "I", "II", "III"];

export function badgeOf(points: number): Badge {
  const p = Math.max(0, Math.floor(points));
  let ti = 0;
  for (let i = 0; i < TIERS.length; i++) if (p >= TIER_FROM[TIERS[i]]) ti = i;
  const tier = TIERS[ti];
  if (tier === "legendary") return { tier, div: 0, name: "Legendary", rank: 15 + Math.min(2, Math.floor((p - TIER_FROM.legendary) / 600)), from: TIER_FROM.legendary, next: null, progress: 1 };
  const lo = TIER_FROM[tier];
  const hi = TIER_FROM[TIERS[ti + 1]];
  const size = (hi - lo) / 3;
  const step = Math.min(2, Math.floor((p - lo) / size)); // 0 = III, 1 = II, 2 = I
  const from = Math.round(lo + step * size);
  const next = Math.round(lo + (step + 1) * size);
  return { tier, div: 3 - step, name: `${TIER_NAME[tier]} ${ROMAN[3 - step]}`, rank: ti * 3 + step, from, next, progress: (p - from) / Math.max(1, next - from) };
}

// ------------------------------------------------------------ hidden rating

export const START_MMR = 1000;

/** Elo: chance that a player rated `a` beats one rated `b`. */
export const expected = (a: number, b: number) => 1 / (1 + Math.pow(10, (b - a) / 400));

/** New rating after a match; score is 1 for a win, 0.5 a draw, 0 a loss. New players move faster. */
export function rated(mmr: number, opp: number, score: number, games: number): number {
  const k = games < 15 ? 48 : games < 50 ? 32 : 24;
  return mmr + k * (score - expected(mmr, opp));
}

/**
 * The rating matchmaking actually uses. It never drops far below your best (losing on purpose to meet beginners
 * doesn't work), and a hot winning streak pushes you up early.
 */
export function matchRating(p: { mmr: number; peak: number; streak: number }): number {
  const floor = p.peak - 250;
  const streak = p.streak >= 4 ? 40 * (p.streak - 3) : 0;
  return Math.max(p.mmr, floor) + Math.min(160, streak);
}

/**
 * How wide the search is after waiting `sec` seconds: the most badge divisions apart, and the most rating apart,
 * that a pairing may be. It starts with the same division and widens step by step.
 */
export function searchWindow(sec: number): { divisions: number; rating: number; label: string } {
  if (sec < 8) return { divisions: 0, rating: 150, label: "your division" };
  if (sec < 20) return { divisions: 1, rating: 250, label: "neighbouring divisions" };
  if (sec < 40) return { divisions: 3, rating: 400, label: "your tier and the next" };
  if (sec < 60) return { divisions: 6, rating: 650, label: "a wider range" };
  return { divisions: 17, rating: 2000, label: "anyone available" };
}
