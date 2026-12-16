import { useState, type ReactNode } from "react";
import { RESOURCE_META, UNIT_META, fmtNum, fmtTime } from "../game/meta";
import { Building, UNITS, maxTrainable, type GameConfig, type LiveColony, type Unit } from "../game/rules";

interface Props {
  cfg: GameConfig;
  live: LiveColony;
  now: number;
  busy: string | null;
  onTrain: (u: Unit, count: number) => void;
  /** "Finish now" gem button, shown while a batch is training. */
  finishNow?: ReactNode;
}

export function BarracksPanel({ cfg, live, now, busy, onTrain, finishNow }: Props) {
  const [counts, setCounts] = useState<number[]>([5, 5, 2, 1]);
  const bl = live.levels[Building.Barracks];
  const q = live.queue;

  return (
    <section className="panel">
      <div className="row-between">
        <h2>Train soldiers</h2>
        <span className="muted small">
          Army space {live.housingUsed}/{live.armyCapacity}
        </span>
      </div>
      <div className="bar">
        <div style={{ width: `${Math.min(100, (live.housingUsed / Math.max(1, live.armyCapacity)) * 100)}%`, background: "#e57373" }} />
      </div>

      {q && (
        <div className="progress-block">
          <div className="small">
            Training {q.remaining} {UNIT_META[q.unit].name}
            {q.remaining > 1 ? "s" : ""} · all done in {fmtTime(q.finishesAt - now)}
          </div>
          <div className="bar big">
            <div
              style={{
                width: `${Math.min(100, (1 - ((q.finishesAt - now) % q.timePerUnit || q.timePerUnit) / q.timePerUnit) * 100)}%`,
                background: "#ffb74d",
              }}
            />
          </div>
          {finishNow}
        </div>
      )}

      <div className="units">
        {UNITS.map((u) => {
          const spec = cfg.units[u];
          const locked = bl < spec.barracksLevel;
          const max = maxTrainable(cfg, live, u);
          const n = Math.max(1, Math.min(counts[u], Math.max(1, max)));
          const disabled = locked || q !== null || max < 1 || busy !== null;
          return (
            <div key={u} className={`unit ${locked ? "locked" : ""}`}>
              <div className="unit-head">
                <span className="unit-icon">{UNIT_META[u].icon}</span>
                <div className="grow">
                  <b>{UNIT_META[u].name}</b> <span className="muted small">×{live.army[u]}</span>
                  <div className="muted small">{UNIT_META[u].blurb}</div>
                </div>
              </div>
              <div className="unit-stats small">
                <span>⚔ {spec.attack}</span>
                <span>❤ {spec.hitpoints}</span>
                <span>🏠 {spec.housing}</span>
                <span>⏱ {fmtTime(spec.trainTime)}</span>
                {spec.cost.map((c, i) => (c > 0 ? <span key={i}>{RESOURCE_META[i].icon} {fmtNum(c)}</span> : null))}
              </div>
              {locked ? (
                <div className="muted small">🔒 Barracks level {spec.barracksLevel}</div>
              ) : (
                <div className="train-row">
                  <button disabled={n <= 1} onClick={() => setCounts((c) => c.map((x, i) => (i === u ? Math.max(1, n - 1) : x)))}>
                    −
                  </button>
                  <span className="count">{n}</span>
                  <button disabled={n >= max} onClick={() => setCounts((c) => c.map((x, i) => (i === u ? n + 1 : x)))}>
                    +
                  </button>
                  <button className="link small" disabled={max < 1} onClick={() => setCounts((c) => c.map((x, i) => (i === u ? max : x)))}>
                    max {max}
                  </button>
                  <button className="primary grow" disabled={disabled} onClick={() => onTrain(u, n)}>
                    {busy === "train" ? "…" : `Train`}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {q && <div className="muted small">One batch at a time. More barracks queues arrive with premium upgrades.</div>}
    </section>
  );
}
