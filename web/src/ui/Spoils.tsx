// The resources and gems a 1v1 match moved. Decided and settled by the server (and the MatchRewards contract);
// this only shows them.
import { stakeText, type StakeNotice, type StakeSettled } from "../game/stakes";

export function Spoils({ stake, settled }: { stake?: StakeNotice | null; settled?: StakeSettled | null }) {
  if (!stake) return null;
  if (stake.status === "none") return stake.note ? <p className="spoils none" data-testid="spoils">{stake.note}</p> : null;
  const done = settled && settled.outcome === stake.outcome;
  const res = done ? settled.resources : stake.resources;
  const gems = done ? settled.gems : stake.gems;
  const text = stakeText(stake.outcome, res, gems) || "nothing (empty storage)";
  return (
    <div className={`spoils ${stake.outcome}`} data-testid="spoils">
      <span className="spoils-label">{stake.outcome === "win" ? "Spoils of war" : "Losses"}</span>
      <b className="spoils-amounts">{text}</b>
      <span className={`spoils-status ${done ? "done" : ""}`}>{done ? "✓ Added to your colony" : "Recording on-chain…"}</span>
      {stake.note && <span className="spoils-note">{stake.note}</span>}
    </div>
  );
}
