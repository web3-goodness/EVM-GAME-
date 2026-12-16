import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Unit } from "../../game/rules";
import { TacticalBattle, TICK_HZ, type BattleCommand, type BattleSetup, type Order, type TacticalResult } from "../../game/tactics";
import { BattleView, type CameraMode, type Pick } from "../../three/BattleView";
import { BIOME_LABEL, type Biome } from "../../three/environment";
import { defaultQualityLevel, quality, saveQualityLevel, type QualityLevel } from "../../three/quality";
import { Crest, crestColor, crestPath } from "../account/Crest";
import { Icon } from "../Icon";
import type { IconId } from "../icons";

export interface Side {
  name: string;
  crest: string | null;
}

const UNIT_INFO: { unit: Unit; name: string; icon: IconId; role: string }[] = [
  { unit: Unit.Spearman, name: "Spearmen", icon: "spearman", role: "Front line. Strong against cavalry." },
  { unit: Unit.Archer, name: "Archers", icon: "archer", role: "Ranged. Shoots over walls. Strong against spearmen." },
  { unit: Unit.Cavalry, name: "Knights", icon: "cavalry", role: "Fast, heavy hitters. Strong against archers." },
  { unit: Unit.Catapult, name: "Catapults", icon: "catapult", role: "Siege. Smashes walls and towers from range." },
];

const ORDER_LABEL: Record<Order, string> = {
  charge: "Charging",
  hold: "Holding position",
  move: "Marching",
  focus: "Attacking target",
  retreat: "Retreating",
};

type SquadSize = 1 | 5 | 0; // 0 = all

