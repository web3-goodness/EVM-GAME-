import { useEffect, useMemo, useState } from "react";
import { FOOD_PER_HOUSING, MATCH_RANGE, battleInput, simulate } from "../game/battle";
import type { GameClient, ScoutReport, TargetInfo } from "../game/client";
import { friendlyError } from "../game/errors";
import { BUILDING_META, RESOURCE_META, UNIT_META, fmtNum, fmtTime } from "../game/meta";
import { Building, UNITS, type GameConfig, type LiveColony } from "../game/rules";
import { Modal } from "./Modal";

interface Props {
  client: GameClient;
  cfg: GameConfig;
  myId: string;
  live: LiveColony;
  myTrophies: number;
  busy: boolean;
  onLaunch: (target: TargetInfo, sent: number[]) => void;
  onClose: () => void;
  /** opens the Modern Warfare battlefield (practice against the computer commander) */
  onModernWar?: () => void;
}

const SCOUT_RUNS = 24;

function blockReason(t: TargetInfo, myTrophies: number, now: number): string | null {
  if (t.inBattle) return "In battle";
  if (t.shieldUntil > now) return `🛡 ${fmtTime(t.shieldUntil - now)}`;
  if (t.trophies + MATCH_RANGE < myTrophies) return "Too weak";
  return null;
}

