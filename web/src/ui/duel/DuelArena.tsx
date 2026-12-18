import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { COUNTDOWN_TICKS, DUEL_HZ, WEAPON, type DuelEvent, type WeaponId } from "../../game/duel";
import { duelSettings, saveDuelSettings, subscribeDuelSettings, type DuelSettings } from "../../game/duelSettings";
import { appearanceFromName, type Appearance } from "../../three/duel/character";
import { badgeOf } from "../../game/duelRank";
import { LocalDuelSession, type DuelFrame, type DuelSession } from "../../game/duelSession";
import { DuelView } from "../../three/duel/DuelView";
import type { SteelFinish } from "../../three/duel/warrior";
import { defaultQualityLevel, quality, saveQualityLevel, type QualityLevel } from "../../three/quality";
import { crestColor, crestPath, Crest } from "../account/Crest";
import { Icon } from "../Icon";
import type { IconId } from "../icons";
import { FullscreenToggle } from "../FullscreenToggle";

export interface DuelSide {
  name: string;
  crest: string | null;
  level: number;
  /** ranked: battle points (for the badge) */
  points?: number;
  arsenal: WeaponId[];
  /** practice opponents bring their own look */
  look?: { cloth: string; steel: SteelFinish; build: number; who?: Appearance };
  /** e.g. "The Berserker" */
  title?: string;
}

interface Hud {
  hp: number[];
  st: number[];
  maxHp: number[];
  maxSt: number[];
  weapon: WeaponId[];
  exhausted: boolean[];
  /** the rival you face (the top bar shows them) */
  target: number;
  injury: { pain: number; low: number; flash: number };
  tags: DuelView["tags"];
  state: string;
  timeLeft: number;
  phase: DuelFrame["phase"];
  tick: number;
  lock: boolean;
  /** seconds of fighting so far (practice shows this instead of a countdown) */
  elapsed: number;
  marker: { onScreen: boolean; x: number; y: number; angle: number };
  fps: number;
  scale: number;
}

/**
 * The HUD values, published from the 3D view's frame loop (about 12 times a second). Each piece of the overlay
 * subscribes to just what it shows, so a change of health re-renders the health bar and not every button:
 * re-rendering the whole overlay cost up to ~45 ms per update (a visible stutter).
 */
class HudStore {
  private v: Hud | null = null;
  private subs = new Set<() => void>();
  get = () => this.v;
  set(v: Hud) {
    this.v = v;
    for (const f of this.subs) f();
  }
  sub = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };
}
/** subscribe to one value of the HUD; `pick` must return a primitive (or the HUD object itself) */
function useHud<T>(store: HudStore, pick: (h: Hud | null) => T): T {
  return useSyncExternalStore(store.sub, () => pick(store.get()));
}

/** the controls, one per line in the menu */
const CONTROLS: [string, string][] = [
  ["W A S D", "Move"],
  ["Shift (hold)", "Sprint"],
  ["Left click (hold)", "Attack"],
  ["F (hold)", "Charge a heavy attack"],
  ["Right click (hold)", "Shield up; tap just before a hit to parry"],
  ["C", "Slide"],
  ["Space", "Jump"],
  ["E", "Next weapon"],
  ["1 – 5", "Pick a weapon"],
  ["Q", "Lock on to your rival"],
  ["Tab", "Next target (group fights)"],
  ["R", "Camera behind you"],
  ["Mouse", "Look around (click the arena first)"],
  ["P", "Pause / resume (practice)"],
];

const touchDevice = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