/** A commanded battle: deploy squads, give orders, watch it play out in 3D. */
export function CommandBattle({
  setup,
  biome,
  attacker,
  defender,
  onEnd,
}: {
  setup: BattleSetup;
  biome: Biome;
  attacker: Side;
  defender: Side;
  onEnd: (r: TacticalResult) => void;
}) {
  const sim = useMemo(() => new TacticalBattle(setup), [setup]);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<BattleView | null>(null);
  const [, setFrame] = useState(0);
  const [loading, setLoading] = useState(true);
  const [card, setCard] = useState<Unit | null>(null);
  const [size, setSize] = useState<SquadSize>(5);
  const [selected, setSelected] = useState<number | null>(null);
  const [targeting, setTargeting] = useState(false);
  const [cam, setCam] = useState<CameraMode>("strategic");
  const [speed, setSpeed] = useState(1);
  const [gfx, setGfx] = useState<QualityLevel>(defaultQualityLevel());
  const [showGfx, setShowGfx] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [banner, setBanner] = useState(true);
  const [help, setHelp] = useState(false);
  const ended = useRef(false);
  const autoSelect = useRef<number | null>(null);

  // the latest UI state for the (stable) pick handler
  const ui = useRef({ card, size, selected, targeting });
  ui.current = { card, size, selected, targeting };

  const send = useCallback((c: BattleCommand) => sim.command(c), [sim]);

  const onPick = useCallback(
    (p: Pick) => {
      const { card, size, selected, targeting } = ui.current;
      const v = view.current;
      if (card !== null && p.ground) {
        if (!p.ground.deployable) return;
        const left = sim.reserve[card];
        if (left <= 0) return;
        const count = size === 0 ? left : Math.min(size, left);
        send({ type: "deploy", unit: card, count, x: p.ground.x, z: p.ground.z });
        autoSelect.current = sim.squads.length;
        if (left - count <= 0) setCard(null);
        setBanner(false);
        return;
      }
      if (targeting && selected !== null) {
        if (p.building !== undefined) {
          send({ type: "order", squad: selected, order: "focus", building: p.building });
          setTargeting(false);
        }
        return;
      }
      if (p.squad !== undefined) {
        setSelected(p.squad);
        return;
      }
      if (selected !== null && p.building !== undefined) {
        send({ type: "order", squad: selected, order: "focus", building: p.building });
        return;
      }
      if (selected !== null && p.ground) {
        send({ type: "order", squad: selected, order: "move", x: p.ground.x, z: p.ground.z });
        v?.markMove(p.ground.x, p.ground.z);
        return;
      }
      setSelected(null);
    },
    [sim, send],
  );

  // create (and re-create on quality change) the 3D view
  useEffect(() => {
    const v = new BattleView(host.current!, sim, {
      biome,
      quality: quality(gfx),
      seed: Number(setup.seed % 100000n),
      attacker: { cloth: crestColor(attacker.crest), crest: crestPath(attacker.crest) },
      defender: { cloth: crestColor(defender.crest), crest: crestPath(defender.crest), color: crestColor(defender.crest) },
      onPick: (p) => onPick(p),
      onCameraMode: (m) => setCam(m),
    });
    view.current = v;
    v.speed = speed;
    if (import.meta.env.DEV) (window as unknown as { __battle: unknown }).__battle = { sim, view: v };
    v.ready.then(() => setLoading(false)).catch(() => setLoading(false));
    return () => {
      v.dispose();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim, gfx]);

  useEffect(() => {
    view.current?.setDeploying(card !== null);
  }, [card, loading]);
  useEffect(() => {
    view.current?.setSelected(selected);
  }, [selected, loading]);
  useEffect(() => {
    view.current?.setTargeting(targeting);
  }, [targeting]);
  useEffect(() => {
    if (view.current) view.current.speed = speed;
  }, [speed, loading]);

  // refresh the HUD a few times a second; select a freshly deployed squad; finish
  useEffect(() => {
    const t = setInterval(() => {
      setFrame((f) => f + 1);
      if (autoSelect.current !== null && sim.squads.length > autoSelect.current) {
        setSelected(autoSelect.current);
        autoSelect.current = null;
      }
      if (sim.ended && !ended.current) {
        ended.current = true;
        const r = sim.result();
        if (view.current) {
          view.current.victory = r.stars > 0;
          view.current.setCameraMode("cinematic");
        }
        setCard(null);
        setTimeout(() => onEnd(r), 3200);
      }
    }, 200);
    return () => clearInterval(t);
  }, [sim, onEnd]);

  useEffect(() => {
    const t = setTimeout(() => setBanner(false), 6000);
    return () => clearTimeout(t);
  }, []);

  const order = useCallback(
    (o: "charge" | "hold" | "retreat") => {
      if (selected === null) return;
      send({ type: "order", squad: selected, order: o });
      setTargeting(false);
    },
    [selected, send],
  );
  const cry = useCallback(() => {
    if (selected !== null) send({ type: "cry", squad: selected });
  }, [selected, send]);

  // hotkeys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k >= "1" && k <= "4") {
        const u = (Number(k) - 1) as Unit;
        if (sim.reserve[u] > 0) setCard((c) => (c === u ? null : u));
      } else if (k === "escape") {
        setCard(null);
        setTargeting(false);
        setSelected(null);
      } else if (k === "c") order("charge");
      else if (k === "h") order("hold");
      else if (k === "r") order("retreat");
      else if (k === "f" && selected !== null) setTargeting((t) => !t);
      else if (k === "g") cry();
      else if (k === "tab") {
        e.preventDefault();
        const alive = sim.squads.filter((s) => s.units.some((id) => sim.unit(id)?.alive));
        if (!alive.length) return;
        const i = alive.findIndex((s) => s.id === selected);
        setSelected(alive[(i + 1) % alive.length].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sim, order, cry, selected]);

  const setCamera = (m: CameraMode) => {
    setCam(m);
    view.current?.setCameraMode(m);
  };

  const secs = Math.ceil(sim.timeLeftTicks / TICK_HZ);
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const pct = Math.floor(sim.destructionBps / 100);
  const stars = sim.stars;
  const squad = selected !== null ? sim.squads[selected] : null;
  const squadAlive = squad ? squad.units.filter((id) => sim.unit(id)?.alive).length : 0;
  const cryLeft = squad ? Math.max(0, squad.cryReadyAt - sim.tick) : 0;
  const cryActive = squad ? squad.cryUntil > sim.tick : false;
  const deployedSquads = sim.squads.filter((s) => s.units.some((id) => sim.unit(id)?.alive));
  const nothingLeft = sim.reserve.every((n) => n === 0);

  return (
    <div className="cb">
      <div ref={host} className="cb-stage" />
      <div className="cb-vignette" />

      {loading && (
        <div className="cb-loading">
          <div className="match-spinner" />
          <div>Preparing the battlefield…</div>
          <div className="muted small">{BIOME_LABEL[biome]}</div>
        </div>
      )}

      {/* top bar */}
      <div className="cb-top">
        <div className="cb-sides">
          <Crest id={attacker.crest} size={34} />
          <div className="cb-side-names">
            <b>{attacker.name}</b>
            <span className="muted">attacking</span>
            <b>{defender.name}</b>
          </div>
          <Crest id={defender.crest} size={34} />
        </div>
        <div className={`cb-clock ${secs <= 15 ? "low" : ""}`}>
          <Icon id="timer" size={18} />
          {clock}
        </div>
        <div className="cb-score">
          <div className="cb-stars">
            {[0, 1, 2].map((i) => (
              <span key={i} className={i < stars ? "on" : ""}>★</span>
            ))}
          </div>
          <div className="cb-pct">
            <b>{pct}%</b> destroyed
          </div>
        </div>
      </div>

      {/* camera, speed, settings */}
      <div className="cb-tools">
        {(["strategic", "tactical", "cinematic"] as CameraMode[]).map((m) => (
          <button key={m} className={`cb-tool ${cam === m ? "on" : ""}`} onClick={() => setCamera(m)} title={`${m[0].toUpperCase()}${m.slice(1)} camera`}>
            <Icon id={m} size={18} />
            <span>{m === "strategic" ? "Overview" : m === "tactical" ? "Tactical" : "Cinematic"}</span>
          </button>
        ))}
        <button className={`cb-tool ${speed === 2 ? "on" : ""}`} onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))} title="Battle speed">
          <b>{speed}×</b>
          <span>Speed</span>
        </button>
        <div className="cb-gfx">
          <button className="cb-tool" onClick={() => setShowGfx((s) => !s)} title="Graphics quality">
            <Icon id="settings" size={18} />
            <span>{gfx[0].toUpperCase() + gfx.slice(1)}</span>
          </button>
          {showGfx && (
            <div className="cb-menu">
              {(["low", "medium", "high"] as QualityLevel[]).map((q) => (
                <button
                  key={q}
                  className={gfx === q ? "on" : ""}
                  onClick={() => {
                    saveQualityLevel(q);
                    setGfx(q);
                    setShowGfx(false);
                    setLoading(true);
                  }}
                >
                  {q[0].toUpperCase() + q.slice(1)}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="cb-tool" onClick={() => setHelp((h) => !h)} title="How to command">
          <b>?</b>
          <span>Help</span>
        </button>
      </div>

      {banner && !loading && (
        <div className="cb-banner">
          <div className="cb-banner-title">Deploy your army</div>
          <div>Pick a troop card, then click beyond the golden line to send a squad in.</div>
        </div>
      )}

      {help && (
        <div className="cb-help card">
          <h3>Commanding your army</h3>
          <ul>
            <li><b>Deploy:</b> pick a troop card (1–4), choose the squad size, click outside the golden line.</li>
            <li><b>Select a squad:</b> click its soldiers, or press Tab.</li>
            <li><b>March:</b> with a squad selected, click the ground.</li>
            <li><b>Attack a building:</b> click it, or press F and then click it.</li>
            <li><b>Orders:</b> C charge · H hold · R retreat (saves the troops) · G war cry (+40% damage, +30% speed for 8 s).</li>
            <li><b>Camera:</b> drag to rotate, right-drag to pan, scroll to zoom · WASD to move · Q/E to turn.</li>
          </ul>
          <p className="muted small">Win a star at 50% destruction, one for the Town Hall, one for 100%.</p>
          <p className="muted small credits">
            Art: textures by Poly Haven (CC0) · crests and icons by Lorc, Delapouite, Skoll, Felbrigg, HeavenlyDog and Caro Asercion,
            game-icons.net (CC BY 3.0)
          </p>
          <button className="primary" onClick={() => setHelp(false)}>Got it</button>
        </div>
      )}

      {/* selected squad orders */}
      {squad && squadAlive > 0 && !sim.ended && (
        <div className="cb-orders">
          <div className="cb-orders-head">
            <Icon id={UNIT_INFO[squad.kind].icon} size={28} />
            <div>
              <b>{UNIT_INFO[squad.kind].name}</b>
              <div className="muted small">
                {squadAlive}/{squad.units.length} standing · {targeting ? "Click a building to attack" : ORDER_LABEL[squad.order]}
              </div>
            </div>
            <button className="cb-x" onClick={() => setSelected(null)} aria-label="Deselect">×</button>
          </div>
          <div className="cb-order-grid">
            <OrderBtn icon="charge" label="Charge" hot="C" on={squad.order === "charge"} onClick={() => order("charge")} />
            <OrderBtn icon="hold" label="Hold" hot="H" on={squad.order === "hold"} onClick={() => order("hold")} />
            <OrderBtn icon="focus" label="Target" hot="F" on={targeting || squad.order === "focus"} onClick={() => setTargeting((t) => !t)} />
            <OrderBtn icon="retreat" label="Retreat" hot="R" on={squad.order === "retreat"} onClick={() => order("retreat")} />
            <OrderBtn
              icon="cry"
              label={cryActive ? "Rallied!" : cryLeft > 0 ? `${Math.ceil(cryLeft / TICK_HZ)}s` : "War cry"}
              hot="G"
              on={cryActive}
              disabled={cryLeft > 0 && !cryActive}
              onClick={cry}
            />
          </div>
          <div className="muted small cb-hint">
            <Icon id="move" size={14} /> Click the ground to march there
          </div>
        </div>
      )}

      {/* bottom: deployed squads + troop cards */}
      <div className="cb-bottom">
        {deployedSquads.length > 0 && (
          <div className="cb-squads">
            {deployedSquads.map((s) => {
              const alive = s.units.filter((id) => sim.unit(id)?.alive).length;
              return (
                <button key={s.id} className={`cb-squad ${selected === s.id ? "on" : ""}`} onClick={() => setSelected(s.id)}>
                  <Icon id={UNIT_INFO[s.kind].icon} size={18} />
                  <span>{alive}</span>
                </button>
              );
            })}
          </div>
        )}
        {!sim.ended && (
          <div className="cb-tray">
            {UNIT_INFO.filter((u) => setup.army[u.unit] > 0).map((u) => {
              const left = sim.reserve[u.unit];
              return (
                <button
                  key={u.unit}
                  className={`cb-card ${card === u.unit ? "on" : ""}`}
                  disabled={left === 0}
                  onClick={() => {
                    setCard((c) => (c === u.unit ? null : u.unit));
                    setTargeting(false);
                  }}
                  title={u.role}
                >
                  <span className="cb-hot">{u.unit + 1}</span>
                  <Icon id={u.icon} size={34} />
                  <span className="cb-card-name">{u.name}</span>
                  <span className="cb-count">×{left}</span>
                </button>
              );
            })}
            <div className="cb-size">
              <span className="muted small">Squad</span>
              {([1, 5, 0] as SquadSize[]).map((s) => (
                <button key={s} className={size === s ? "on" : ""} onClick={() => setSize(s)}>
                  {s === 0 ? "All" : s}
                </button>
              ))}
            </div>
            <button
              className={`cb-end ${confirmEnd ? "confirm" : ""}`}
              onClick={() => {
                if (!confirmEnd) {
                  setConfirmEnd(true);
                  setTimeout(() => setConfirmEnd(false), 4000);
                  return;
                }
                send({ type: "end" });
              }}
            >
              {confirmEnd ? "Confirm end?" : nothingLeft && deployedSquads.length === 0 ? "Finish" : "End battle"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function OrderBtn({ icon, label, hot, on, disabled, onClick }: { icon: IconId; label: string; hot: string; on?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button className={`cb-order ${on ? "on" : ""}`} onClick={onClick} disabled={disabled} title={`${label} (${hot})`}>
      <Icon id={icon} size={22} />
      <span>{label}</span>
      <kbd>{hot}</kbd>
    </button>
  );
}
