// Development-only previews (npm run dev): open http://localhost:5173/?preview=battle&biome=forest
// to jump straight into a commanded battle, or ?preview=crests for the house crests. Not included in builds.

import { DEFAULT_CONFIG } from "../game/rules";
import { TICK_HZ, type BattleSetup } from "../game/tactics";
import type { Biome } from "../three/environment";
import { CommandBattle } from "../ui/battle/CommandBattle";
import { AVATAR_IDS } from "../ui/account/avatars";
import { Crest, CREST_FIELD } from "../ui/account/Crest";
import { arsenalFor, BOT_STYLES, OPPONENTS, type BotLevel, type BotStyle, type WeaponId } from "../game/duel";
import { LocalDuelSession } from "../game/duelSession";
import { DuelArena } from "../ui/duel/DuelArena";
import { DuelHub } from "../ui/duel/DuelHub";
import { WarPractice } from "../ui/war/WarPractice";
import { ColonyView3D } from "../scene/ColonyView3D";
import { Building, type LiveColony } from "../game/rules";
import { WAR_LEVELS, type WarLevel } from "../game/warAI";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChampionStage } from "../three/duel/ChampionStage";
import { OPPONENT_LOOKS, loadAppearance } from "../three/duel/character";
import { crestPath } from "../ui/account/Crest";