/** The live fight: the 3D view, health and stamina, and the controls. */
export function DuelArena({
  session,
  sides,
  label,
  onFinished,
  onForfeit,
}: {
  session: DuelSession;
  /** every fighter: you, then your rival (or, in practice, up to four rivals) */
  sides: DuelSide[];
  /** e.g. "Practice · Hard" or "Ranked" */
  label?: string;
  onFinished: (f: DuelFrame) => void;
  onForfeit: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<DuelView | null>(null);
  const [gfx, setGfx] = useState<QualityLevel>(defaultQualityLevel());
  const store = useMemo(() => new HudStore(), []);
  const [loading, setLoading] = useState<{ p: number; what: string } | null>({ p: 0, what: "Opening the gates" });
  const [callout, setCallout] = useState<{ text: string; tone: string; id: number } | null>(null);
  const [muted, setMuted] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);
  // practice against the computer can be paused; ranked matches (another player) cannot
  const canPause = session instanceof LocalDuelSession;
  const [paused, setPausedState] = useState(false);
  const setPaused = (p: boolean) => {
    if (!(session instanceof LocalDuelSession)) return;
    session.paused = p;
    setPausedState(p);
    view.current?.sfx.setMuted(p || muted);
    if (p && document.pointerLockElement) document.exitPointerLock();
  };
  useEffect(() => {
    if (!canPause) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyP" || (e.code === "Escape" && session instanceof LocalDuelSession && session.paused)) {
        e.preventDefault();
        setPaused(!(session as LocalDuelSession).paused);
      }
    };
    // leaving the tab pauses practice too, so the computer doesn't fight on alone
    const onHide = () => document.hidden && setPaused(true);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHide);
    };
  });
  const [touch] = useState(touchDevice);
  const lastHud = useRef(0);
  const finished = useRef(false);
  const you = session.you;
  const arsenal = sides[you].arsenal;
  const many = sides.length > 2;

  useEffect(() => {
    if (!host.current) return;
    const looks = sides.map((s, i) => ({
      cloth: s.look?.cloth ?? crestColor(s.crest),
      crest: crestPath(s.crest),
      steel: s.look?.steel ?? (i === you ? "bright" : "dark"),
      build: s.look?.build ?? 1,
      // a ranked rival we know only by name still gets a face of their own (looks only)
      who: s.look?.who ?? appearanceFromName(s.name),
    }));
    looks.forEach((l, i) => {
      if (i !== you && l.cloth === looks[you].cloth) l.cloth = "#5b2a2a";
    });
    let alive = true;
    const v = new DuelView(host.current, {
      quality: quality(gfx),
      looks,
      arsenals: sides.map((s) => s.arsenal),
      you,
      onProgress: (p, what) => alive && setLoading(p >= 1 ? null : { p, what }),
      onFrame: (f) => {
        if (f.events.length) announce(f.events);
        const now = performance.now();
        if (now - lastHud.current > 80 || f.phase === "over") {
          lastHud.current = now;
          const vs = f.views;
          const tgt = vs[you].target !== you && vs[vs[you].target] ? vs[you].target : 1 - you;
          store.set({
            hp: vs.map((v) => v.hp),
            st: vs.map((v) => v.st),
            maxHp: vs.map((v) => v.maxHp),
            maxSt: vs.map((v) => v.maxSt),
            weapon: vs.map((v) => v.weapon),
            exhausted: vs.map((v) => v.exhausted),
            target: tgt,
            injury: { ...v.injury },
            tags: v.tags.map((t) => ({ ...t })),
            state: f.views[you].state,
            timeLeft: f.timeLeft,
            phase: f.phase,
            tick: f.tick,
            lock: v.controls.lock,
            elapsed: Math.max(0, f.tick - COUNTDOWN_TICKS) / DUEL_HZ,
            marker: { ...v.rivalMarker },
            fps: v.perf.fps,
            scale: v.perf.scale,
          });
        }
        if (f.phase === "over" && !finished.current) {
          finished.current = true;
          setTimeout(() => onFinished(f), 3400);
        }
      },
    });
    v.setSession(session);
    view.current = v;
    // the clock starts (or the server is told we're ready) once everything is loaded and compiled
    void v.ready.then(() => alive && session.start());
    // development, or a production build with localStorage "empire-wars:debug" set: inspect the fight from the console
    if (import.meta.env.DEV || localStorage.getItem("empire-wars:debug")) (window as unknown as { __duel: unknown }).__duel = { view: v, session };
    return () => {
      alive = false;
      v.dispose();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gfx, session]);

  const calloutId = useRef(0);
  const announce = (events: DuelEvent[]) => {
    for (const e of events) {
      let text = "";
      let tone = "";
      if (e.type === "parry") [text, tone] = [e.who === you ? "PARRY!" : "PARRIED", e.who === you ? "good" : "bad"];
      else if (e.type === "guardbreak") [text, tone] = [e.who === you ? "GUARD BREAK!" : "GUARD BROKEN", e.who === you ? "good" : "bad"];
      else if (e.type === "hit" && e.counter) [text, tone] = [e.who === you ? "COUNTER!" : "COUNTERED", e.who === you ? "good" : "bad"];
      else if (e.type === "evade" && e.who === you) [text, tone] = ["EVADED", "good"];
      else if (e.type === "exhausted" && e.who === you) [text, tone] = ["OUT OF STAMINA", "bad"];
      else if (e.type === "fight") [text, tone] = ["FIGHT!", "fight"];
      else if (e.type === "ko") {
        const left = session.setups.length > 2 && e.who !== you ? "" : null;
        [text, tone] = e.who === you ? ["DEFEATED", "bad"] : left === "" ? [`${sides[e.who]?.name ?? "Rival"} FALLS`, "good"] : ["VICTORY", "good"];
      } else if (e.type === "down") [text, tone] = [e.who === you ? "KNOCKED DOWN" : "KNOCKDOWN!", e.who === you ? "bad" : "good"];
      else if (e.type === "disarm" && e.who === you) [text, tone] = ["DISARMED: pick it up!", "bad"];
      if (text) setCallout({ text, tone, id: ++calloutId.current });
    }
  };
  useEffect(() => {
    if (!callout) return;
    const id = callout.id;
    const t = setTimeout(() => setCallout((c) => (c && c.id === id ? null : c)), callout.tone === "fight" ? 900 : 1100);
    return () => clearTimeout(t);
  }, [callout]);

  const ctl = () => view.current?.controls;
  const unlock = () => view.current?.sfx.unlock();

  // only these few values re-render the controls; the bars, clock and marker update on their own
  const countdown = useHud(store, (h) => (h && h.phase === "countdown" ? Math.max(1, 3 - Math.floor(h.tick / 30)) : null));
  const over = useHud(store, (h) => h?.phase === "over");
  const charging = useHud(store, (h) => h?.state === "charge");
  const locked = useHud(store, (h) => h?.lock ?? false);
  const current = useHud(store, (h) => h?.weapon[you] ?? arsenal[0]);
  const nextWeapon = arsenal[(arsenal.indexOf(current) + 1) % arsenal.length];

  return (
    <div className={`duel ${touch ? "touch" : ""}`}>
      <div ref={host} className="duel-host" onPointerDown={unlock} />
      <CameraDrag view={view} />

      <InjuryFx store={store} />
      <HudTop store={store} sides={sides} you={you} label={label} />
      <EnemyTags store={store} sides={sides} many={many} />

      <div className="duel-tools">
        <FullscreenToggle />
        {canPause && (
          <button className={`cb-tool duel-pause-btn ${paused ? "on" : ""}`} title={paused ? "Resume (P)" : "Pause (P)"} aria-label={paused ? "Resume" : "Pause"} onClick={() => setPaused(!paused)}>
            {paused ? "▶" : "⏸"}
          </button>
        )}
        <button className="cb-tool" title={muted ? "Sound on" : "Mute"} onClick={() => { const m = !muted; setMuted(m); view.current?.sfx.setMuted(m || paused); }}>
          {muted ? "🔇" : "🔊"}
        </button>
        <button className={`cb-tool ${menu ? "on" : ""}`} title="Menu: settings and controls" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          <Icon id="settings" size={18} />
        </button>
        {menu && (
          <div className="cb-menu duel-menu" role="dialog" aria-label="Arena menu">
            <div className="duel-menu-head">
              <b>Arena menu</b>
              <button className="close" aria-label="Close menu" onClick={() => setMenu(false)}>×</button>
            </div>
            <div className="duel-menu-title">Graphics</div>
            <div className="seg">
              {(["low", "medium", "high"] as QualityLevel[]).map((l) => (
                <button key={l} className={gfx === l ? "on" : ""} onClick={() => { saveQualityLevel(l); setGfx(l); }}>
                  {l[0].toUpperCase() + l.slice(1)}
                </button>
              ))}
            </div>
            <MenuPerf store={store} />
            <SettingsPanel />
            <div className="duel-menu-title">Controls</div>
            <dl className="duel-keys">
              {CONTROLS.map(([k, what]) => (
                <div key={k} className="duel-key-row">
                  <dt><kbd>{k}</kbd></dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
            <p className="duel-menu-tip">
              <b>Touch:</b> left stick moves, buttons on the right attack and guard, swipe the right half to look around.
              <br />
              <b>Disarmed?</b> Walk to your weapon and press attack to pick it up.
            </p>
            {!confirmQuit ? (
              <button className="ghost wide" onClick={() => setConfirmQuit(true)}>Give up the duel</button>
            ) : (
              <button className="danger wide" onClick={() => { setMenu(false); onForfeit(); }}>Yes, forfeit (counts as a loss)</button>
            )}
          </div>
        )}
      </div>

      {paused && (
        <div className="duel-paused" role="dialog" aria-label="Paused">
          <div className="duel-paused-card">
            <div className="duel-paused-title">Paused</div>
            <p className="muted">The match is frozen: you, your rival and the clock.</p>
            <button className="primary big" autoFocus onClick={() => setPaused(false)}>▶ Resume</button>
            <span className="muted small">or press P</span>
          </div>
        </div>
      )}
      {countdown !== null && !loading && <div className="duel-count" key={`count-${countdown}`}>{countdown}</div>}
      {callout && <div key={`call-${callout.id}`} className={`duel-callout ${callout.tone}`}>{callout.text}</div>}

      <RivalMarker store={store} name={many ? "Your target" : sides[1 - you].name} />

      <Joystick view={view} />
      {!touch && !over && (
        <div className="duel-hint">
          <span>WASD</span> move <span>Shift</span> sprint <span>Hold click</span> attack <span>Hold F</span> charge <span>Hold right-click</span> shield <span>C</span> slide <span>Space</span> jump <span>1–5</span> weapons <span>Q</span> lock-on (optional)
        </div>
      )}

      <div className="duel-actions">
        <HoldBtn cls="atk" icon="attack" label="Attack" k="Click" onDown={() => { unlock(); ctl()?.press("light"); if (ctl()) ctl()!.attackTouch = true; }} onUp={() => { if (ctl()) ctl()!.attackTouch = false; }} />
        <HoldBtn
          cls={`heavy ${charging ? "charging" : ""}`}
          icon="heavy"
          label={charging ? "Charging" : "Heavy"}
          k="F"
          onDown={() => { const c = ctl(); if (c) { c.heavyTouch = true; c.heavyDown(); } }}
          onUp={() => { const c = ctl(); if (c) { c.heavyTouch = false; c.heavyUp(); } }}
        />
        <HoldBtn cls="block" icon="block" label="Shield" k="R-click" onDown={() => { if (ctl()) ctl()!.blockTouch = true; }} onUp={() => { if (ctl()) ctl()!.blockTouch = false; }} />
        <HoldBtn cls="sprint" icon="sprint" label="Sprint" k="Shift" onDown={() => { if (ctl()) ctl()!.sprintTouch = true; }} onUp={() => { if (ctl()) ctl()!.sprintTouch = false; }} />
        <HoldBtn cls="dodge" icon="dodge" label="Slide" k="C" onDown={() => ctl()?.press("dodge")} />
        <HoldBtn cls="jump" icon="jump" label="Jump" k="Space" onDown={() => ctl()?.press("jump")} />
        <HoldBtn cls="switch" icon={nextWeapon as IconId} label="Switch" k="E" onDown={() => ctl()?.press("switch")} />
        <HoldBtn
          cls={`lock ${locked ? "on" : ""}`}
          icon="lock"
          label={locked ? "Locked" : "Lock-on"}
          k="Q"
          onDown={() => view.current?.toggleLock()}
        />
        <HoldBtn cls="cam" icon="camera" label="Camera" k="R" onDown={() => view.current?.resetCamera()} />
        {many && <HoldBtn cls="target" icon="attack" label="Target" k="Tab" onDown={() => ctl()?.press("target")} />}
      </div>

      <div className="duel-weapons" role="toolbar" aria-label="Weapons">
        {arsenal.map((w, i) => (
          <button
            key={w}
            className={`wslot ${w === current ? "on" : ""}`}
            title={`${WEAPON[w].name} (${i + 1})`}
            onPointerDown={(e) => {
              e.preventDefault();
              if (w !== current) ctl()?.press("switch", i);
            }}
          >
            <Icon id={w as IconId} size={20} />
            <kbd>{i + 1}</kbd>
          </button>
        ))}
        <span className="wname">
          <Icon id="block" size={14} /> Shield + {WEAPON[current].name}
        </span>
      </div>

      {loading && (
        <div className="duel-loading">
          <div className="card">
            <Crest id={sides[you].crest} size={64} />
            <h2 className="screen-title sm">Entering the Royal Castle Arena</h2>
            <div className="duel-load-bar">
              <i style={{ width: `${Math.round(loading.p * 100)}%` }} />
            </div>
            <span className="muted small">{loading.what}…</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** health and stamina of both champions and the clock: re-renders on every HUD update, so it stays small */
function HudTop({ store, sides, you, label }: { store: HudStore; sides: DuelSide[]; you: 0 | 1; label?: string }) {
  const hud = useHud(store, (h) => h);
  const rival = hud?.target ?? 1 - you;
  const untimed = hud ? !Number.isFinite(hud.timeLeft) : false;
  // ranked counts down the regulation time; practice counts up how long you've trained
  const shown = hud ? (untimed ? hud.elapsed : hud.timeLeft) : 0;
  const mm = Math.floor(shown / 60);
  const ss = Math.floor(shown % 60);
  const bar = (i: number, mine?: boolean) => (
    <Bars side={sides[i]} hp={hud?.hp[i] ?? 0} max={hud?.maxHp[i] ?? 1} st={hud?.st[i] ?? 0} maxSt={hud?.maxSt[i] ?? 1} exhausted={hud?.exhausted[i] ?? false} mine={mine} />
  );
  return (
    <div className="duel-top">
      {bar(you, true)}
      <div className="duel-clock">
        {label && <span className="duel-mode">{label}</span>}
        <span>
          <Icon id="timer" size={14} /> {`${mm}:${String(ss).padStart(2, "0")}`}
        </span>
      </div>
      {bar(rival)}
    </div>
  );
}

/**
 * How hurt you are, on the screen: red at the edges that deepens with pain and low health and fades as you
 * recover, and a short flash on a serious blow. Softer with "reduce screen effects".
 */
function InjuryFx({ store }: { store: HudStore }) {
  const pain = useHud(store, (h) => Math.round((h?.injury.pain ?? 0) * 40) / 40);
  const low = useHud(store, (h) => Math.round((h?.injury.low ?? 0) * 40) / 40);
  const flash = useHud(store, (h) => Math.round((h?.injury.flash ?? 0) * 20) / 20);
  const s = useSettings();
  const k = s.reduceEffects ? 0.35 : 1;
  const edge = Math.min(1, low * 0.6 + pain * 0.8) * k;
  return (
    <>
      <div className={`duel-hurt ${edge > 0.3 && !s.reduceEffects ? "beat" : ""}`} style={{ opacity: edge }} />
      <div className="duel-flash" style={{ opacity: flash * (s.reduceEffects ? 0.2 : 0.55) }} />
    </>
  );
}

/** a small health bar over each rival (in a group fight), with a marker over the one you're targeting */
function EnemyTags({ store, sides, many }: { store: HudStore; sides: DuelSide[]; many: boolean }) {
  const hud = useHud(store, (h) => h);
  if (!hud || hud.phase !== "fight") return null;
  return (
    <>
      {hud.tags.map((t) =>
        !t.on || t.down || (!many && !t.target) ? null : (
          <div key={t.i} className={`duel-tag ${t.target ? "target" : ""}`} style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }}>
            {t.target && many && <span className="tag-arrow">▼</span>}
            {many && <span className="tag-name">{sides[t.i]?.name}</span>}
            {many && (
              <div className="tag-bar">
                <i style={{ width: `${(t.hp / t.max) * 100}%` }} />
              </div>
            )}
          </div>
        ),
      )}
    </>
  );
}

function useSettings(): DuelSettings {
  return useSyncExternalStore(subscribeDuelSettings, duelSettings);
}

/** camera feel and comfort options (stored in this browser) */
function SettingsPanel() {
  const s = useSettings();
  const slider = (label: string, key: "lookX" | "lookY" | "smoothing" | "bodyVolume", min: number, max: number, step: number, fmt: (v: number) => string) => (
    <label className="set-row">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={s[key]} onChange={(e) => saveDuelSettings({ [key]: Number(e.target.value) })} />
      <b>{fmt(s[key])}</b>
    </label>
  );
  const check = (label: string, key: "invertY" | "reduceEffects" | "noShake" | "noBlood") => (
    <label className="set-check">
      <input type="checkbox" checked={s[key]} onChange={(e) => saveDuelSettings({ [key]: e.target.checked })} /> {label}
    </label>
  );
  return (
    <div className="duel-settings">
      <div className="muted small">Camera (mouse, and swiping the right side on touch)</div>
      {slider("Look speed", "lookX", 0.2, 3, 0.05, (v) => `${v.toFixed(2)}×`)}
      {slider("Up / down speed", "lookY", 0.2, 3, 0.05, (v) => `${v.toFixed(2)}×`)}
      {slider("Smoothing", "smoothing", 0, 0.9, 0.05, (v) => (v < 0.05 ? "off" : `${Math.round(v * 100)}%`))}
      {check("Invert up / down", "invertY")}
      <div className="muted small">Comfort</div>
      {check("Reduce screen effects (red edges, flashes)", "reduceEffects")}
      {check("No camera shake", "noShake")}
      {check("Reduced violence (no blood)", "noBlood")}
      {slider("Breathing & heartbeat", "bodyVolume", 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`)}
    </div>
  );
}

/** an arrow at the edge of the screen pointing at the rival when the free camera has lost them */
function RivalMarker({ store, name }: { store: HudStore; name: string }) {
  const hud = useHud(store, (h) => h);
  if (!hud || hud.marker.onScreen || hud.phase !== "fight") return null;
  const m = hud.marker;
  return (
    <div className="duel-marker" style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, transform: `translate(-50%, -50%) rotate(${m.angle}rad)` }} title={`${name} is this way`}>
      <span>➤</span>
    </div>
  );
}

function MenuPerf({ store }: { store: HudStore }) {
  const fps = useHud(store, (h) => h?.fps ?? 0);
  const scale = useHud(store, (h) => h?.scale ?? 1);
  return (
    <div className="muted small">
      {fps} fps · resolution {Math.round(scale * 100)}% (adjusts itself to stay smooth)
    </div>
  );
}

function Bars({ side, hp, max, st, maxSt, exhausted, mine }: { side: DuelSide; hp: number; max: number; st: number; maxSt: number; exhausted: boolean; mine?: boolean }) {
  // a white "recent damage" bar that drains after the red one
  const [trail, setTrail] = useState(hp);
  useEffect(() => {
    if (hp >= trail) return setTrail(hp);
    const t = setTimeout(() => setTrail(hp), 450);
    return () => clearTimeout(t);
  }, [hp, trail]);
  return (
    <div className={`duel-side ${mine ? "mine" : "rival"}`}>
      <SideCrest crest={side.crest} />
      <div className="duel-bars">
        <SideName side={side} />
        <div className="hpbar">
          <div className="hp-trail" style={{ width: `${(trail / max) * 100}%` }} />
          <div className="hp-fill" style={{ width: `${(hp / max) * 100}%` }} />
          <span>{Math.ceil(hp)}</span>
        </div>
        <div className={`stbar ${exhausted ? "out" : ""}`}>
          <div className="st-fill" style={{ width: `${(st / maxSt) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

// the crest and name never change during a fight: memoised, so a health update only touches the bar widths
const SideCrest = memo(function SideCrest({ crest }: { crest: string | null }) {
  return <Crest id={crest} size={44} />;
});
const SideName = memo(function SideName({ side }: { side: DuelSide }) {
  return (
    <div className="duel-name">
      <b>{side.name}</b>
      <span className="muted small">{side.points !== undefined ? <BadgeChip points={side.points} /> : `Lv ${side.level}`}</span>
    </div>
  );
});

/** A badge: tier colour, shield shape and division name. */
export function BadgeChip({ points, big }: { points: number; big?: boolean }) {
  const b = badgeOf(points);
  return (
    <span className={`badge-chip tier-${b.tier} ${big ? "big" : ""}`}>
      <Icon id="badge" size={big ? 26 : 13} />
      {b.name}
    </span>
  );
}

/**
 * A button that acts while held. Pointer capture keeps the press with this button even if the finger slides, and
 * every way a press can end (lift, cancel, capture lost) lets go, so nothing sticks. Several can be held at once
 * with the joystick (multi-touch).
 */
function HoldBtn({ cls, icon, label, k, onDown, onUp }: { cls: string; icon: IconId; label: string; k: string; onDown: () => void; onUp?: () => void }) {
  const [held, setHeld] = useState(false);
  const down = useRef<number | null>(null);
  const end = () => {
    if (down.current === null) return;
    down.current = null;
    setHeld(false);
    onUp?.();
  };
  return (
    <button
      className={`act ${cls} ${held ? "held" : ""}`}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (down.current !== null) return;
        down.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        setHeld(true);
        onDown();
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Icon id={icon} size={cls.startsWith("atk") ? 40 : 26} />
      <span className="act-label">{label}</span>
      <kbd>{k}</kbd>
    </button>
  );
}

/**
 * The round movement stick (bottom left): drag the knob in any direction. A small push walks, further jogs, to
 * the rim runs. Works with a finger or the mouse; it stays where it is so your thumb always finds it.
 */
function Joystick({ view }: { view: React.RefObject<DuelView | null> }) {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0, on: false });
  const id = useRef<number | null>(null);
  const move = (e: React.PointerEvent) => {
    if (id.current !== e.pointerId || !base.current) return;
    const r = base.current.getBoundingClientRect();
    const R = r.width / 2;
    let x = (e.clientX - (r.left + R)) / (R * 0.8);
    let y = (e.clientY - (r.top + R)) / (R * 0.8);
    const l = Math.hypot(x, y);
    if (l > 1) {
      x /= l;
      y /= l;
    }
    // a small dead zone in the middle so a resting thumb doesn't creep
    const m = Math.hypot(x, y);
    const k = m < 0.12 ? 0 : (m - 0.12) / 0.88 / (m || 1);
    setKnob({ x, y, on: true });
    if (view.current) view.current.controls.stick = { x: x * k, y: -y * k };
  };
  const end = () => {
    id.current = null;
    setKnob({ x: 0, y: 0, on: false });
    if (view.current) view.current.controls.stick = { x: 0, y: 0 };
  };
  const mag = Math.hypot(knob.x, knob.y);
  return (
    <div
      ref={base}
      className={`joystick ${knob.on ? "on" : ""}`}
      onPointerDown={(e) => {
        e.preventDefault();
        if (id.current !== null) return;
        id.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        view.current?.sfx.unlock();
        move(e);
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      <div className="joy-ring" />
      {knob.on && mag > 0.15 && <div className="joy-dir" style={{ transform: `rotate(${Math.atan2(knob.x, -knob.y)}rad)`, opacity: 0.35 + mag * 0.65 }} />}
      <div className="joy-knob" style={{ transform: `translate(${knob.x * 48}px, ${knob.y * 48}px)` }} />
      <span className="joy-label">{mag > 0.85 ? "Run" : mag > 0.45 ? "Jog" : knob.on ? "Walk" : "Move"}</span>
    </div>
  );
}

/** Dragging the open right-hand side of the screen turns the camera (touch; with the mouse, middle-drag). */
function CameraDrag({ view }: { view: React.RefObject<DuelView | null> }) {
  const last = useRef<{ id: number; x: number; y: number } | null>(null);
  const end = () => {
    last.current = null;
    view.current?.dragEnd();
  };
  return (
    <div
      className="duel-drag"
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") return; // the mouse attacks on the scene; see DuelView
        last.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const l = last.current;
        if (!l || l.id !== e.pointerId) return;
        view.current?.rotateCamera((e.clientX - l.x) * 0.006, (e.clientY - l.y) * 0.004);
        last.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  );
}
