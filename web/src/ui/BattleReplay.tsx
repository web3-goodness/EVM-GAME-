import Phaser from "phaser";
import { useEffect, useMemo, useRef, useState } from "react";
import { battleInput, simulate } from "../game/battle";
import type { BattleRecord, ClientMode } from "../game/client";
import type { Look } from "../game/cosmetics";
import { RESOURCE_META, UNIT_META, fmtNum } from "../game/meta";
import { UNITS, type GameConfig } from "../game/rules";
import { BattleScene } from "../scene/BattleScene";
import { Stars } from "./Modal";

interface Props {
  record: BattleRecord;
  cfg: GameConfig;
  myId: string;
  mode: ClientMode;
  /** The player's own cosmetics, shown on whichever side they were. */
  myLook?: Look;
  onClose: () => void;
}

export function BattleReplay({ record, cfg, myId, mode, myLook = {}, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<BattleScene | null>(null);
  const [done, setDone] = useState(false);

  const result = useMemo(
    () => simulate(battleInput(cfg, record.sent, record.garrison, record.defenderLevels, record.seed)),
    [cfg, record],
  );
  const matches = result.stars === record.stars && result.destructionBps === record.destructionBps;

  useEffect(() => {
    const s = new BattleScene(
      record.defenderLevels,
      record.sent,
      record.garrison,
      result,
      record.attackerId === myId ? myLook : {},
      record.defenderId === myId ? myLook : {},
    );
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: host.current!,
      backgroundColor: "#16261b",
      scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
      scene: s,
      banner: false,
    });
    scene.current = s;
    game.events.on("battle-done", () => setDone(true));
    return () => {
      scene.current = null;
      game.destroy(true);
    };
  }, [record, result]);

  const attacking = record.attackerId === myId;
  const won = record.stars > 0;
  const headline = attacking ? (won ? "Victory!" : "Defeat") : won ? "Your colony was raided" : "Defense successful!";
  const good = attacking ? won : !won;
  const myLosses = attacking ? record.attackerLosses : record.defenderLosses;
  const theirLosses = attacking ? record.defenderLosses : record.attackerLosses;
  const myTrophies = attacking ? record.attackerTrophyDelta : record.defenderTrophyDelta;

  return (
    <div className="replay">
      <div className="replay-head">
        <div>
          <b>⚔ {record.attackerName}</b> <span className="muted">raids</span> <b>{record.defenderName}</b>
        </div>
        {!done && (
          <button onClick={() => scene.current?.skip()} className="small">
            Skip ⏭
          </button>
        )}
        <button className="close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <div className="replay-stage">
        <div ref={host} className="phaser-host" />
        {done && (
          <div className="report">
            <div className={`report-card ${good ? "good" : "bad"}`}>
              <h2>{headline}</h2>
              <Stars n={record.stars} />
              <div className="big-num">{(record.destructionBps / 100).toFixed(0)}% destroyed</div>

              <div className="report-grid">
                <div>
                  <div className="muted small">{attacking ? "Loot taken" : "Resources lost"}</div>
                  {record.loot.some((x) => x > 0) ? (
                    record.loot.map((l, i) =>
                      l > 0 ? (
                        <div key={i}>
                          {RESOURCE_META[i].icon} {attacking ? "+" : "−"}
                          {fmtNum(l)}
                        </div>
                      ) : null,
                    )
                  ) : (
                    <div className="muted">None</div>
                  )}
                </div>
                <div>
                  <div className="muted small">Trophies</div>
                  <div className={myTrophies >= 0 ? "ok" : "error"}>
                    🏆 {myTrophies >= 0 ? "+" : ""}
                    {myTrophies}
                  </div>
                </div>
                <div>
                  <div className="muted small">Your losses</div>
                  <Losses n={myLosses} />
                </div>
                <div>
                  <div className="muted small">Enemy losses</div>
                  <Losses n={theirLosses} />
                </div>
              </div>
              {record.repeat && <p className="warn small">Repeat attack within 24h: rewards halved.</p>}
              <p className="muted small">
                {matches
                  ? `Replayed from seed ${record.seed.toString(16).slice(0, 10)}… · ${mode === "chain" ? "result verified against the chain" : "demo battle"}`
                  : "⚠ Replay differs from the recorded result: the client and contract rules are out of sync."}
              </p>
              <button className="primary wide" onClick={onClose}>
                {attacking ? "Return home" : "Close"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Losses({ n }: { n: number[] }) {
  if (n.every((x) => x === 0)) return <div className="muted">None</div>;
  return (
    <div>
      {UNITS.map((u) =>
        n[u] > 0 ? (
          <span key={u} className="loss">
            {UNIT_META[u].icon} {n[u]}
          </span>
        ) : null,
      )}
    </div>
  );
}
