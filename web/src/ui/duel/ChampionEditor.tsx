import { useEffect, useRef, useState } from "react";
import { ChampionStage } from "../../three/duel/ChampionStage";
import {
  BEARD_STYLES,
  EYE_COLORS,
  HAIR_COLORS,
  HAIR_STYLES,
  HELMETS,
  MARKS,
  SKIN_TONES,
  UNIFORMS,
  sanitizeAppearance,
  type Appearance,
  type Mark,
} from "../../three/duel/character";
import type { WeaponId } from "../../game/duel";

/**
 * Your champion's looks: face, hair, beard, marks, uniform and helmet, on a 3D preview you can turn (drag) and
 * zoom (wheel or pinch). Looks only: every champion fights by the same rules. Saved in this browser for now.
 */
export function ChampionEditor({ value, cloth, crest, weapon, onSave, onClose }: { value: Appearance; cloth: string; crest: string | null; weapon: WeaponId; onSave: (a: Appearance) => void; onClose: () => void }) {
  const [a, setA] = useState<Appearance>(value);
  const [face, setFace] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<ChampionStage | null>(null);
  const view = useRef({ yaw: 0.35, pitch: 0.08, dist: 4.2, lookY: 1.05 });

  // rebuild the champion when the look changes, keeping the camera where it was
  useEffect(() => {
    if (!host.current) return;
    const s = new ChampionStage(host.current, [{ look: { cloth, crest, steel: "bright", build: 1, who: a }, weapon }]);
    const v = view.current;
    s.setView(v.yaw, v.pitch, v.dist, v.lookY);
    stage.current = s;
    return () => {
      view.current = { yaw: s.yaw, pitch: s.pitch, dist: s.dist, lookY: s.lookY };
      s.dispose();
      stage.current = null;
    };
  }, [a, cloth, crest, weapon]);

  const set = (p: Partial<Appearance>) => setA((x) => sanitizeAppearance({ ...x, ...p }));
  const toggleMark = (m: Mark) => set({ marks: a.marks.includes(m) ? a.marks.filter((x) => x !== m) : [...a.marks, m] });
  const chips = <T extends string>(list: { id: T; name: string }[], cur: T, pick: (v: T) => void, hide?: (v: T) => boolean) => (
    <div className="chips">
      {list.filter((x) => !hide?.(x.id)).map((x) => (
        <button key={x.id} className={`chip ${cur === x.id ? "on" : ""}`} onClick={() => pick(x.id)}>
          {x.name}
        </button>
      ))}
    </div>
  );
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card champ-editor" onClick={(e) => e.stopPropagation()}>
        <div className="champ-view">
          <div ref={host} className="champ-canvas" />
          <div className="champ-view-tools">
            <button className="ghost" onClick={() => { setFace((f) => !f); stage.current?.focusFace(!face); }}>{face ? "Whole body" : "Face close-up"}</button>
            <button className="ghost" onClick={() => stage.current?.zoom(1 / 1.25)}>＋</button>
            <button className="ghost" onClick={() => stage.current?.zoom(1.25)}>－</button>
          </div>
          <span className="muted small champ-hint">Drag to turn · wheel or pinch to zoom</span>
        </div>
        <div className="champ-options">
          <h2 className="section-title">Your champion</h2>
          <p className="muted small">Looks only: every face and uniform fights by exactly the same rules.</p>
          <label className="opt-label">Body</label>
          <div className="chips">
            <button className={`chip ${a.sex === "m" ? "on" : ""}`} onClick={() => set({ sex: "m" })}>Male</button>
            <button className={`chip ${a.sex === "f" ? "on" : ""}`} onClick={() => set({ sex: "f", beard: "none" })}>Female</button>
          </div>
          <label className="opt-label">Skin</label>
          <div className="swatches">
            {SKIN_TONES.map((c, i) => (
              <button key={c} className={`swatch ${a.skin === i ? "on" : ""}`} style={{ background: c }} aria-label={`Skin tone ${i + 1}`} onClick={() => set({ skin: i })} />
            ))}
          </div>
          <label className="opt-label">Face</label>
          <div className="chips">
            {Array.from({ length: 8 }, (_, i) => (
              <button key={i} className={`chip ${a.face === i ? "on" : ""}`} onClick={() => set({ face: i })}>{i + 1}</button>
            ))}
          </div>
          <label className="opt-label">Age</label>
          <input type="range" min={0} max={1} step={0.05} value={a.age} onChange={(e) => set({ age: Number(e.target.value) })} />
          <label className="opt-label">Eyes</label>
          <div className="swatches">
            {EYE_COLORS.map((c) => (
              <button key={c.id} className={`swatch ${a.eyes === c.id ? "on" : ""}`} style={{ background: c.id }} title={c.name} onClick={() => set({ eyes: c.id })} />
            ))}
          </div>
          <label className="opt-label">Hair</label>
          {chips(HAIR_STYLES, a.hair, (hair) => set({ hair }))}
          <div className="swatches">
            {HAIR_COLORS.map((c) => (
              <button key={c.id} className={`swatch ${a.hairColor === c.id ? "on" : ""}`} style={{ background: c.id }} title={c.name} onClick={() => set({ hairColor: c.id })} />
            ))}
          </div>
          {a.sex === "m" && (
            <>
              <label className="opt-label">Beard</label>
              {chips(BEARD_STYLES, a.beard, (beard) => set({ beard }))}
            </>
          )}
          <label className="opt-label">Scars, tattoos and paint</label>
          <div className="chips">
            {MARKS.map((m) => (
              <button key={m.id} className={`chip ${a.marks.includes(m.id) ? "on" : ""}`} onClick={() => toggleMark(m.id)}>{m.name}</button>
            ))}
          </div>
          <label className="opt-label">Uniform</label>
          <div className="uniforms">
            {UNIFORMS.map((u) => (
              <button key={u.id} className={`chip uni ${a.uniform === u.id ? "on" : ""}`} onClick={() => set({ uniform: u.id })}>
                <b>{u.name}</b>
                <span className="muted small">{u.blurb}</span>
              </button>
            ))}
          </div>
          <label className="opt-label">Helmet (always open-faced)</label>
          {chips(HELMETS, a.helmet, (helmet) => set({ helmet }))}
          <div className="champ-actions">
            <button className="primary" onClick={() => onSave(a)}>Save</button>
            <button className="ghost" onClick={onClose}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
