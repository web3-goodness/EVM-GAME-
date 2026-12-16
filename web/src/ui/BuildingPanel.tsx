import type { ReactNode } from "react";
import { BUILDING_META, RESOURCE_META, effectText, fmtNum, fmtTime } from "../game/meta";
import { BUILDINGS, Building, upgradeBlock, upgradeCost, upgradeTime, type GameConfig, type LiveColony } from "../game/rules";

interface Props {
  cfg: GameConfig;
  live: LiveColony;
  building: Building;
  now: number;
  busy: string | null;
  onUpgrade: (b: Building) => void;
  onClose: () => void;
  /** "Finish now" gem button, shown while this building is upgrading. */
  finishNow?: ReactNode;
}

export function BuildingPanel({ cfg, live, building, now, busy, onUpgrade, onClose, finishNow }: Props) {
  const meta = BUILDING_META[building];
  const level = live.levels[building];
  const max = cfg.buildings[building].maxLevel;
  const to = level + 1;
  const isUpgrading = live.upgrading && live.upgradeTarget === building;
  const block = upgradeBlock(cfg, live, building);
  const cost = to <= max ? upgradeCost(cfg, building, to) : null;

  let reason: string | null = null;
  if (block?.kind === "max") reason = "Max level reached.";
  if (block?.kind === "townhall") reason = `Requires Town Hall level ${block.required}.`;
  if (block?.kind === "busy")
    reason = isUpgrading ? null : `Builder busy with ${BUILDING_META[block.building].name} (${fmtTime(block.endsAt - now)}).`;

  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">{meta.icon}</span>
        <div>
          <h2>{meta.name}</h2>
          <div className="muted small">{level === 0 ? "Not built" : `Level ${level} / ${max}`}</div>
        </div>
        <button className="close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <p className="muted">{meta.blurb}</p>

      {level > 0 && (
        <div className="stat">
          <span className="muted">Now</span> {effectText(cfg, building, level)}
        </div>
      )}
      {to <= max && (
        <div className="stat">
          <span className="muted">Lv {to}</span> {effectText(cfg, building, to)}
        </div>
      )}

      {isUpgrading ? (
        <div className="progress-block">
          <div className="small">
            {level === 0 ? "Constructing" : `Upgrading to level ${to}`} · {fmtTime(live.upgradeEndsAt - now)} left
          </div>
          <div className="bar big">
            <div
              style={{
                width: `${Math.min(100, (1 - (live.upgradeEndsAt - now) / Math.max(1, live.upgradeTotal)) * 100)}%`,
                background: "#4caf50",
              }}
            />
          </div>
          {finishNow}
        </div>
      ) : (
        cost && (
          <>
            <div className="cost-row">
              {cost.map((c, i) =>
                c > 0 ? (
                  <span key={i} className={live.resources[i] < c ? "cost short" : "cost"}>
                    {RESOURCE_META[i].icon} {fmtNum(c)}
                  </span>
                ) : null,
              )}
              <span className="cost">⏱ {fmtTime(upgradeTime(cfg, building, to))}</span>
            </div>
            {reason && <div className="warn small">{reason}</div>}
            {block?.kind === "resources" && (
              <div className="warn small">
                Need{" "}
                {block.missing
                  .map((m, i) => (m > 0 ? `${fmtNum(m)} more ${RESOURCE_META[i].name.toLowerCase()}` : null))
                  .filter(Boolean)
                  .join(", ")}
                .
              </div>
            )}
            <button className="primary wide" disabled={block !== null || busy !== null} onClick={() => onUpgrade(building)}>
              {busy === "upgrade" ? "Confirming…" : level === 0 ? `Build ${meta.name}` : `Upgrade to level ${to}`}
            </button>
          </>
        )
      )}
    </section>
  );
}

export function ColonyOverview({ cfg, live, onSelect }: { cfg: GameConfig; live: LiveColony; onSelect: (b: Building) => void }) {
  return (
    <section className="panel">
      <h2>Your colony</h2>
      <p className="muted small">Pick a building to build or upgrade it. Your Town Hall's level caps every other building.</p>
      <ul className="building-list">
        {BUILDINGS.map((b) => {
          const block = upgradeBlock(cfg, live, b);
          const ready = block === null;
          return (
            <li key={b}>
              <button onClick={() => onSelect(b)}>
                <span>{BUILDING_META[b].icon}</span>
                <span className="grow">{BUILDING_META[b].name}</span>
                {live.upgrading && live.upgradeTarget === b && <span className="tag busy">building</span>}
                {ready && <span className="tag ready">{live.levels[b] === 0 ? "can build" : "can upgrade"}</span>}
                <span className="muted">{live.levels[b] === 0 ? "-" : `Lv ${live.levels[b]}`}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
