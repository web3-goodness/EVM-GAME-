// 1v1 match stakes, shared by the server (server/src/matchRewards.ts decides and settles them) and the browser
// (which only displays them). The browser never sends or changes any of this.

/** [gold, food, iron] */
export type Res3 = [number, number, number];

/** What a player stands to gain or lose, told at the end of the match before the chain confirms the exact amounts. */
export interface StakeNotice {
  /** pending: being settled on-chain; none: nothing changes hands (see note) */
  status: "pending" | "none";
  outcome: "win" | "loss" | "draw";
  resources: Res3;
  gems: number;
  note: string | null;
}

/** Sent once the chain has settled the match: the amounts that actually moved. */
export interface StakeSettled {
  t: "settled";
  matchId: string;
  mode: "duel" | "war";
  outcome: "win" | "loss";
  resources: Res3;
  gems: number;
}

/** "+60 gold · +60 food · +40 iron · +10 gems" (or with minus signs for a loss) */
export function stakeText(outcome: "win" | "loss" | "draw", resources: Res3, gems: number): string {
  const sign = outcome === "loss" ? "−" : "+";
  const parts = (["gold", "food", "iron"] as const).map((n, i) => (resources[i] ? `${sign}${resources[i]} ${n}` : "")).filter(Boolean);
  if (gems) parts.push(`${sign}${gems} gems`);
  return parts.join(" · ");
}
