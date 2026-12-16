import type { GameClient } from "../game/client";
import { BUILDING_META, RESOURCE_META, fmtNum, fmtTime } from "../game/meta";
import type { LiveColony } from "../game/rules";
import { short } from "./FoundColony";

interface Props {
  client: GameClient;
  name: string;
  live: LiveColony;
  now: number;
  trophies: number;
  shieldUntil: number;
  onLeaderboard: () => void;
  onLog: () => void;
  onLeave: () => void;
  gems: number | null;
  onShop: () => void;
}

export function Hud({ client, name, live, now, trophies, shieldUntil, onLeaderboard, onLog, onLeave, gems, onShop }: Props) {
  return (
    <header className="hud">
      <div className="colony-name">
        <span className="crest">🏰</span>
        <div>
          <div className="title">{name}</div>
          <div className="muted small">
            {live.upgrading
              ? `🔨 ${BUILDING_META[live.upgradeTarget].name} · ${fmtTime(live.upgradeEndsAt - now)}`
              : "🔨 Builder idle"}
          </div>
        </div>
      </div>

      <div className="hud-stats">
        <button className="stat-btn" onClick={onLeaderboard} title="Leaderboard">
          🏆 <b>{trophies}</b>
        </button>
        <span className={`shield ${shieldUntil > now ? "on" : ""}`} title="Shielded colonies can't be attacked">
          🛡 {shieldUntil > now ? fmtTime(shieldUntil - now) : "No shield"}
        </span>
        <button className="stat-btn" onClick={onLog} title="Battle log">
          📜 Battles
        </button>
        <button className="stat-btn gems" onClick={onShop} title="Gems and shop">
          💎 <b>{gems === null ? "…" : gems.toLocaleString()}</b> <span className="plus">+</span>
        </button>
      </div>

      <div className="resources">
        {RESOURCE_META.map((r, i) => {
          const full = live.resources[i] >= live.cap[i];
          return (
            <div key={r.name} className="resource" title={`${r.name}: ${live.resources[i].toLocaleString()} / ${live.cap[i].toLocaleString()}`}>
              <span className="r-icon">{r.icon}</span>
              <div className="r-body">
                <div className="r-value">
                  {fmtNum(live.resources[i])}
                  <span className="muted"> / {fmtNum(live.cap[i])}</span>
                </div>
                <div className="bar">
                  <div style={{ width: `${Math.min(100, (live.resources[i] / Math.max(1, live.cap[i])) * 100)}%`, background: r.color }} />
                </div>
                <div className={`small ${full ? "warn" : "muted"}`}>{full ? "Storage full" : `+${fmtNum(live.rate[i])}/h`}</div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="wallet">
        <span className={`chip ${client.identity ? "online" : client.mode}`}>{client.networkLabel}</span>
        {client.identity ? <b className="identity">{client.identity}</b> : <code>{short(client.address)}</code>}
        <button className="link" onClick={onLeave}>
          Leave
        </button>
      </div>
    </header>
  );
}
