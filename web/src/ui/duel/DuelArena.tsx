import { useEffect, useRef, useState } from "react";
import { WEAPON, type DuelEvent, type WeaponId } from "../../game/duel";
import { badgeOf } from "../../game/duelRank";
import type { DuelFrame, DuelSession } from "../../game/duelSession";
import { DuelView } from "../../three/duel/DuelView";
import { defaultQualityLevel, quality, saveQualityLevel, type QualityLevel } from "../../three/quality";
import { crestColor, crestPath, Crest } from "../account/Crest";
import { Icon } from "../Icon";
import type { IconId } from "../icons";

export interface DuelSide {
  name: string;
  crest: string | null;
  level: number;
  /** ranked: battle points (for the badge) */
  points?: number;
  arsenal: WeaponId[];
}

interface Hud {
  hp: [number, number];
  st: [number, number];
  maxHp: [number, number];
  maxSt: [number, number];
  weapon: [WeaponId, WeaponId];
  exhausted: [boolean, boolean];
  state: string;
  timeLeft: number;
  phase: DuelFrame["phase"];
  tick: number;
  lock: boolean;
  fps: number;
  scale: number;
}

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
  sides: [DuelSide, DuelSide];
  /** e.g. "Practice · Hard" or "Ranked" */
  label?: string;
  onFinished: (f: DuelFrame) => void;
  onForfeit: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<DuelView | null>(null);
  const [gfx, setGfx] = useState<QualityLevel>(defaultQualityLevel());
  const [hud, setHud] = useState<Hud | null>(null);
  const [loading, setLoading] = useState<{ p: number; what: string } | null>({ p: 0, what: "Opening the gates" });
  const [callout, setCallout] = useState<{ text: string; tone: string; id: number } | null>(null);
  const [muted, setMuted] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [touch] = useState(touchDevice);
  const lastHud = useRef(0);
  const finished = useRef(false);
  const you = session.you;
  const rival = (1 - you) as 0 | 1;
  const arsenal = sides[you].arsenal;

  useEffect(() => {
    if (!host.current) return;
    const looks = sides.map((s, i) => ({ cloth: crestColor(s.crest), crest: crestPath(s.crest), steel: i === you ? "bright" : "dark" })) as [
      { cloth: string; crest: string | null; steel: "bright" | "dark" },
      { cloth: string; crest: string | null; steel: "bright" | "dark" },
    ];
    if (looks[0].cloth === looks[1].cloth) looks[rival].cloth = "#5b2a2a";
    let alive = true;
    const v = new DuelView(host.current, {
      quality: quality(gfx),
      looks,
      arsenals: [sides[0].arsenal, sides[1].arsenal],
      you,
      onProgress: (p, what) => alive && setLoading(p >= 1 ? null : { p, what }),
      onFrame: (f) => {
        if (f.events.length) announce(f.events);
        const now = performance.now();
        if (now - lastHud.current > 80 || f.phase === "over") {
          lastHud.current = now;
          const [a, b] = f.views;
          setHud({
            hp: [a.hp, b.hp],
            st: [a.st, b.st],
            maxHp: [a.maxHp, b.maxHp],
            maxSt: [a.maxSt, b.maxSt],
            weapon: [a.weapon, b.weapon],
            exhausted: [a.exhausted, b.exhausted],
            state: f.views[you].state,
            timeLeft: f.timeLeft,
            phase: f.phase,
            tick: f.tick,
            lock: v.controls.lock,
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
    if (import.meta.env.DEV) (window as unknown as { __duel: unknown }).__duel = { view: v, session };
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
      else if (e.type === "ko") [text, tone] = [e.who === you ? "DEFEATED" : "VICTORY", e.who === you ? "bad" : "good"];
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

  const countdown = hud && hud.phase === "countdown" ? Math.max(1, 3 - Math.floor(hud.tick / 30)) : null;
  const untimed = hud ? !Number.isFinite(hud.timeLeft) : false;
  const mm = hud && !untimed ? Math.floor(hud.timeLeft / 60) : 3;
  const ss = hud && !untimed ? Math.floor(hud.timeLeft % 60) : 0;
  const current = hud?.weapon[you] ?? arsenal[0];
  const nextWeapon = arsenal[(arsenal.indexOf(current) + 1) % arsenal.length];

  return (
    <div className={`duel ${touch ? "touch" : ""}`}>
      <div ref={host} className="duel-host" onPointerDown={unlock} />
      <CameraDrag view={view} />

      <div className="duel-top">
        <Bars side={sides[you]} hp={hud?.hp[you] ?? 150} max={hud?.maxHp[you] ?? 150} st={hud?.st[you] ?? 100} maxSt={hud?.maxSt[you] ?? 100} exhausted={hud?.exhausted[you] ?? false} mine />
        <div className="duel-clock">
          {label && <span className="duel-mode">{label}</span>}
          <span>
            <Icon id="timer" size={14} /> {untimed ? "∞" : `${mm}:${String(ss).padStart(2, "0")}`}
          </span>
        </div>
        <Bars side={sides[rival]} hp={hud?.hp[rival] ?? 150} max={hud?.maxHp[rival] ?? 150} st={hud?.st[rival] ?? 100} maxSt={hud?.maxSt[rival] ?? 100} exhausted={hud?.exhausted[rival] ?? false} />
      </div>

      <div className="duel-tools">
        <button className="cb-tool" title={muted ? "Sound on" : "Mute"} onClick={() => { const m = !muted; setMuted(m); view.current?.sfx.setMuted(m); }}>
          {muted ? "🔇" : "🔊"}
        </button>
        <button className="cb-tool" title="Menu" onClick={() => setMenu((m) => !m)}>
          <Icon id="settings" size={18} />
        </button>
        {menu && (
          <div className="cb-menu duel-menu">
            <div className="muted small">Graphics</div>
            <div className="seg">
              {(["low", "medium", "high"] as QualityLevel[]).map((l) => (
                <button key={l} className={gfx === l ? "on" : ""} onClick={() => { saveQualityLevel(l); setGfx(l); }}>
                  {l[0].toUpperCase() + l.slice(1)}
                </button>
              ))}
            </div>
            {hud && (
              <div className="muted small">
                {hud.fps} fps · resolution {Math.round(hud.scale * 100)}% (adjusts itself to stay smooth)
              </div>
            )}
            <div className="duel-keys">
              <b>Keyboard &amp; mouse</b>
              <span>W A S D</span> move · <span>Shift</span> (hold) sprint · <span>Left click</span> (hold) attack · <span>F</span> (hold to charge) heavy ·{" "}
              <span>Right click</span> (hold) shield, tap just before a hit to parry · <span>C</span> slide · <span>Space</span> jump · <span>E</span> next weapon ·{" "}
              <span>1–5</span> pick a weapon · <span>Q</span> lock-on · <span>R</span> reset camera · middle-drag to look around
            </div>
            {!confirmQuit ? (
              <button className="ghost wide" onClick={() => setConfirmQuit(true)}>Give up the duel</button>
            ) : (
              <button className="danger wide" onClick={() => { setMenu(false); onForfeit(); }}>Yes, forfeit (counts as a loss)</button>
            )}
          </div>
        )}
      </div>

      {countdown !== null && !loading && <div className="duel-count" key={`count-${countdown}`}>{countdown}</div>}
      {callout && <div key={`call-${callout.id}`} className={`duel-callout ${callout.tone}`}>{callout.text}</div>}

      <Joystick view={view} />
      {!touch && hud?.phase !== "over" && (
        <div className="duel-hint">
          <span>WASD</span> move <span>Shift</span> sprint <span>Hold click</span> attack <span>Hold F</span> charge <span>Hold right-click</span> shield <span>C</span> slide <span>Space</span> jump <span>1–5</span> weapons <span>Q</span> lock
        </div>
      )}

      <div className="duel-actions">
        <HoldBtn cls="atk" icon="attack" label="Attack" k="Click" onDown={() => { unlock(); ctl()?.press("light"); if (ctl()) ctl()!.attackTouch = true; }} onUp={() => { if (ctl()) ctl()!.attackTouch = false; }} />
        <HoldBtn
          cls={`heavy ${hud?.state === "charge" ? "charging" : ""}`}
          icon="heavy"
          label={hud?.state === "charge" ? "Charging" : "Heavy"}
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
          cls={`lock ${hud?.lock ?? true ? "on" : ""}`}
          icon="lock"
          label={hud?.lock ?? true ? "Locked" : "Free"}
          k="Q"
          onDown={() => view.current?.controls.toggleLock()}
        />
        <HoldBtn cls="cam" icon="camera" label="Camera" k="R" onDown={() => view.current?.resetCamera()} />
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

function Bars({ side, hp, max, st, maxSt, exhausted, mine }: { side: DuelSide; hp: number; max: number; st: number; maxSt: number; exhausted: boolean; mine?: boolean }) {
  // a white "recent damage" bar that drains after the red one
  const [trail, setTrail] = useState(hp);
  useEffect(() => {
    if (hp >= trail) return setTrail(hp);
    const t = setTimeout(() => setTrail(hp), 450);
    return () => clearTimeout(t);
  }, [hp, trail]);
  const badge = side.points !== undefined ? badgeOf(side.points) : null;
  return (
    <div className={`duel-side ${mine ? "mine" : "rival"}`}>
      <Crest id={side.crest} size={44} />
      <div className="duel-bars">
        <div className="duel-name">
          <b>{side.name}</b>
          <span className="muted small">{badge ? <BadgeChip points={side.points!} /> : `Lv ${side.level}`}</span>
        </div>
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
