import { useEffect, useRef, useState } from "react";
import type { Look } from "../game/cosmetics";
import { BUILDING_META } from "../game/meta";
import type { Building, LiveColony } from "../game/rules";
import { battleQualityLevel, quality } from "../three/quality";
import type { ColonyView3D as View } from "../three/colony/ColonyView3D";

interface Props {
  live: LiveColony | null;
  selected: Building | null;
  look: Look;
  onSelect: (b: Building | null) => void;
  /** house crest (SVG path) for the banners */
  crest?: string | null;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const showStats = typeof location !== "undefined" && new URLSearchParams(location.search).has("stats");

/** The colony in 3D. Same inputs as the 2D map (PhaserView), so the two can be swapped. */
export function ColonyView3D({ live, selected, look, onSelect, crest = null }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<View | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const liveRef = useRef(live);
  liveRef.current = live;
  const [tip, setTip] = useState<{ b: Building; x: number; y: number } | null>(null);
  const [stats, setStats] = useState("");
  const color = look.banner ? hex(look.banner.color) : "#a3322a";

  useEffect(() => {
    let dead = false;
    import("../three/colony/ColonyView3D").then(({ ColonyView3D }) => {
      if (dead || !host.current) return;
      const v = new ColonyView3D(host.current, { quality: quality(battleQualityLevel()), color, crest });
      v.onSelect = (b) => onSelectRef.current(b);
      v.onHover = (b, x, y) => {
        const r = host.current?.getBoundingClientRect();
        setTip(b === null || !r ? null : { b, x: x - r.left, y: y - r.top });
      };
      v.setLive(liveRef.current);
      view.current = v;
      (window as unknown as { __colony3d: View }).__colony3d = v;
    });
    return () => {
      dead = true;
      view.current?.dispose();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => view.current?.setLive(live), [live]);
  useEffect(() => view.current?.setSelected(selected), [selected]);
  useEffect(() => view.current?.setStyle(color, crest), [color, crest]);
  useEffect(() => {
    if (!showStats) return;
    const t = setInterval(() => {
      const s = view.current?.stats();
      if (s) setStats(`${s.fps} fps · ${s.level} · ${s.res}% res · ${s.calls} draw calls · ${Math.round(s.triangles / 1000)}k triangles`);
    }, 500);
    return () => clearInterval(t);
  }, []);

  const level = tip && live ? live.levels[tip.b] ?? 0 : 0;
  return (
    <div ref={host} className="colony3d-host">
      {tip && (
        <div className="colony3d-tip" style={{ left: tip.x + 14, top: tip.y + 12 }}>
          <b>{BUILDING_META[tip.b].name}</b>
          <span>{level > 0 ? `Level ${level}` : "Not built yet"}</span>
        </div>
      )}
      <div className="colony3d-camera">
        <button title="Whole town" onClick={() => view.current?.focus(null)}>⌂</button>
        <button title="Whole realm: villages, mines, castles and camps beyond the town" className="colony3d-realm-btn" onClick={() => view.current?.realmView()}>Realm</button>
        {selected !== null && (
          <button title="Look at the selected building" onClick={() => view.current?.focus(selected)}>◎</button>
        )}
      </div>
      {showStats && <div className="colony3d-stats">{stats}</div>}
    </div>
  );
}
