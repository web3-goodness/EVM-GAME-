// Modern Warfare practice, Stage 3a: the command map. A top-down tactical view of the real battle rules, for playing
// and testing them; the 3D battlefield (Stage 3b) will draw the same battle. You are blue (left), the computer red.
//
// Mouse: left-click a unit to select its squad, drag a box to select several, double-click for every squad of that
// kind; right-click the ground to move (on an enemy: attack). Keys: A attack-move, M move, D defend, P patrol,
// F follow, T fire at (artillery), H hold, R retreat, G regroup, B return to base, Ctrl+1–9 set a group, 1–9 pick it,
// wheel to zoom, drag with the right or middle button to pan, Space to pause.

import { Spoils } from "../Spoils";
import { FullscreenToggle } from "../FullscreenToggle";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BASE_INCOME, POINT_INCOME, FIELD_X, FIELD_Z, FORESTS, HOUSES, KINDS, LIMITS, MATCH_TICKS, STRUCTS, UNIT_KINDS, WAR_HZ, type Ent, type OrderSpec, type Squad, type StructKind, type UnitKind, type War,
} from "../../game/war";
import { WAR_LEVELS, type WarLevel } from "../../game/warAI";
import { LocalWarSession } from "../../game/warSession";
import type { RemoteWarSession } from "../../game/warRemote";
import { battleQualityLevel, quality } from "../../three/quality";
import type { WarView } from "../../three/war/WarView";

type Mode = null | "attackMove" | "move" | "defend" | "patrol" | "follow" | "fireAt";
// D defends where the troops stand (no aiming needed), handled with the other one-key orders
const MODE_KEYS: Record<string, Mode> = { KeyA: "attackMove", KeyM: "move", KeyP: "patrol", KeyF: "follow", KeyT: "fireAt" };
const SIDE_COL = ["#4f8fe8", "#e0524a"];
const SIDE_DARK = ["#244a80", "#7a2622"];
const showStats = typeof location !== "undefined" && new URLSearchParams(location.search).has("stats");
const TUT_KEY = "empire-wars:war-tutorial-done";
const LEVEL_TITLE: Record<WarLevel, string> = { easy: "Easy", medium: "Medium", hard: "Hard", perfect: "Perfect" };

interface Fx {
  kind: "tracer" | "boom" | "shell" | "die";
  x: number;
  z: number;
  x2?: number;
  z2?: number;
  r?: number;
  t0: number;
  life: number;
  col?: string;
  land?: number;
}