export function Preview({ kind }: { kind: string }) {
  const q = new URLSearchParams(location.search);
  if (kind === "crests") {
    return (
      <div className="center-screen title-bg">
        <div className="card" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 24, padding: 32 }}>
          {AVATAR_IDS.map((id) => (
            <div key={id} style={{ display: "grid", justifyItems: "center", gap: 8 }}>
              <Crest id={id} size={120} />
              <div className="house-name">{CREST_FIELD[id].name}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (kind === "duel") return <DuelPreview weapon={(q.get("weapon") as WeaponId) || "sword"} rival={(q.get("rival") as WeaponId) || "axe"} bot={(q.get("bot") as BotLevel) || "medium"} style={BOT_STYLES.find((s) => s === q.get("opp")) ?? null} group={(q.get("opps") ?? "").split(",").filter((x): x is BotStyle => (BOT_STYLES as readonly string[]).includes(x))} />;
  if (kind === "champions") return <ChampionsPreview who={q.get("who") || "all"} face={q.get("face") === "1"} />;
  if (kind === "war") {
    // `/?preview=war&level=hard`; `&auto=medium` lets a computer commander play your side too, `&speed=4` fast-forwards
    const lv = (x: string | null) => ((WAR_LEVELS as string[]).includes(x ?? "") ? (x as WarLevel) : undefined);
    return <WarPractice level={lv(q.get("level")) ?? "medium"} autopilot={lv(q.get("auto"))} speed={Number(q.get("speed") || 1)} seed={q.get("seed") ? Number(q.get("seed")) : undefined} view={q.get("view") === "map" ? "map" : "3d"} />;
  }
  if (kind === "colony") return <ColonyPreview stage={q.get("stage") || "mid"} />;
  if (kind === "trooper") return <TrooperPreview />;
  if (kind === "duelhub") return <DuelHub me={{ name: "Commander Ayo", avatar: "lion" }} onExit={() => undefined} />;
  const biome = (q.get("biome") as Biome) || "grassland";
  const level = Number(q.get("level") || 2);
  return <BattlePreview biome={biome} level={level} />;
}

function BattlePreview({ biome, level }: { biome: Biome; level: number }) {
  const setup = useMemo<BattleSetup>(
    () => ({
      cfg: DEFAULT_CONFIG,
      levels: [level, Math.max(1, level - 1), Math.max(1, level - 1), Math.max(1, level - 1), Math.max(1, level - 1), level, level >= 3 ? level - 1 : 0, Math.max(1, level - 1)],
      army: level >= 3 ? [12, 10, 4, 2] : [10, 8, 0, 0],
      garrison: [3, 2, level >= 3 ? 1 : 0, 0],
      seed: 4242n,
      durationTicks: 120 * TICK_HZ,
    }),
    [level],
  );
  return (
    <div className="introwar">
      <CommandBattle setup={setup} biome={biome} attacker={{ name: "Commander Ayo", crest: "lion" }} defender={{ name: "Thornwatch", crest: "wolf" }} onEnd={(r) => console.log("battle result", r)} />
    </div>
  );
}

/**
 * `/?preview=duel&weapon=sword&rival=axe&bot=hard`, or `&opp=berserker` to fight one of the training opponents,
 * or `&opps=berserker,guardian,duelist` to fight a group of them (up to four).
 */
function DuelPreview({ weapon, rival, bot, style, group }: { weapon: WeaponId; rival: WeaponId; bot: BotLevel; style: BotStyle | null; group: BotStyle[] }) {
  const styles: BotStyle[] = group.length ? group.slice(0, 4) : style ? [style] : [];
  const session = useMemo(
    () =>
      styles.length
        ? new LocalDuelSession(
            { name: "Commander Ayo", arsenal: arsenalFor(weapon) },
            styles.map((st) => ({ name: OPPONENTS[st].name, arsenal: arsenalFor(OPPONENTS[st].weapon) })),
            bot,
            { seed: 11, styles },
          )
        : new LocalDuelSession({ name: "Commander Ayo", arsenal: arsenalFor(weapon) }, { name: "Ser Aldric", arsenal: arsenalFor(rival) }, bot, { seed: 11, style: "swordsman" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weapon, rival, bot, styles.join(",")],
  );
  return (
    <div className="introwar">
      <DuelArena
        session={session}
        label={`Training · ${bot}`}
        sides={[
          { name: "Commander Ayo", crest: "lion", level: 4, points: 760, arsenal: arsenalFor(weapon), look: { cloth: "#8a2f2a", steel: "bright" as const, build: 1, who: loadAppearance() } },
          ...(styles.length
            ? styles.map((st) => {
                const o = OPPONENTS[st];
                return { name: o.name, crest: o.crest, level: 20, arsenal: arsenalFor(o.weapon), title: o.title, look: { cloth: o.cloth, steel: o.steel, build: o.build, who: OPPONENT_LOOKS[st] } };
              })
            : [{ name: "Ser Aldric", crest: "wolf", level: 5, arsenal: arsenalFor(rival) }]),
        ]}
        onFinished={(f) => console.log("duel over", f.result)}
        onForfeit={() => session.forfeit()}
      />
    </div>
  );
}

/**
 * `/?preview=champions` lines up the training opponents (and you); `&who=berserker` shows one, `&face=1` frames the
 * face. Drag to turn, wheel to zoom. `window.__stage` is the stage, for scripted views.
 */
function ChampionsPreview({ who, face }: { who: string; face: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const styles = who === "all" ? BOT_STYLES : BOT_STYLES.filter((s) => s === who);
    const looks = styles.map((s) => ({
      look: { cloth: OPPONENTS[s].cloth, crest: crestPath(OPPONENTS[s].crest), steel: OPPONENTS[s].steel, build: OPPONENTS[s].build, who: OPPONENT_LOOKS[s] },
      weapon: OPPONENTS[s].weapon,
    }));
    if (who === "me") looks.push({ look: { cloth: "#8a6d2c", crest: crestPath("lion"), steel: "bright", build: 1, who: loadAppearance() }, weapon: "sword" });
    const stage = new ChampionStage(host.current, looks);
    if (face) stage.focusFace(true);
    (window as unknown as { __stage: ChampionStage }).__stage = stage;
    return () => stage.dispose();
  }, [who, face]);
  return <div ref={host} style={{ position: "fixed", inset: 0 }} />;
}

/** `/?preview=colony&stage=early|mid|late`: the 3D colony with a sample colony at that stage (no chain needed). */
function ColonyPreview({ stage }: { stage: string }) {
  // levels: TownHall, GoldMine, Farm, IronMine, Storage, Barracks, Tower, Wall
  const levels =
    stage === "early" ? [1, 1, 1, 0, 0, 1, 0, 0] : stage === "late" ? [8, 7, 7, 7, 7, 7, 7, 7] : [4, 3, 3, 2, 3, 4, 2, 3];
  const army = stage === "early" ? [6, 2, 0, 0] : stage === "late" ? [30, 20, 10, 4] : [14, 8, 3, 1];
  const now = Date.now() / 1000;
  const live: LiveColony = {
    levels, upgrading: true, upgradeTarget: stage === "early" ? Building.IronMine : Building.Storage, upgradeEndsAt: now + 240, upgradeTotal: 600,
    resources: [500, 500, 500], rate: [1, 1, 1], cap: [1000, 1000, 1000], army, queue: null, housingUsed: 0, armyCapacity: 60,
  };
  const [sel, setSel] = useState<Building | null>(null);
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <ColonyView3D live={live} selected={sel} look={{}} onSelect={setSel} />
      <div style={{ position: "absolute", left: 12, bottom: 12, color: "#fff", background: "rgba(0,0,0,.5)", padding: "4px 10px", borderRadius: 8, font: "13px Inter, sans-serif" }} data-testid="colony-sel">
        Selected: {sel === null ? "none" : Building[sel]}
      </div>
    </div>
  );
}

/**
 * `/?preview=trooper`: the close-up Modern Warfare soldiers in each pose (aim, walk, run, kneel, reload, hit, falling,
 * dead; rifle and anti-armour; both sides), for checking the models. `&near=1` frames them closely.
 */
function TrooperPreview() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stop = false;
    let cleanup = () => undefined as void;
    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const { makeTrooper } = await import("../three/war/trooper");
      if (stop || !host.current) return;
      const el = host.current;
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(2, devicePixelRatio));
      renderer.setSize(el.clientWidth, el.clientHeight);
      renderer.shadowMap.enabled = true;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      el.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color("#9fb4c8");
      scene.add(new THREE.HemisphereLight("#dfe8ff", "#5a5040", 1.4));
      const sun = new THREE.DirectionalLight("#fff4e0", 2.6);
      sun.position.set(4, 8, 6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
      scene.add(sun);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: "#6f7a4c", roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);
      const near = new URLSearchParams(location.search).get("near") === "1";
      const camera = new THREE.PerspectiveCamera(near ? 30 : 40, el.clientWidth / el.clientHeight, 0.05, 200);
      camera.position.set(0, near ? 1.6 : 2.4, near ? 4.2 : 9);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 1, 0);
      const poses = [
        { side: 0, kind: "rifle", label: "aim", st: {} },
        { side: 0, kind: "rifle", label: "walk", st: { moving: true, speed: 1.6 } },
        { side: 0, kind: "rifle", label: "run", st: { moving: true, speed: 3.6 } },
        { side: 0, kind: "rifle", label: "kneel", st: { crouch: true } },
        { side: 0, kind: "rifle", label: "reload", st: { reload: 0.7 } },
        { side: 0, kind: "at", label: "AT aim", st: {} },
        { side: 1, kind: "rifle", label: "red aim", st: {} },
        { side: 1, kind: "at", label: "red AT run", st: { moving: true, speed: 3.2 } },
        { side: 1, kind: "rifle", label: "dead", st: { alive: false, deadFor: 5 } },
      ] as const;
      const troops = poses.map((p, i) => {
        const t = makeTrooper(p.side, p.kind, i);
        t.root.position.set((i - (poses.length - 1) / 2) * 1.2, 0, 0);
        scene.add(t.root);
        return { t, p };
      });
      (window as unknown as { __troopers: unknown; __cam: unknown }).__troopers = troops;
      (window as unknown as { __cam: unknown }).__cam = { camera, controls, scene };
      let last = performance.now();
      let raf = 0;
      const loop = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        for (const { t, p } of troops) {
          const st = p.st as Record<string, unknown>;
          t.update({ alive: true, deadFor: 0, moving: false, speed: 0, aim: 0, crouch: false, reload: -1, shotAge: (now / 1000) % 1.4, hitAge: 9, fall: 1, ...st } as never, dt);
        }
        controls.update();
        renderer.render(scene, camera);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      cleanup = () => {
        cancelAnimationFrame(raf);
        renderer.dispose();
        el.removeChild(renderer.domElement);
      };
    })();
    return () => {
      stop = true;
      cleanup();
    };
  }, []);
  return <div ref={host} style={{ position: "fixed", inset: 0 }} />;
}
