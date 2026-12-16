import { useEffect, useState } from "react";
import type { BattleRecord, ColonySummary, GameClient } from "../game/client";
import { friendlyError } from "../game/errors";
import { RESOURCE_META, fmtNum } from "../game/meta";
import { Modal, Stars, timeAgo } from "./Modal";

export function Leaderboard({ client, myId, onClose }: { client: GameClient; myId: string; onClose: () => void }) {
  const [rows, setRows] = useState<ColonySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    client.leaderboard().then(setRows, (e) => setError(friendlyError(e)));
  }, [client]);

  return (
    <Modal title="🏆 Leaderboard" onClose={onClose}>
      {error && <p className="error">{error}</p>}
      {!rows && !error && <p className="muted">Loading…</p>}
      <ol className="board">
        {rows?.map((r, i) => (
          <li key={r.id} className={r.id === myId ? "me" : ""}>
            <span className="rank">{i < 3 ? ["🥇", "🥈", "🥉"][i] : i + 1}</span>
            <span className="grow">
              {r.isBot ? "🤖 " : ""}
              {r.name}
              {r.id === myId && <span className="tag ready">you</span>}
              <span className="muted small"> · TH {r.townHall}</span>
            </span>
            <b>🏆 {r.trophies}</b>
          </li>
        ))}
      </ol>
      <p className="muted small">Trophies are stored on-chain in the BattleEngine contract. Season prizes arrive in Phase 5.</p>
    </Modal>
  );
}

export function BattleLog({
  client,
  myId,
  onReplay,
  onClose,
}: {
  client: GameClient;
  myId: string;
  onReplay: (b: BattleRecord) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<BattleRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    client.battleLog(myId).then(setRows, (e) => setError(friendlyError(e)));
  }, [client, myId]);

  return (
    <Modal title="📜 Battle log" onClose={onClose} wide>
      {error && <p className="error">{error}</p>}
      {!rows && !error && <p className="muted">Loading…</p>}
      {rows?.length === 0 && <p className="muted">No battles yet.</p>}
      <div className="log">
        {rows?.map((b) => {
          const attacking = b.attackerId === myId;
          const good = attacking ? b.stars > 0 : b.stars === 0;
          const trophies = attacking ? b.attackerTrophyDelta : b.defenderTrophyDelta;
          return (
            <div key={b.id} className={`log-row ${good ? "good" : "bad"}`}>
              <span className="t-icon">{attacking ? "⚔" : "🛡"}</span>
              <span className="grow">
                {attacking ? (
                  <>
                    You raided <b>{b.defenderName}</b>
                  </>
                ) : (
                  <>
                    <b>{b.attackerName}</b> raided you
                  </>
                )}
                <div className="small muted">
                  {timeAgo(b.time)} · {(b.destructionBps / 100).toFixed(0)}% ·{" "}
                  {b.loot.some((x) => x > 0)
                    ? b.loot
                        .map((l, i) => (l > 0 ? `${RESOURCE_META[i].icon}${attacking ? "+" : "−"}${fmtNum(l)}` : null))
                        .filter(Boolean)
                        .join(" ")
                    : "no loot"}
                </div>
              </span>
              <Stars n={b.stars} />
              <span className={trophies >= 0 ? "ok" : "error"}>
                🏆{trophies >= 0 ? "+" : ""}
                {trophies}
              </span>
              <button className="small" onClick={() => onReplay(b)}>
                Replay
              </button>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