export function AttackModal({ client, cfg, myId, live, myTrophies, busy, onLaunch, onClose, onModernWar }: Props) {
  const [targets, setTargets] = useState<TargetInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<TargetInfo | null>(null);
  const [scout, setScout] = useState<ScoutReport | null>(null);
  const [sent, setSent] = useState<number[]>(() => [...live.army]);
  const now = Math.floor(Date.now() / 1000);

  useEffect(() => {
    client.listTargets(myId).then(setTargets, (e) => setError(friendlyError(e)));
  }, [client, myId]);

  useEffect(() => {
    setScout(null);
    if (target) client.scout(target.id).then(setScout, (e) => setError(friendlyError(e)));
  }, [client, target]);

  const sorted = useMemo(() => {
    if (!targets) return [];
    return [...targets].sort((a, b) => {
      const ba = blockReason(a, myTrophies, now) ? 1 : 0;
      const bb = blockReason(b, myTrophies, now) ? 1 : 0;
      return ba - bb || Math.abs(a.trophies - myTrophies) - Math.abs(b.trophies - myTrophies);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, myTrophies]);

  const housing = sent.reduce((s, n, i) => s + n * cfg.units[i].housing, 0);
  const food = housing * FOOD_PER_HOUSING;
  const foodShort = food > live.resources[1];

  // Run the real battle math on many seeds: the odds a player would face on-chain.
  const estimate = useMemo(() => {
    if (!scout || housing === 0) return null;
    let wins = 0;
    let bps = 0;
    let lost = 0;
    for (let i = 0; i < SCOUT_RUNS; i++) {
      const seed = BigInt(i + 1) * 0x9e3779b97f4a7c15n;
      const r = simulate(battleInput(cfg, sent, scout.garrison, scout.levels, seed));
      if (r.stars > 0) wins++;
      bps += r.destructionBps;
      lost += sent.reduce((s, n, u) => s + n - r.attackerSurvivors[u], 0);
    }
    return { winPct: Math.round((wins / SCOUT_RUNS) * 100), destruction: Math.round(bps / SCOUT_RUNS / 100), lost: Math.round(lost / SCOUT_RUNS) };
  }, [scout, sent, cfg, housing]);

  if (!target) {
    return (
      <Modal title="⚔ Choose a target" onClose={onClose} wide>
        {onModernWar && (
          <div className="attack-modern">
            <div>
              <b>Modern Warfare practice battle</b>
              <p className="muted small">
                Command rifle squads, anti-armour teams, tanks and artillery against a computer commander on a full 3D battlefield.
                Practice: it does not use your colony's soldiers or resources.
              </p>
            </div>
            <button className="primary" onClick={onModernWar}>
              Practice battle →
            </button>
          </div>
        )}
        <h3 className="attack-raid-title">Raid a rival colony (on-chain, uses your army)</h3>
        {live.army.every((n) => n === 0) && <p className="muted small">You have no soldiers yet: build a Barracks and train some to raid. You can still scout targets.</p>}
        {error && <p className="error">{error}</p>}
        {!targets && !error && <p className="muted">Searching for colonies…</p>}
        {targets && targets.length === 0 && <p className="muted">No other colonies yet. Invite a friend to found one!</p>}
        <div className="target-list">
          {sorted.map((t) => {
            const reason = blockReason(t, myTrophies, now);
            return (
              <button key={t.id} className="target" disabled={!!reason} onClick={() => setTarget(t)}>
                <span className="t-icon">{t.isBot ? "🤖" : "🏰"}</span>
                <span className="grow">
                  <b>{t.name}</b>
                  <span className="muted small"> · Town Hall {t.townHall}</span>
                  <div className="small">
                    {t.lootable.map((l, i) => (
                      <span key={i} className="loot-chip">
                        {RESOURCE_META[i].icon} {fmtNum(l)}
                      </span>
                    ))}
                  </div>
                </span>
                <span className="trophy">🏆 {t.trophies}</span>
                {reason ? <span className="tag busy">{reason}</span> : <span className="tag ready">Attack</span>}
              </button>
            );
          })}
        </div>
        <p className="muted small">Loot shown is the most you could take with 100% destruction. Some resources are always protected.</p>
      </Modal>
    );
  }

  return (
    <Modal title={`⚔ Raid ${target.name}`} onClose={onClose} wide>
      <button className="link small" onClick={() => setTarget(null)}>
        ← All targets
      </button>
      <div className="attack-grid">
        <section>
          <h3>Scout report</h3>
          {!scout ? (
            <p className="muted">Scouting…</p>
          ) : (
            <>
              <div className="scout-row">
                {[Building.TownHall, Building.Tower, Building.Wall].map((b) => (
                  <span key={b} className="cost">
                    {BUILDING_META[b].icon} {BUILDING_META[b].name} {scout.levels[b] || "-"}
                  </span>
                ))}
              </div>
              <div className="scout-row">
                {scout.garrison.every((n) => n === 0) ? (
                  <span className="muted small">No defending soldiers</span>
                ) : (
                  UNITS.map((u) =>
                    scout.garrison[u] > 0 ? (
                      <span key={u} className="cost">
                        {UNIT_META[u].icon} {scout.garrison[u]}
                      </span>
                    ) : null,
                  )
                )}
              </div>
              <p className="muted small">Their soldiers defend at 50% attack. Towers fire every round until destroyed.</p>
            </>
          )}
        </section>

        <section>
          <h3>Your army</h3>
          {UNITS.map((u) =>
            live.army[u] > 0 ? (
              <div key={u} className="slider-row">
                <span>
                  {UNIT_META[u].icon} {UNIT_META[u].name}
                </span>
                <input
                  type="range"
                  min={0}
                  max={live.army[u]}
                  value={Math.min(sent[u], live.army[u])}
                  onChange={(e) => setSent((s) => s.map((x, i) => (i === u ? Number(e.target.value) : x)))}
                />
                <span className="count">
                  {Math.min(sent[u], live.army[u])}/{live.army[u]}
                </span>
              </div>
            ) : null,
          )}
          <div className="row-between">
            <button className="link small" onClick={() => setSent([...live.army])}>
              Send everyone
            </button>
            <span className={`small ${foodShort ? "error" : "muted"}`}>
              Cost: 🌾 {fmtNum(food)} food
            </span>
          </div>
        </section>
      </div>

      {estimate && (
        <div className="estimate">
          <div>
            <b className={estimate.winPct >= 60 ? "ok" : estimate.winPct >= 30 ? "warn" : "error"}>{estimate.winPct}%</b>
            <span className="muted small">chance to win</span>
          </div>
          <div>
            <b>{estimate.destruction}%</b>
            <span className="muted small">avg destruction</span>
          </div>
          <div>
            <b>{estimate.lost}</b>
            <span className="muted small">soldiers lost (avg)</span>
          </div>
          <div>
            <b>
              {target.lootable
                .map((l, i) => (l > 0 ? `${RESOURCE_META[i].icon}${fmtNum((l * estimate.destruction) / 100)}` : null))
                .filter(Boolean)
                .join(" ") || "-"}
            </b>
            <span className="muted small">expected loot</span>
          </div>
        </div>
      )}
      <p className="muted small">Estimate from {SCOUT_RUNS} simulations with the same battle math the contract runs. The real battle uses one fresh random seed.</p>

      {error && <p className="error">{error}</p>}
      <button className="primary wide" disabled={busy || housing === 0 || foodShort} onClick={() => onLaunch(target, sent.map((n, i) => Math.min(n, live.army[i])))}>
        {busy ? "Marching…" : housing === 0 ? "Choose soldiers to send" : `Launch attack (${sent.reduce((a, b) => a + b, 0)} soldiers)`}
      </button>
    </Modal>
  );
}