export function WarPractice({
  level: startLevel = "medium", onExit, autopilot, speed = 1, seed, view: viewMode = "3d", live,
}: {
  level?: WarLevel; onExit?: () => void; autopilot?: WarLevel; speed?: number; seed?: number; view?: "3d" | "map";
  /** a live battle against another player, run by the server (no computer commander, no pausing) */
  live?: RemoteWarSession;
}) {
  // which side is mine: always 0 in practice; in a live battle the server seats us
  const ME = live ? live.me : 0;
  const FOE = (1 - ME) as 0 | 1;
  const is3d = viewMode === "3d";
  const [level, setLevel] = useState<WarLevel>(startLevel);
  const [round, setRound] = useState(0);
  const session = useMemo((): LocalWarSession | RemoteWarSession => {
    if (live) return live;
    const s = new LocalWarSession(level, seed !== undefined ? seed + round : undefined, { autopilot });
    s.speed = speed;
    return s;
  }, [level, round, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const canvas = useRef<HTMLCanvasElement>(null);
  /** the 3D battlefield (in 3D mode the canvas above is the minimap) */
  const host = useRef<HTMLDivElement>(null);
  const view3d = useRef<WarView | null>(null);
  const boxEl = useRef<HTMLDivElement>(null);
  const held = useRef<Set<string>>(new Set());
  const [stats, setStats] = useState("");
  const [, redraw] = useState(0);
  const sel = useRef<Set<number>>(new Set());
  const groups = useRef<Map<number, number[]>>(new Map());
  const mode = useRef<Mode>(null);
  const [modeShown, setModeShown] = useState<Mode>(null);
  const cam = useRef({ x: 0, z: 0, scale: 0.05 });
  const fx = useRef<Fx[]>([]);
  const drag = useRef<{ x0: number; y0: number; x: number; y: number; button: number; panX: number; panZ: number; touch?: boolean } | null>(null);
  const markers = useRef<{ x: number; z: number; t0: number; col: string }[]>([]);
  /** the last order given (the tutorial watches it) */
  const lastOrder = useRef<string>("");
  /** touch: the fingers on the battlefield, for pinch zoom */
  const touches = useRef<Map<number, { x: number; y: number }>>(new Map());
  const [moreOrders, setMoreOrders] = useState(false);
  const [tut, setTut] = useState<number>(() => (localStorage.getItem(TUT_KEY) ? -1 : 0));

  // expose for scripted tests
  useEffect(() => {
    (window as unknown as { __war: unknown }).__war = { session, sel: sel.current, cam: cam.current, view: () => view3d.current };
  }, [session]);

  // ---------------------------------------------------------------- drawing loop
  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext("2d")!;
    let raf = 0;
    let last = performance.now();
    let panelAt = 0;
    let cancelled = false;
    const fit = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = r.width * dpr;
      cv.height = r.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cam.current.scale = Math.min(r.width / (FIELD_X * 2.05), r.height / (FIELD_Z * 2.1));
      if (is3d) cam.current.x = cam.current.z = 0;
      view3d.current?.resize();
    };
    if (is3d)
      // the 3D engine loads only when a battle opens
      import("../../three/war/WarView").then(({ WarView }) => {
        if (cancelled || !host.current) return;
        view3d.current = new WarView(host.current, session.war, quality(battleQualityLevel()));
        fit();
        if (ME === 1) {
          // seated on the east: look at the battle from our own base
          const hq = session.war.structure(1, "hq");
          view3d.current.rotate(Math.PI);
          if (hq) view3d.current.focus(hq.x, hq.z);
        }
      });
    fit();
    window.addEventListener("resize", fit);
    const loop = (now: number) => {
      const dt = now - last;
      last = now;
      const { sub, events } = session.frame(dt);
      const v = view3d.current;
      if (v) {
        const h = held.current;
        const f = (h.has("ArrowUp") ? 1 : 0) - (h.has("ArrowDown") ? 1 : 0);
        const rgt = (h.has("ArrowRight") ? 1 : 0) - (h.has("ArrowLeft") ? 1 : 0);
        if (f || rgt) v.nudge(f, rgt, dt / 1000);
        if (h.has("KeyQ")) v.rotate(-1.6 * (dt / 1000));
        if (h.has("KeyE")) v.rotate(1.6 * (dt / 1000));
        v.frame(dt / 1000, sub, events, session.prevX, session.prevZ, sel.current, session.paused);
      }
      for (const ev of events) {
        if (ev.e === "shot")
          fx.current.push({ kind: "tracer", x: ev.x, z: ev.z, x2: ev.x2, z2: ev.z2, t0: now, life: ev.w === "cannon" || ev.w === "rocket" ? 260 : 120, col: ev.w === "rocket" ? "#ffb347" : ev.w === "cannon" ? "#ffe08a" : "#fff3c4" });
        else if (ev.e === "boom" && ev.r > 0) fx.current.push({ kind: "boom", x: ev.x, z: ev.z, r: ev.r, t0: now, life: ev.big ? 900 : 500 });
        else if (ev.e === "shell") fx.current.push({ kind: "shell", x: ev.x, z: ev.z, t0: now, life: ((ev.land - session.war.tick) * 1000) / WAR_HZ + 100, land: ev.land });
        else if (ev.e === "die") fx.current.push({ kind: "die", x: ev.x, z: ev.z, t0: now, life: 1600, col: SIDE_COL[ev.side] });
      }
      if (fx.current.length > 900) fx.current.splice(0, fx.current.length - 900);
      draw(ctx, cv, sub, now);
      if (now - panelAt > 200) {
        panelAt = now;
        if (v && showStats) {
          const st = v.stats();
          setStats(`${st.fps} fps · ${st.level} · ${st.res}% res · ${st.calls} draw calls · ${Math.round(st.triangles / 1000)}k triangles · ${st.particles} particles · ${st.heroes} detailed soldiers · ${session.war.ents.filter((e) => e.alive && e.cls !== "struct").length} units`);
        }
        for (const id of [...sel.current]) if (!session.war.squads.has(id)) sel.current.delete(id);
        redraw((n) => n + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
      view3d.current?.dispose();
      view3d.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const toScreen = (x: number, z: number, cv: HTMLCanvasElement): [number, number] => {
    const r = cv.getBoundingClientRect();
    const c = cam.current;
    return [r.width / 2 + (x - c.x) * c.scale, r.height / 2 + (z - c.z) * c.scale];
  };
  const toWorld = (sx: number, sy: number): [number, number] => {
    if (view3d.current) return view3d.current.pick(sx, sy) ?? [0, 0];
    const cv = canvas.current!;
    const r = cv.getBoundingClientRect();
    const c = cam.current;
    return [c.x + (sx - r.left - r.width / 2) / c.scale, c.z + (sy - r.top - r.height / 2) / c.scale];
  };

  function draw(ctx: CanvasRenderingContext2D, cv: HTMLCanvasElement, sub: number, now: number) {
    const w = session.war;
    const r = cv.getBoundingClientRect();
    const k = cam.current.scale;
    const S = (x: number, z: number) => toScreen(x, z, cv);
    ctx.fillStyle = "#1b2416";
    ctx.fillRect(0, 0, r.width, r.height);
    // the field
    const [fx0, fz0] = S(-FIELD_X, -FIELD_Z);
    const grad = ctx.createLinearGradient(fx0, 0, fx0 + FIELD_X * 2 * k, 0);
    grad.addColorStop(0, "#4b5a33");
    grad.addColorStop(0.5, "#5b6a3c");
    grad.addColorStop(1, "#4b5a33");
    ctx.fillStyle = grad;
    ctx.fillRect(fx0, fz0, FIELD_X * 2 * k, FIELD_Z * 2 * k);
    // a road through the middle
    ctx.strokeStyle = "rgba(150,130,95,0.55)";
    ctx.lineWidth = 420 * k;
    ctx.beginPath();
    ctx.moveTo(...S(-11500, 0));
    ctx.lineTo(...S(11500, 0));
    ctx.moveTo(...S(0, -7600));
    ctx.lineTo(...S(0, 7600));
    ctx.stroke();
    // base areas
    for (const s of [0, 1]) {
      const [bx, bz] = S(s === 0 ? -11500 : 11500, 0);
      ctx.fillStyle = s === 0 ? "rgba(79,143,232,0.07)" : "rgba(224,82,74,0.07)";
      ctx.beginPath();
      ctx.arc(bx, bz, 4500 * k, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const f of FORESTS) {
      const [x, z] = S(f.x, f.z);
      ctx.fillStyle = "#2f4222";
      ctx.beginPath();
      ctx.arc(x, z, f.r * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#3a5229";
      for (let i = 0; i < 14; i++) {
        const a = i * 2.4;
        const d = ((i * 37) % 10) / 10;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * f.r * k * d * 0.8, z + Math.sin(a) * f.r * k * d * 0.8, f.r * k * 0.18, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (const h of HOUSES) {
      const [x, z] = S(h.x, h.z);
      const s = h.r * k * 1.5;
      ctx.fillStyle = "#8d8374";
      ctx.fillRect(x - s / 2, z - s / 2, s, s);
      ctx.strokeStyle = "#5d554a";
      ctx.lineWidth = 1;
      ctx.strokeRect(x - s / 2, z - s / 2, s, s);
    }
    // capture points
    w.points.forEach((p, i) => {
      const [x, z] = S(p.x, p.z);
      ctx.strokeStyle = p.owner === -1 ? "rgba(230,230,210,0.6)" : SIDE_COL[p.owner];
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(x, z, p.r * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const prog = p.progress / 300;
      if (prog !== 0) {
        ctx.strokeStyle = SIDE_COL[prog > 0 ? 0 : 1];
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(x, z, p.r * k + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.abs(prog));
        ctx.stroke();
      }
      ctx.fillStyle = "#f2eee0";
      ctx.font = "600 12px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(["Centre", "North", "South"][i], x, z - p.r * k - 8);
    });
    // buildings
    for (const e of w.ents) {
      if (e.cls !== "struct") continue;
      const [x, z] = S(e.x, e.z);
      const s = e.radius * k * 1.6;
      ctx.fillStyle = e.alive ? SIDE_DARK[e.side] : "#2a2a2a";
      ctx.strokeStyle = e.alive ? SIDE_COL[e.side] : "#555";
      ctx.lineWidth = 2;
      if (e.kind === "bunker") {
        ctx.beginPath();
        ctx.arc(x, z, s / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(x - s / 2, z - s / 2, s, s);
        ctx.strokeRect(x - s / 2, z - s / 2, s, s);
      }
      ctx.fillStyle = "#f4f1e6";
      ctx.font = "700 11px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(({ hq: "HQ", barracks: "BRK", depot: "DEP", bunker: "B" } as Record<StructKind, string>)[e.kind as StructKind], x, z + 4);
      if (e.alive) bar(ctx, x - s / 2, z + s / 2 + 3, s, e.hp / e.maxHp, SIDE_COL[e.side]);
    }
    // squads: order lines for yours that are selected
    for (const id of sel.current) {
      const s = w.squads.get(id);
      if (!s) continue;
      const [cx, cz] = w.centroid(s);
      const goal = s.order.t === "attack" ? w.ent(s.order.target) : null;
      const [gx, gz] = goal ? [goal.x, goal.z] : s.order.t === "fireAt" ? [s.order.x, s.order.z] : [s.goalX, s.goalZ];
      ctx.strokeStyle = s.order.t === "attack" || s.order.t === "fireAt" ? "rgba(255,120,100,0.8)" : s.order.t === "move" || s.order.t === "retreat" ? "rgba(120,220,140,0.8)" : "rgba(255,220,120,0.7)";
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(...S(cx, cz));
      ctx.lineTo(...S(gx, gz));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // units
    const px = session.prevX;
    const pz = session.prevZ;
    for (const e of w.ents) {
      if (!e.alive || e.cls === "struct") continue;
      const ix = px[e.id - 1] !== undefined ? px[e.id - 1] + (e.x - px[e.id - 1]) * sub : e.x;
      const iz = pz[e.id - 1] !== undefined ? pz[e.id - 1] + (e.z - pz[e.id - 1]) * sub : e.z;
      const [x, z] = S(ix, iz);
      const picked = sel.current.has(e.squad);
      if (e.cls === "inf") {
        const rad = Math.max(2.2, 55 * k);
        ctx.fillStyle = e.sup > 0.6 ? SIDE_DARK[e.side] : SIDE_COL[e.side];
        ctx.beginPath();
        ctx.arc(x, z, rad, 0, Math.PI * 2);
        ctx.fill();
        if (e.kind === "at") {
          ctx.strokeStyle = "#ffd27a";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        if (picked) {
          ctx.strokeStyle = "#9cff9c";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(x, z, rad + 2.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        const len = (e.kind === "mbt" ? 520 : e.kind === "light" ? 420 : 460) * k;
        const wid = (e.kind === "mbt" ? 300 : e.kind === "light" ? 240 : 260) * k;
        ctx.save();
        ctx.translate(x, z);
        // hull (forward is +z in the world, which is down on screen when yaw = 0)
        ctx.rotate(-e.yaw);
        ctx.fillStyle = SIDE_COL[e.side];
        ctx.strokeStyle = picked ? "#9cff9c" : SIDE_DARK[e.side];
        ctx.lineWidth = picked ? 2 : 1.2;
        ctx.fillRect(-wid / 2, -len / 2, wid, len);
        ctx.strokeRect(-wid / 2, -len / 2, wid, len);
        ctx.restore();
        ctx.save();
        ctx.translate(x, z);
        ctx.rotate(-e.tyaw);
        ctx.fillStyle = SIDE_DARK[e.side];
        if (e.kind !== "arty") {
          ctx.beginPath();
          ctx.arc(0, 0, wid * 0.32, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = "#1a1a1a";
        ctx.lineWidth = Math.max(1.5, (e.kind === "arty" ? 60 : 45) * k);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, len * (e.kind === "arty" ? 0.95 : 0.75));
        ctx.stroke();
        ctx.restore();
        if (e.hp < e.maxHp) bar(ctx, x - wid / 2, z + len / 2 + 2, wid, e.hp / e.maxHp, SIDE_COL[e.side]);
      }
    }
    // effects
    fx.current = fx.current.filter((f) => now - f.t0 < f.life);
    for (const f of fx.current) {
      const a = 1 - (now - f.t0) / f.life;
      const [x, z] = S(f.x, f.z);
      if (f.kind === "tracer") {
        ctx.strokeStyle = f.col!;
        ctx.globalAlpha = a;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, z);
        ctx.lineTo(...S(f.x2!, f.z2!));
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (f.kind === "boom") {
        const g = ctx.createRadialGradient(x, z, 0, x, z, f.r! * k * (1.2 - a * 0.4));
        g.addColorStop(0, `rgba(255,220,140,${0.85 * a})`);
        g.addColorStop(0.5, `rgba(230,110,40,${0.6 * a})`);
        g.addColorStop(1, "rgba(60,40,30,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, z, f.r! * k * (1.2 - a * 0.4), 0, Math.PI * 2);
        ctx.fill();
      } else if (f.kind === "shell") {
        // where an artillery shell will come down
        ctx.strokeStyle = `rgba(255,90,60,${0.4 + 0.5 * (1 - a)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, z, 700 * k * (0.4 + a * 0.6), 0, Math.PI * 2);
        ctx.stroke();
      } else if (f.kind === "die") {
        ctx.strokeStyle = f.col!;
        ctx.globalAlpha = a * 0.8;
        ctx.lineWidth = 1;
        const s = 3;
        ctx.beginPath();
        ctx.moveTo(x - s, z - s);
        ctx.lineTo(x + s, z + s);
        ctx.moveTo(x + s, z - s);
        ctx.lineTo(x - s, z + s);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    // order markers
    markers.current = markers.current.filter((m) => now - m.t0 < 700);
    for (const m of markers.current) {
      const [x, z] = S(m.x, m.z);
      const a = 1 - (now - m.t0) / 700;
      ctx.strokeStyle = m.col;
      ctx.globalAlpha = a;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, z, 6 + (1 - a) * 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // in 3D: what the camera sees, on the minimap
    const v = view3d.current;
    if (v) {
      const fp = v.footprint();
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      fp.forEach(([x, z], i) => (i ? ctx.lineTo(...S(x, z)) : ctx.moveTo(...S(x, z))));
      ctx.closePath();
      ctx.stroke();
    }
    // selection box
    const d = drag.current;
    if (!v && d && d.button === 0 && (Math.abs(d.x - d.x0) > 4 || Math.abs(d.y - d.y0) > 4)) {
      const rr = canvas.current!.getBoundingClientRect();
      ctx.strokeStyle = "#9cff9c";
      ctx.fillStyle = "rgba(156,255,156,0.08)";
      ctx.lineWidth = 1;
      const x = Math.min(d.x0, d.x) - rr.left;
      const y = Math.min(d.y0, d.y) - rr.top;
      ctx.fillRect(x, y, Math.abs(d.x - d.x0), Math.abs(d.y - d.y0));
      ctx.strokeRect(x, y, Math.abs(d.x - d.x0), Math.abs(d.y - d.y0));
    }
  }

  // ---------------------------------------------------------------- input
  const squadAt = (wx: number, wz: number, side: 0 | 1, sx?: number, sy?: number): Ent | null => {
    const v = view3d.current;
    if (v && sx !== undefined && sy !== undefined) {
      // nearest unit to the cursor on screen
      let best3: Ent | null = null;
      let bd3 = 22 * 22;
      for (const e of session.war.ents) {
        if (!e.alive || e.side !== side) continue;
        const p = v.project(e.x, e.z, e.cls === "inf" ? 1 : e.cls === "struct" ? 3 : 1.6);
        if (!p) continue;
        const d = (p[0] - sx) ** 2 + (p[1] - sy) ** 2;
        if (d < bd3) {
          bd3 = d;
          best3 = e;
        }
      }
      return best3;
    }
    let best: Ent | null = null;
    let bd = (14 / cam.current.scale) ** 2;
    for (const e of session.war.ents) {
      if (!e.alive || e.side !== side) continue;
      const d = (e.x - wx) ** 2 + (e.z - wz) ** 2 - (e.radius * 1.3) ** 2;
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  };
  const order = (o: OrderSpec, x?: number, z?: number, col = "#9cff9c") => {
    const ids = [...sel.current];
    if (!ids.length) return;
    session.send({ c: "order", squads: ids, o });
    lastOrder.current = o.t;
    if (x !== undefined && z !== undefined) {
      markers.current.push({ x, z, t0: performance.now(), col });
      view3d.current?.marker(x, z, col);
    }
  };
  const setMode = (m: Mode) => {
    mode.current = m;
    setModeShown(m);
  };
  const lastClick = useRef({ t: 0, kind: "" });

  const onDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size >= 2) {
        drag.current = null; // two fingers: pinch, not a tap or a pan
        return;
      }
    }
    drag.current = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, button: e.button, panX: cam.current.x, panZ: cam.current.z, touch: e.pointerType === "touch" };
  };
  const onMove = (e: React.PointerEvent) => {
    const v = view3d.current;
    const tp = touches.current;
    if (e.pointerType === "touch" && tp.has(e.pointerId)) {
      if (tp.size >= 2 && v) {
        const [a, b] = [...tp.values()];
        const before = Math.hypot(a.x - b.x, a.y - b.y);
        tp.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [a2, b2] = [...tp.values()];
        const after = Math.hypot(a2.x - b2.x, a2.y - b2.y);
        if (before > 10 && after > 10) v.zoomAt((a2.x + b2.x) / 2, (a2.y + b2.y) / 2, before / after);
        return;
      }
      tp.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const d = drag.current;
    if (!d) return;
    if (v && d.touch) {
      // one finger: drag pans the battlefield
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      if (Math.hypot(d.x - d.x0, d.y - d.y0) > 10) v.pan(dx, dy);
      return;
    }
    if (v) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      const far = Math.hypot(d.x - d.x0, d.y - d.y0) > 6;
      if (d.button === 1 || (d.button === 2 && e.altKey)) v.rotate(dx * 0.006);
      else if (d.button === 2 && far) v.pan(dx, dy);
      const b = boxEl.current;
      if (b) {
        const show = d.button === 0 && far && !mode.current;
        b.style.display = show ? "block" : "none";
        if (show) {
          const r = host.current!.getBoundingClientRect();
          Object.assign(b.style, { left: `${Math.min(d.x0, d.x) - r.left}px`, top: `${Math.min(d.y0, d.y) - r.top}px`, width: `${Math.abs(d.x - d.x0)}px`, height: `${Math.abs(d.y - d.y0)}px` });
        }
      }
      return;
    }
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.button === 1 || (d.button === 2 && Math.hypot(d.x - d.x0, d.y - d.y0) > 6)) {
      cam.current.x = d.panX - (d.x - d.x0) / cam.current.scale;
      cam.current.z = d.panZ - (d.y - d.y0) / cam.current.scale;
    }
  };
  const onUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    const d = drag.current;
    drag.current = null;
    if (boxEl.current) boxEl.current.style.display = "none";
    if (!d) return;
    const moved = Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > (d.touch ? 10 : 6);
    if (d.touch && moved) return; // that was a pan
    const [wx, wz] = toWorld(e.clientX, e.clientY);
    const w = session.war;
    const v3 = view3d.current;
    // touch, troops selected, no command picked: a tap on an enemy attacks it, a tap on open ground moves there
    if (d.touch && !mode.current && sel.current.size && !squadAt(wx, wz, ME, e.clientX, e.clientY)) d.button = 2;
    if (d.button === 2 && !moved) {
      // right-click: attack an enemy under the cursor, else move there
      const foe = squadAt(wx, wz, FOE, e.clientX, e.clientY);
      if (foe) order({ t: "attack", target: foe.id }, foe.x, foe.z, "#ff7a6a");
      else order({ t: "move", x: wx, z: wz, stand: true }, wx, wz);
      setMode(null);
      return;
    }
    if (d.button !== 0) return;
    if (mode.current && !moved) {
      const m = mode.current;
      if (m === "follow") {
        const lead = squadAt(wx, wz, ME, e.clientX, e.clientY);
        if (lead) order({ t: "follow", squad: lead.squad }, lead.x, lead.z);
      } else {
        const foe = m === "attackMove" ? squadAt(wx, wz, FOE, e.clientX, e.clientY) : null;
        if (foe) order({ t: "attack", target: foe.id }, foe.x, foe.z, "#ff7a6a");
        else order({ t: m, x: wx, z: wz, ...(m === "move" || m === "attackMove" ? { stand: true } : {}) } as OrderSpec, wx, wz, m === "fireAt" ? "#ff7a6a" : m === "attackMove" ? "#ffd27a" : "#9cff9c");
      }
      setMode(null);
      return;
    }
    const additive = e.shiftKey;
    if (!additive) sel.current.clear();
    if (moved && v3) {
      // box select on screen
      const [x0, x1] = [Math.min(d.x0, e.clientX), Math.max(d.x0, e.clientX)];
      const [y0, y1] = [Math.min(d.y0, e.clientY), Math.max(d.y0, e.clientY)];
      for (const u of w.ents) {
        if (!u.alive || u.side !== ME || u.cls === "struct") continue;
        const p = v3.project(u.x, u.z, 1);
        if (p && p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1) sel.current.add(u.squad);
      }
    } else if (moved) {
      const [ax, az] = toWorld(Math.min(d.x0, e.clientX), Math.min(d.y0, e.clientY));
      const [bx, bz] = toWorld(Math.max(d.x0, e.clientX), Math.max(d.y0, e.clientY));
      for (const u of w.ents) if (u.alive && u.side === ME && u.cls !== "struct" && u.x >= ax && u.x <= bx && u.z >= az && u.z <= bz) sel.current.add(u.squad);
    } else {
      const u = squadAt(wx, wz, ME, e.clientX, e.clientY);
      if (u && u.cls !== "struct") {
        const now = performance.now();
        if (now - lastClick.current.t < 350 && lastClick.current.kind === u.kind) {
          for (const s of w.squads.values()) if (s.side === ME && s.kind === u.kind) sel.current.add(s.id);
        } else sel.current.add(u.squad);
        lastClick.current = { t: now, kind: u.kind };
      }
    }
    redraw((n) => n + 1);
  };
  const onWheel = (e: React.WheelEvent) => {
    if (view3d.current) {
      view3d.current.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1 / 1.18 : 1.18);
      return;
    }
    const c = cam.current;
    const [wx, wz] = toWorld(e.clientX, e.clientY);
    const f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    c.scale = Math.min(0.6, Math.max(0.025, c.scale * f));
    const [nx, nz] = toWorld(e.clientX, e.clientY);
    c.x += wx - nx;
    c.z += wz - nz;
  };

  useEffect(() => {
    const up = (e: KeyboardEvent) => held.current.delete(e.code);
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (view3d.current && (e.code.startsWith("Arrow") || e.code === "KeyQ" || e.code === "KeyE")) {
        held.current.add(e.code);
        e.preventDefault();
        return;
      }
      if (view3d.current && e.code === "KeyC") {
        // centre on the selection
        const list = [...sel.current].map((id) => session.war.squads.get(id)).filter((q): q is Squad => !!q);
        if (list.length) {
          const c = list.map((q) => session.war.centroid(q));
          view3d.current.focus(c.reduce((a, b) => a + b[0], 0) / c.length, c.reduce((a, b) => a + b[1], 0) / c.length);
        }
        return;
      }
      const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (digit) {
        const n = Number(digit);
        if (e.ctrlKey || e.metaKey) {
          groups.current.set(n, [...sel.current]);
          e.preventDefault();
        } else {
          sel.current.clear();
          for (const id of groups.current.get(n) ?? []) if (session.war.squads.has(id)) sel.current.add(id);
        }
        redraw((x) => x + 1);
        return;
      }
      if (e.code === "Escape") setMode(null);
      else if (e.code === "Space") {
        session.paused = !session.paused;
        e.preventDefault();
      } else if (MODE_KEYS[e.code] !== undefined && sel.current.size) setMode(MODE_KEYS[e.code]);
      else if (e.code === "KeyH") order({ t: "hold" });
      else if (e.code === "KeyD" && sel.current.size) {
        const c = [...sel.current].map((id) => session.war.squads.get(id)).filter((q): q is Squad => !!q).map((q) => session.war.centroid(q));
        if (c.length) order({ t: "defend", x: c.reduce((a, b) => a + b[0], 0) / c.length, z: c.reduce((a, b) => a + b[1], 0) / c.length });
      }
      else if (e.code === "KeyR") order({ t: "retreat" });
      else if (e.code === "KeyG") order({ t: "regroup" });
      else if (e.code === "KeyB") order({ t: "return" });
      const pan = 1500;
      if (e.code === "ArrowLeft") cam.current.x -= pan;
      if (e.code === "ArrowRight") cam.current.x += pan;
      if (e.code === "ArrowUp") cam.current.z -= pan;
      if (e.code === "ArrowDown") cam.current.z += pan;
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const selectKind = (pred: (s: Squad) => boolean) => {
    sel.current.clear();
    for (const s of session.war.squads.values()) if (s.side === ME && pred(s)) sel.current.add(s.id);
    redraw((n) => n + 1);
  };

  // ---------------------------------------------------------------- panel
  const w = session.war;
  const me = w.cmd[ME];
  const u = w.usage(ME);
  const foeU = w.usage(FOE);
  const left = Math.max(0, w.ticks - w.tick) / WAR_HZ;
  const clock = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`;
  const hp = (side: 0 | 1, k: StructKind) => {
    const e = w.structure(side, k);
    return e ? e.hp / e.maxHp : 0;
  };
  const selected = [...sel.current].map((id) => w.squads.get(id)).filter((s): s is Squad => !!s);
  const income = (w.structure(ME, "hq") ? BASE_INCOME * WAR_HZ : 0) + w.points.filter((p) => p.owner === ME).length * POINT_INCOME * WAR_HZ;
  return (
    <div className={`war ${is3d ? "war-is3d" : ""}`}>
      {is3d ? (
        <>
          <div
            ref={host}
            className={`war-map war-3d ${modeShown ? "aiming" : ""}`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onWheel={onWheel}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div ref={boxEl} className="war-box" />
          </div>
          <canvas
            ref={canvas}
            className="war-minimap"
            onPointerDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const c = cam.current;
              view3d.current?.focus((e.clientX - r.left - r.width / 2) / c.scale, (e.clientY - r.top - r.height / 2) / c.scale);
            }}
          />
          <div className="war-camera">
            <button title="Rotate left (Q)" onClick={() => view3d.current?.rotate(-0.5)}>⟲</button>
            <button title="Zoom in (wheel)" onClick={() => { const v = view3d.current; if (v) { const r = host.current!.getBoundingClientRect(); v.zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.6); } }}>＋</button>
            <button title="Zoom out" onClick={() => { const v = view3d.current; if (v) { const r = host.current!.getBoundingClientRect(); v.zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.6); } }}>－</button>
            <button title="Rotate right (E)" onClick={() => view3d.current?.rotate(0.5)}>⟳</button>
            <button title="Whole battlefield" onClick={() => view3d.current?.focus(0, 0, 330)}>⌂</button>
          </div>
          {showStats && <div className="war-stats">{stats}</div>}
        </>
      ) : (
        <canvas
          ref={canvas}
          className={`war-map ${modeShown ? "aiming" : ""}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onWheel={onWheel}
          onContextMenu={(e) => e.preventDefault()}
        />
      )}
      <FullscreenToggle className="war-fullscreen" />
      <div className="war-top">
        <div className="war-hq blue">
          <b>Your HQ</b>
          <i style={{ width: `${hp(ME, "hq") * 100}%` }} />
        </div>
        <div className="war-clock">
          <span>{clock}</span>
          <small>
            Score {w.score(ME)} – {w.score(FOE)}
          </small>
        </div>
        <div className="war-hq red">
          <b>{live ? `Enemy HQ · ${live.opp.name}` : `Enemy HQ · ${LEVEL_TITLE[level]}`}</b>
          <i style={{ width: `${hp(FOE, "hq") * 100}%` }} />
        </div>
      </div>
      {live ? (
        <div className={`war-intent war-live ${live.opp.connected ? "" : "gone"}`} data-testid="opp-status">
          {live.opp.connected
            ? `● LIVE vs ${live.opp.name} · connected · you are ${ME === 0 ? "Blue (west)" : "Red (east)"}`
            : `● ${live.opp.name} disconnected · they have ${Math.max(0, Math.ceil((live.opp.graceUntil - Date.now()) / 1000))}s to return`}
          {live.desync && " · out of sync with the server"}
        </div>
      ) : (
        <div className="war-intent">Enemy commander: {session.ai.intent}</div>
      )}
      <aside className="war-panel">
        <div className="war-res">
          <div>
            <b>{Math.floor(me.funds)}</b>
            <span>Funds (+{income.toFixed(1)}/s)</span>
          </div>
          <div>
            <b>
              {u.supply}/{LIMITS.supply}
            </b>
            <span>Supply</span>
          </div>
          <div>
            <b>
              {u.infantry}/{LIMITS.infantry}
            </b>
            <span>Infantry</span>
          </div>
          <div>
            <b>
              {u.vehicles}/{LIMITS.vehicles}
            </b>
            <span>Vehicles</span>
          </div>
          <div>
            <b>
              {u.artillery}/{LIMITS.artillery}
            </b>
            <span>Artillery</span>
          </div>
        </div>
        <div className="war-foe muted small">
          Enemy: supply {foeU.supply}, {foeU.infantry} infantry, {foeU.vehicles} vehicles, {foeU.artillery} guns
        </div>
        <h4>Build</h4>
        <div className="war-build">
          {UNIT_KINDS.map((k) => {
            const d = KINDS[k];
            const no = w.canBuild(0, k);
            return (
              <button key={k} disabled={!!no} title={no ?? `${d.title}: ${d.cost} funds, ${d.supply} supply, ${d.build / WAR_HZ}s`} onClick={() => session.send({ c: "build", kind: k })}>
                <b>{d.title}</b>
                <span>
                  {d.cost} · {d.build / WAR_HZ}s{no ? ` · ${no}` : ""}
                </span>
              </button>
            );
          })}
        </div>
        {(["barracks", "depot"] as const).map((f) => (
          <div key={f} className="war-queue">
            <span className="muted small">{STRUCTS[f].title}</span>
            {me.queue[f].map((j, i) => (
              <span key={i} className="war-job" title={KINDS[j.kind].title}>
                {short(j.kind)}
                {i === 0 && <i style={{ width: `${(1 - j.left / KINDS[j.kind].build) * 100}%` }} />}
              </span>
            ))}
            {me.queue[f].length > 0 && (
              <button className="link small" onClick={() => session.send({ c: "cancel", at: f })}>
                cancel
              </button>
            )}
          </div>
        ))}
        <h4>Select troops</h4>
        <div className="war-sel">
          <button className="war-sel-all" onClick={() => selectKind(() => true)}>All army</button>
          <button onClick={() => selectKind((s) => KINDS[s.kind].cls === "inf")}>Infantry</button>
          <button onClick={() => selectKind((s) => KINDS[s.kind].cls === "veh")}>Tanks</button>
          <button onClick={() => selectKind((s) => s.kind === "arty")}>Artillery</button>
        </div>
        <div className="war-selected" data-testid="war-selected">
          {!selected.length && <p className="muted small">Nothing selected. Tap or click your troops, drag a box around them, or press All army.</p>}
          {selected.slice(0, 8).map((s) => {
            const alive = s.members.filter((id) => w.ents[id - 1].alive).length;
            const f = KINDS[s.kind].size > 1 ? alive / s.size : w.ents[s.members[0] - 1].hp / KINDS[s.kind].hp;
            return (
              <div key={s.id} className="war-squad">
                <span>
                  {KINDS[s.kind].title} <span className="muted">· {ORDER_NAME[s.order.t]}</span>
                </span>
                <i className="war-hpbar">
                  <b style={{ width: `${Math.round(f * 100)}%`, background: f > 0.5 ? "#6fd17a" : f > 0.25 ? "#e8b84a" : "#e0524a" }} />
                </i>
                <small>{KINDS[s.kind].size > 1 ? `${alive}/${s.size}` : `${Math.round(f * 100)}%`}</small>
              </div>
            );
          })}
          {selected.length > 8 && <div className="muted small">+{selected.length - 8} more squads</div>}
        </div>
        {session.lastReject && w.tick - session.lastReject.tick < 30 && <p className="war-reject">Refused: {session.lastReject.why}</p>}
        <p className="muted small war-help">
          Troops pick their own targets, fire, take cover and fight back. Right-click (or tap) ground to move, an enemy to attack. Wheel or
          pinch to zoom, right-drag or drag a finger to look around.{" "}
          <button className="link small" onClick={() => setTut(0)}>How to play</button>
        </p>
      </aside>
      {w.phase === "fight" && (
        <div className="war-cmdbar" data-testid="war-cmdbar">
          {selected.length ? (
            <>
              <span className="war-cmd-count">{selected.length} squad{selected.length > 1 ? "s" : ""}</span>
              <button className={`war-cmd ${modeShown === "move" ? "on" : ""}`} onClick={() => setMode(modeShown === "move" ? null : "move")} title="Then click where to go (M)">
                <b>MOVE</b>
                <small>then tap a place</small>
              </button>
              <button className={`war-cmd attack ${modeShown === "attackMove" ? "on" : ""}`} onClick={() => setMode(modeShown === "attackMove" ? null : "attackMove")} title="Then click an enemy, or an area to advance on fighting (A)">
                <b>ATTACK</b>
                <small>then tap enemy / area</small>
              </button>
              <button className="war-cmd" title="Stand here and see off anyone who comes near (D)" onClick={() => {
                const c = selected.map((q) => w.centroid(q));
                const x = c.reduce((a, b) => a + b[0], 0) / c.length;
                const z = c.reduce((a, b) => a + b[1], 0) / c.length;
                order({ t: "defend", x, z }, x, z, "#7ab8ff");
              }}>
                <b>DEFEND</b>
                <small>hold this ground</small>
              </button>
              <button className="war-cmd retreat" title="Fall back to base to recover (R)" onClick={() => order({ t: "retreat" })}>
                <b>RETREAT</b>
                <small>back to base</small>
              </button>
              <button className={`war-cmd more ${moreOrders ? "on" : ""}`} onClick={() => setMoreOrders((m) => !m)} title="Patrol, follow, fire at a spot, hold, regroup">
                <b>{moreOrders ? "▾" : "▸"}</b>
                <small>more</small>
              </button>
              {moreOrders && (
                <div className="war-more">
                  {(
                    [
                      ["patrol", "Patrol", "P"],
                      ["follow", "Follow", "F"],
                      ["fireAt", "Fire at spot", "T"],
                    ] as [Mode, string, string][]
                  ).map(([m, label, k]) => (
                    <button key={m} className={modeShown === m ? "on" : ""} onClick={() => setMode(modeShown === m ? null : m)}>
                      {label} <kbd>{k}</kbd>
                    </button>
                  ))}
                  {(
                    [
                      ["hold", "Hold fire position", "H"],
                      ["regroup", "Regroup", "G"],
                      ["return", "Return to base", "B"],
                    ] as [OrderSpec["t"], string, string][]
                  ).map(([t, label, k]) => (
                    <button key={t} onClick={() => order({ t } as OrderSpec)}>
                      {label} <kbd>{k}</kbd>
                    </button>
                  ))}
                </div>
              )}
              {modeShown && <span className="war-cmd-hint">{modeShown === "follow" ? "Tap a squad to follow" : "Now tap the battlefield"} · Esc cancels</span>}
            </>
          ) : (
            <span className="war-cmd-hint">Select troops to give orders: tap them, drag a box, or press <b>All army</b></span>
          )}
        </div>
      )}
      {w.phase === "fight" && <ArmyStrength w={w} me={ME} />}
      {tut >= 0 && w.phase === "fight" && (
        <Tutorial
          step={tut}
          done={{
            build: [...w.squads.values()].some((q) => q.side === ME) || w.cmd[ME].queue.barracks.length + w.cmd[ME].queue.depot.length > 0,
            select: selected.length > 0,
            move: lastOrder.current === "move",
            attack: lastOrder.current === "attackMove" || lastOrder.current === "attack",
          }}
          onStep={setTut}
          onClose={() => {
            localStorage.setItem(TUT_KEY, "1");
            setTut(-1);
          }}
        />
      )}
      {w.phase === "over" && w.result && (
        <div className="war-over">
          <div className="card">
            <div className="result-kicker">{live ? "Live battle over" : "Practice complete"}</div>
            <h1 className="screen-title">{w.result.winner === ME ? "Victory" : w.result.winner === FOE ? "Defeat" : "Draw"}</h1>
            <p className="result-sub">
              {w.result.reason === "hq" ? (w.result.winner === ME ? "Enemy HQ destroyed" : "Your HQ was destroyed") : w.result.reason === "time" ? "Time up: decided on score" : w.result.winner === ME ? "Your opponent surrendered or left" : "Surrender"} · {live ? `Live vs ${live.opp.name}` : LEVEL_TITLE[level]}
            </p>
            {live && <Spoils stake={live.stakes} settled={live.settled} />}
            <div className="result-main">
              <div className="tstat">
                <b>{w.result.score[ME]}</b>
                <span className="muted small">Your score</span>
              </div>
              <div className="tstat">
                <b>{w.result.score[FOE]}</b>
                <span className="muted small">Enemy score</span>
              </div>
              <div className="tstat">
                <b>{w.ents.filter((e) => e.side === FOE && !e.alive && e.cls !== "struct").length}</b>
                <span className="muted small">Enemy units destroyed</span>
              </div>
              <div className="tstat">
                <b>{w.ents.filter((e) => e.side === ME && !e.alive && e.cls !== "struct").length}</b>
                <span className="muted small">Units lost</span>
              </div>
            </div>
            <div className="duel-result-actions">
              {!live && (
              <button className="primary big" onClick={() => setRound((r) => r + 1)}>
                Play again
              </button>
              )}
              {!live && (
              <div className="seg">
                {WAR_LEVELS.map((lv) => (
                  <button key={lv} className={lv === level ? "on" : ""} onClick={() => setLevel(lv)}>
                    {LEVEL_TITLE[lv]}
                  </button>
                ))}
              </div>
              )}
              {onExit && (
                <button className={live ? "primary big" : "ghost wide"} onClick={onExit}>
                  Return to lobby
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {w.phase === "fight" && (
        <button className="war-surrender ghost" onClick={() => session.send({ c: "surrender" })}>
          Surrender
        </button>
      )}
      {onExit && w.phase !== "over" && (
        <button
          className="war-leave"
          onClick={() => {
            // a live battle you leave counts as surrendering it (after the first 45 s it costs resources)
            if (live && !window.confirm("Leave this live battle? Leaving counts as surrendering it.")) return;
            onExit();
          }}
          title={live ? "Leave the live battle (counts as surrender)" : "Leave this practice battle and go back"}
        >
          <span aria-hidden="true">←</span> Leave battle
        </button>
      )}
      {session.paused && <div className="war-paused">Paused · Space to continue</div>}
      <span hidden>{MATCH_TICKS}</span>
    </div>
  );
}

const ORDER_NAME: Record<string, string> = {
  hold: "holding", move: "moving", attackMove: "advancing", attack: "attacking", fireAt: "firing", defend: "defending", patrol: "patrolling",
  follow: "following", retreat: "retreating", regroup: "regrouping", return: "returning",
};
const short = (k: UnitKind) => ({ rifle: "RIF", at: "AT", light: "LT", mbt: "MBT", arty: "ART" })[k];

function bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, f: number, col: string) {
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(x, y, w, 3);
  ctx.fillStyle = f > 0.5 ? col : f > 0.25 ? "#e8b84a" : "#e0524a";
  ctx.fillRect(x, y, w * Math.max(0, f), 3);
}

/** both armies' fighting strength (what's left of what they paid for), as one tug-of-war bar */
function ArmyStrength({ w, me }: { w: War; me: 0 | 1 }) {
  const power = [0, 0];
  const men = [0, 0];
  const veh = [0, 0];
  for (const e of w.ents) {
    if (!e.alive || e.cls === "struct") continue;
    const d = KINDS[e.kind as UnitKind];
    power[e.side] += (d.cost / d.size) * (e.hp / e.maxHp);
    if (e.cls === "inf") men[e.side]++;
    else veh[e.side]++;
  }
  const foe = 1 - me;
  const total = power[me] + power[foe];
  const f = total > 0 ? power[me] / total : 0.5;
  return (
    <div className="war-strength" data-testid="war-strength" title="Army strength: what's left of each army, by what it cost">
      <span className="mine">
        You · {men[me]} soldiers · {veh[me]} vehicles
      </span>
      <i>
        <b style={{ width: `${Math.round(f * 100)}%` }} />
      </i>
      <span className="theirs">
        {men[foe]} soldiers · {veh[foe]} vehicles · Enemy
      </span>
    </div>
  );
}

const TUT_STEPS: { title: string; text: string; need?: "build" | "select" | "move" | "attack" }[] = [
  { title: "1 · Raise your army", text: "In BUILD on the right, press Rifle squad, Anti-armour team or a tank. New troops roll out of your base.", need: "build" },
  { title: "2 · Select troops", text: "Press All army, tap or click a unit, or drag a box around several. Selected troops get a ring.", need: "select" },
  { title: "3 · Move", text: "Press MOVE at the bottom, then tap a place on the battlefield. (Shortcut: right-click or tap the ground.)", need: "move" },
  { title: "4 · Attack", text: "Press ATTACK, then tap an enemy, or an area to advance on fighting everything in the way.", need: "attack" },
  {
    title: "5 · Defend and retreat",
    text: "DEFEND holds the ground your troops stand on. RETREAT pulls hurt troops back to base to recover. Your soldiers find targets, fire, take cover and fight back on their own. Take the capture points and destroy the enemy HQ to win.",
  },
];

/** a short, hands-on tutorial: each step moves on once the player has done it */
function Tutorial({ step, done, onStep, onClose }: { step: number; done: Record<string, boolean>; onStep: (n: number) => void; onClose: () => void }) {
  const st = TUT_STEPS[Math.min(step, TUT_STEPS.length - 1)];
  const ok = !st.need || done[st.need];
  const passed = !!st.need && !!done[st.need];
  useEffect(() => {
    if (passed) {
      const t = setTimeout(() => onStep(step + 1), 900);
      return () => clearTimeout(t);
    }
  }, [passed, step, onStep]);
  return (
    <div className="war-tut" data-testid="war-tutorial">
      <div className="war-tut-head">
        <b>{st.title}</b>
        <button className="link small" onClick={onClose}>
          Skip tutorial
        </button>
      </div>
      <p>{st.text}</p>
      {ok && st.need && <p className="war-tut-ok">✓ Done</p>}
      {!st.need && (
        <button className="primary" onClick={onClose}>
          Got it, let's fight
        </button>
      )}
    </div>
  );
}
