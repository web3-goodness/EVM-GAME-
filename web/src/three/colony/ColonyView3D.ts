// The colony in 3D: the player's own walled town, drawn from the same live colony state the 2D map uses (building
// levels, the running upgrade, the army). It only draws and reports clicks; construction, the economy and ownership
// stay where they are (the contracts and the React app).
//
// What you see: every building at its real level (timber and thatch -> stone and tiles -> castle stonework), staked
// plots for buildings not yet built, scaffolding round the one being built, the wall ring at the wall's level, a
// village of cottages, a well and market stalls, farmland, the river, forest and hills, and the army: spearmen
// drilling by the barracks, archers on watch, knights riding the ring road and catapults parked in the yard.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Building, Unit, type LiveColony } from "../../game/rules";
import { LAYOUT, WALL_R, WALL_SEGMENTS } from "../../game/tactics";
import { buildingModel, cottageModel, plotModel, scaffoldModel, stallModel, WallRing, wellModel, type BuildingModel, type HouseStyle } from "../buildings";
import { Effects } from "../effects";
import { Environment, type Biome } from "../environment";
import { rand, setMaxAnisotropy, WORLD_TIME } from "../kit";
import { treeAsset } from "../foliage";
import type { Quality } from "../quality";
import { createProceduralUnit, type TeamLook, type UnitAnimState, type UnitVisual } from "../soldiers";
import { fieldTexture, mergeStatic, Realm, REALM_HALF, type RealmSite } from "./realm";

const S = 0.01; // layout centimetres -> metres
const RING_ROAD = 23.5;

export interface ColonyViewOptions {
  quality: Quality;
  biome?: Biome;
  seed?: number;
  /** banner colour */
  color?: string;
  crest?: string | null;
}

interface Slot {
  b: Building;
  level: number;
  group: THREE.Group;
  model: BuildingModel | null;
  scaffold: THREE.Group | null;
  pos: THREE.Vector3;
  r: number;
  nextSmoke: number;
}

interface Walker {
  vis: UnitVisual;
  /** where it is along its path, 0..1 */
  t: number;
  speed: number;
  path: (t: number) => [number, number];
  /** stand still and drill instead of walking */
  drill?: { x: number; z: number; yaw: number; every: number; next: number };
  state: UnitAnimState;
}

/** how many of the army to show in town, by graphics level: spearmen, archers, knights, catapults */
const ARMY_SHOWN = { low: [4, 2, 1, 1], medium: [8, 4, 2, 2], high: [12, 6, 4, 3] } as const;

const idle = (): UnitAnimState => ({ moving: false, speed: 0, attackT: 99, hitT: 99, dead: false, deadT: 0, victory: false });

export class ColonyView3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private env: Environment;
  /** the land beyond the town: villages, mines, castles, camps, forests, roads (grows with the colony) */
  private realm: Realm;
  private labels: HTMLDivElement;
  private labelEls = new Map<string, HTMLButtonElement>();
  private labelTick = 0;
  private shadowAt = new THREE.Vector3();
  private fly: { from: THREE.Vector3; to: THREE.Vector3; camFrom: THREE.Vector3; camTo: THREE.Vector3; t: number } | null = null;
  private effects: Effects;
  private slots = new Map<Building, Slot>();
  private wall: WallRing | null = null;
  private wallMesh: THREE.Group | null = null;
  private wallLevel = -1;
  private live: LiveColony | null = null;
  private selected: Building | null = null;
  private hover: Building | null = null;
  private selRing: THREE.Mesh;
  private hoverRing: THREE.Mesh;
  private bar: { group: THREE.Group; fill: THREE.Mesh };
  private chimneys: { at: THREE.Vector3; next: number }[] = [];
  private walkers: Walker[] = [];
  private armyKey = "";
  private style: HouseStyle;
  private team: TeamLook;
  private ray = new THREE.Raycaster();
  private down: { x: number; y: number } | null = null;
  private raf = 0;
  private last = performance.now();
  private ro: ResizeObserver;
  private disposed = false;
  private frames = 0;
  private fpsT = 0;
  fps = 0;
  private shadowFrames = 0;
  private basePixelRatio = 1;
  private resScale = 1;
  private frameMs: number[] = [];
  private resT = 0;
  private goodSeconds = 0;
  /** a building was clicked (null: the ground) */
  onSelect: (b: Building | null) => void = () => undefined;
  /** the pointer is over a building (for a tooltip) */
  onHover: (b: Building | null, x: number, y: number) => void = () => undefined;

  constructor(
    private host: HTMLElement,
    private opts: ColonyViewOptions,
  ) {
    const q = opts.quality;
    this.style = { color: opts.color ?? "#a3322a", crest: opts.crest ?? null };
    this.team = { cloth: this.style.color, crest: this.style.crest };
    this.renderer = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(q.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = q.shadows > 0;
    this.renderer.shadowMap.type = q.level === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    // the town stands still, so its shadows are drawn once and again only when something changes (see dirty())
    this.renderer.shadowMap.autoUpdate = false;
    this.basePixelRatio = q.pixelRatio;
    setMaxAnisotropy(Math.min(q.level === "high" ? 8 : 4, this.renderer.capabilities.getMaxAnisotropy()));
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = "colony3d-canvas";

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 6000);
    this.camera.position.set(34, 36, 52);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 1, 2);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = 1.36;
    this.controls.minPolarAngle = 0.22;
    this.controls.minDistance = 6;
    // from a street-level look at the town out to the whole realm
    this.controls.maxDistance = 1150;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    // left-drag turns the view, right-drag moves it (like the 2D map's drag), wheel zooms
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

    // grass is the costliest part of the landscape on weak chips: thinner below High
    this.env = new Environment(opts.biome ?? "grassland", opts.seed ?? 7, q.level === "high" ? q : { ...q, grass: q.grass * 0.6 });
    this.scene.add(this.env.group);
    this.effects = new Effects(q.particles);
    this.scene.add(this.effects.group);
    this.buildVillage();
    this.realm = new Realm(this.env, opts.seed ?? 7, q);
    this.scene.add(this.realm.group);
    this.labels = document.createElement("div");
    this.labels.className = "colony3d-labels";
    host.appendChild(this.labels);

    const ringMat = (c: string, o: number) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false });
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(1, 1.07, 72).rotateX(-Math.PI / 2), ringMat("#f0cd6e", 0.95));
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(1, 1.04, 72).rotateX(-Math.PI / 2), ringMat("#ffffff", 0.55));
    this.selRing.visible = this.hoverRing.visible = false;
    this.selRing.renderOrder = this.hoverRing.renderOrder = 3;
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.42), ringMat("#14110d", 0.8));
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(3.84, 0.26).translate(1.92, 0, 0), new THREE.MeshBasicMaterial({ color: "#e0b45a", depthWrite: false }));
    fill.position.set(-1.92, 0, 0.01);
    const bar = new THREE.Group();
    bar.add(bg, fill);
    bar.visible = false;
    bar.renderOrder = 6;
    this.bar = { group: bar, fill };
    this.scene.add(this.selRing, this.hoverRing, bar);

    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerleave", () => this.setHover(null, 0, 0));
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.env.applySky(this.scene, this.renderer).catch(() => undefined).then(() => this.dirty(30));
    this.dirty(60);
    this.raf = requestAnimationFrame(this.frame);
  }

  // ---------------------------------------------------------------- the colony state

  setLive(live: LiveColony | null) {
    this.live = live;
    if (!live) return;
    for (const L of LAYOUT) this.syncBuilding(L.b, live.levels[L.b] ?? 0, L.x * S, L.z * S, L.r * S);
    const wl = live.levels[Building.Wall] ?? 0;
    if (wl !== this.wallLevel) {
      this.wallLevel = wl;
      if (this.wallMesh) this.scene.remove(this.wallMesh);
      this.wall = wl > 0 ? new WallRing(WALL_R * S, wl, WALL_SEGMENTS, this.opts.seed ?? 7) : null;
      this.wallMesh = this.wall ? mergeStatic(this.wall.group, this.opts.quality.shadows > 0) : null;
      if (this.wallMesh) {
        this.wallMesh.traverse((o) => (o.userData.building = Building.Wall));
        this.scene.add(this.wallMesh);
      }
      this.dirty();
    }
    this.syncScaffold();
    this.syncArmy(live.army);
    this.realm.setLevels(live.levels, this.style, this.team);
    this.dirty();
  }

  setSelected(b: Building | null) {
    this.selected = b;
    this.placeRing(this.selRing, b);
  }

  setStyle(color: string, crest: string | null = this.style.crest) {
    if (color === this.style.color && crest === this.style.crest) return;
    this.style = { color, crest };
    this.team = { cloth: color, crest };
    // rebuild what carries the colours
    for (const s of this.slots.values()) this.rebuild(s);
    if (this.live) this.realm.setLevels(this.live.levels, this.style, this.team);
    this.armyKey = "";
    if (this.live) this.syncArmy(this.live.army);
  }

  /** look at a building (or the whole town) */
  focus(b: Building | null) {
    const p = b === null ? new THREE.Vector3(0, 1, 2) : b === Building.Wall ? new THREE.Vector3(0, 1, -WALL_R * S) : this.slots.get(b)?.pos.clone().setY(1);
    if (!p) return;
    this.flyTo(p, b === null ? 70 : 26);
  }

  /** the realm's places, with what each needs and whether it is built */
  sites(): RealmSite[] {
    return this.realm.sites;
  }

  /** fly out to see the whole realm */
  realmView() {
    this.flyTo(new THREE.Vector3(0, 0, 60), 1050, 0.95);
  }

  /** fly to one of the realm's places */
  focusSite(id: string) {
    const s = this.realm.sites.find((x) => x.id === id);
    if (s) this.flyTo(new THREE.Vector3(s.x, this.realm.heightAt(s.x, s.z) + 1, s.z), s.r * 2.2 + 30, 0.62);
  }

  /** move the camera smoothly to look at a point from a distance (keeping the current heading) */
  private flyTo(p: THREE.Vector3, dist: number, pitch?: number) {
    const off = this.camera.position.clone().sub(this.controls.target);
    if (pitch !== undefined) {
      const yaw = Math.atan2(off.x, off.z);
      off.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    }
    off.setLength(dist);
    this.fly = { from: this.controls.target.clone(), to: p.clone(), camFrom: this.camera.position.clone(), camTo: p.clone().add(off), t: 0 };
  }

  private syncBuilding(b: Building, level: number, x: number, z: number, r: number) {
    let s = this.slots.get(b);
    if (!s) {
      const group = new THREE.Group();
      group.position.set(x, this.env.ground.heightAt(x, z), z);
      // the town hall's doors face the south road, everything else faces the middle of the town
      group.rotation.y = b === Building.TownHall ? -Math.PI / 2 : Math.atan2(-x, -z) - Math.PI / 2;
      this.scene.add(group);
      s = { b, level: -1, group, model: null, scaffold: null, pos: new THREE.Vector3(x, 0, z), r, nextSmoke: 0 };
      this.slots.set(b, s);
    }
    if (s.level === level) return;
    s.level = level;
    this.rebuild(s);
  }

  /** redraw the shadow map for the next few frames (textures may still be arriving) */
  private dirty(frames = 3) {
    this.shadowFrames = Math.max(this.shadowFrames, frames);
  }

  private rebuild(s: Slot) {
    this.dirty();
    s.group.clear();
    s.model = null;
    if (s.level <= 0) s.group.add(plotModel(s.r));
    else {
      s.model = buildingModel(s.b, s.level, this.style, (this.opts.seed ?? 7) + s.b);
      s.group.add(s.model.group);
    }
    if (s.scaffold) s.group.add(s.scaffold);
    s.group.traverse((o) => {
      o.userData.building = s.b;
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = this.opts.quality.shadows > 0;
        m.receiveShadow = true;
      }
    });
  }

  private syncScaffold() {
    const live = this.live!;
    for (const s of this.slots.values()) {
      const want = live.upgrading && live.upgradeTarget === s.b;
      if (want && !s.scaffold) {
        const h = s.model ? Math.min(14, s.model.height * 0.85) : 4;
        s.scaffold = scaffoldModel(s.r * 0.85, h);
        s.scaffold.traverse((o) => (o.userData.building = s.b));
        s.group.add(s.scaffold);
        this.dirty();
      } else if (!want && s.scaffold) {
        s.group.remove(s.scaffold);
        s.scaffold = null;
        this.dirty();
      }
    }
  }

  // ---------------------------------------------------------------- the village and the people

  private buildVillage() {
    const r = rand((this.opts.seed ?? 7) * 17 + 5);
    const tier = 1 as 0 | 1 | 2;
    const taken = LAYOUT.map((L) => ({ x: L.x * S, z: L.z * S, r: L.r * S + 1.8 }));
    const free = (x: number, z: number, rad: number) =>
      taken.every((t) => Math.hypot(t.x - x, t.z - z) > t.r + rad) &&
      Math.abs(x - Math.sin(z * 0.05) * 3) > 3.4 + rad && // the south road through the gate
      Math.abs(z - Math.sin(x * 0.06) * 2.5) > 3.4 + rad; // the east road
    const village = new THREE.Group();
    const add = (g: THREE.Object3D, x: number, z: number, ry: number) => {
      g.position.set(x, this.env.ground.heightAt(x, z), z);
      g.rotation.y = ry;
      village.add(g);
    };
    // the well and the market in the square south-east of the hall
    add(wellModel(), 6.2, -6.4, 0.3);
    taken.push({ x: 6.2, z: -6.4, r: 1.6 });
    for (let i = 0; i < 3; i++) {
      const [x, z] = [9.5 + i * 2.9, -9.6 + i * 0.6];
      add(stallModel(i, this.style.color), x, z, -0.2);
      taken.push({ x, z, r: 1.7 });
    }
    // cottages inside the walls, then a hamlet outside along the south road
    const want = Math.round(14 * Math.max(0.6, this.opts.quality.vegetation));
    let placed = 0;
    for (let tries = 0; tries < 3000 && placed < want; tries++) {
      const a = r() * Math.PI * 2;
      const d = 6 + r() * 15;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (!free(x, z, 2.2) || Math.hypot(x, z) > RING_ROAD - 4.2) continue;
      const g = cottageModel(placed + 1, tier);
      add(g, x, z, Math.atan2(-x, -z) + Math.PI / 2 + (r() - 0.5) * 0.4);
      taken.push({ x, z, r: 2.6 });
      const sm = g.userData.smoke as THREE.Vector3 | undefined;
      if (sm && r() > 0.35) this.chimneys.push({ at: sm.clone().applyMatrix4(g.matrixWorld.compose(g.position, g.quaternion, g.scale)), next: r() * 3 });
      placed++;
    }
    for (let i = 0; i < 6; i++) {
      const z = -36 - i * 8 - r() * 3;
      const side = i % 2 ? 1 : -1;
      const x = Math.sin(z * 0.05) * 3 + side * (7 + r() * 4);
      const g = cottageModel(40 + i, 0);
      add(g, x, z, side > 0 ? Math.PI : 0);
      const sm = g.userData.smoke as THREE.Vector3 | undefined;
      if (sm) this.chimneys.push({ at: sm.clone().applyMatrix4(g.matrixWorld.compose(g.position, g.quaternion, g.scale)), next: r() * 3 });
    }
    // farmland outside the walls: a patchwork of fields along the east road
    const bushes: [number, number, number, number][] = [];
    for (let i = 0; i < 10; i++) {
      const x = 34 + (i % 5) * 11 + r() * 2;
      const z = (i < 5 ? -1 : 1) * (9 + r() * 3);
      const w = 9 + r() * 2;
      const d = 7 + r() * 3;
      const field = new THREE.Mesh(
        new THREE.PlaneGeometry(w, d, 8, 6).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ map: fieldTexture(i * 7 + (i > 4 ? 1 : 0)), roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1 }),
      );
      const p = field.geometry.attributes.position as THREE.BufferAttribute;
      const uv = field.geometry.attributes.uv as THREE.BufferAttribute;
      for (let k = 0; k < p.count; k++) {
        p.setY(k, this.env.ground.heightAt(p.getX(k) + x, p.getZ(k) + z) + 0.05);
        // rows about 0.9 m apart
        uv.setXY(k, (p.getX(k) + w / 2) / 7, (p.getZ(k) + d / 2) / 7);
      }
      field.geometry.computeVertexNormals();
      field.position.set(x, 0, z);
      field.rotation.y = (r() - 0.5) * 0.12;
      field.receiveShadow = true;
      this.scene.add(field);
      // a hedgerow along the far side and the ends, with a gap for the gate
      for (const [hx, hz, hw, hd] of [[0, -d / 2 - 0.5, w + 1, 0.9], [-w / 2 - 0.5, 0, 0.9, d], [w / 2 + 0.5, -d * 0.2, 0.9, d * 0.6]] as const) {
        const n = Math.max(1, Math.round(Math.max(hw, hd) / 1.6));
        for (let k = 0; k < n; k++) {
          const f = (k + 0.5) / n - 0.5;
          const px = x + hx + (hw > hd ? f * hw : 0);
          const pz = z + hz + (hd > hw ? f * hd : 0);
          bushes.push([px, pz, 0.85 + r() * 0.35, r() * 6.28]);
        }
      }
    }
    this.scene.add(mergeStatic(village, this.opts.quality.shadows > 0));
    // hedgerows: the trees' own leaf crowns, shrunk to bush size, in one instanced mesh
    const leaf = treeAsset("broadleaf", 96, 9);
    if (leaf.crown && bushes.length) {
      leaf.crown.computeBoundingBox();
      const bb = leaf.crown.boundingBox!;
      const cy = (bb.min.y + bb.max.y) / 2;
      const hedges = new THREE.InstancedMesh(leaf.crown, leaf.crownMat!, bushes.length);
      const o = new THREE.Object3D();
      bushes.forEach(([x, z, k, a], i) => {
        o.position.set(x, this.env.ground.heightAt(x, z) + 0.75 * k - cy * 0.2 * k, z);
        o.rotation.set(0, a, 0);
        o.scale.set(0.3 * k, 0.2 * k, 0.3 * k);
        o.updateMatrix();
        hedges.setMatrixAt(i, o.matrix);
      });
      hedges.castShadow = this.opts.quality.shadows > 0;
      hedges.receiveShadow = true;
      this.scene.add(hedges);
    }
  }

  /** the army in town: drill, watch and patrol; numbers capped so a big army doesn't cost frames */
  private syncArmy(army: number[]) {
    const cap = ARMY_SHOWN[this.opts.quality.level];
    const n = [Unit.Spearman, Unit.Archer, Unit.Cavalry, Unit.Catapult].map((u, i) => Math.min(cap[i], army[u] ?? 0));
    const key = n.join(",");
    if (key === this.armyKey) return;
    this.armyKey = key;
    for (const w of this.walkers) this.scene.remove(w.vis.root);
    this.walkers = [];
    const barracks = LAYOUT.find((L) => L.b === Building.Barracks)!;
    const bx = barracks.x * S + 3.6;
    const bz = barracks.z * S;
    let id = 1;
    const make = (kind: Unit) => {
      const vis = createProceduralUnit(kind, this.team, id++);
      // soldiers are 20-odd parts each: only High lets them cast shadows
      vis.root.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o as THREE.Mesh).castShadow = this.opts.quality.level === "high") : null));
      this.scene.add(vis.root);
      return vis;
    };
    // spearmen drilling in rows in front of the barracks
    for (let i = 0; i < n[0]; i++) {
      const x = bx + 1.5 + (i % 4) * 1.3;
      const z = bz - 2 + Math.floor(i / 4) * 1.4;
      this.walkers.push({ vis: make(Unit.Spearman), t: 0, speed: 0, path: () => [x, z], drill: { x, z, yaw: Math.PI / 2, every: 2.4, next: (i % 4) * 0.25 }, state: idle() });
    }
    // archers keep watch: walking short beats inside the wall
    for (let i = 0; i < n[1]; i++) {
      const a0 = (i / Math.max(1, n[1])) * Math.PI * 2 + 0.4;
      const R = RING_ROAD - 0.9;
      this.walkers.push({ vis: make(Unit.Archer), t: Math.random(), speed: 0.012, path: (t) => { const a = a0 + Math.sin(t * Math.PI * 2) * 0.22; return [Math.cos(a) * R, Math.sin(a) * R]; }, state: idle() });
    }
    // knights ride round the ring road
    for (let i = 0; i < n[2]; i++) {
      const off = i / Math.max(1, n[2]);
      this.walkers.push({ vis: make(Unit.Cavalry), t: off, speed: 0.011, path: (t) => [Math.cos(t * Math.PI * 2) * RING_ROAD, Math.sin(t * Math.PI * 2) * RING_ROAD], state: idle() });
    }
    // catapults parked by the barracks yard
    for (let i = 0; i < n[3]; i++) {
      const x = barracks.x * S - 1 + i * 3.4;
      const z = barracks.z * S + 6.5;
      this.walkers.push({ vis: make(Unit.Catapult), t: 0, speed: 0, path: () => [x, z], drill: { x, z, yaw: -Math.PI / 2, every: 1e9, next: 1e9 }, state: idle() });
    }
  }

  // ---------------------------------------------------------------- input

  private pickAt(clientX: number, clientY: number): Building | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const targets: THREE.Object3D[] = [...[...this.slots.values()].map((s) => s.group)];
    if (this.wallMesh) targets.push(this.wallMesh);
    const hit = this.ray.intersectObjects(targets, true)[0];
    const b = hit?.object.userData.building;
    return typeof b === "number" ? (b as Building) : null;
  }

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY };
  };
  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    this.onSelect(this.pickAt(e.clientX, e.clientY));
  };
  private onMove = (e: PointerEvent) => {
    if (this.down) return;
    this.setHover(this.pickAt(e.clientX, e.clientY), e.clientX, e.clientY);
  };
  private setHover(b: Building | null, x: number, y: number) {
    if (b !== this.hover) {
      this.hover = b;
      this.placeRing(this.hoverRing, b === this.selected ? null : b);
      this.renderer.domElement.style.cursor = b === null ? "" : "pointer";
    }
    this.onHover(b, x, y);
  }

  private placeRing(ring: THREE.Mesh, b: Building | null) {
    if (b === null) {
      ring.visible = false;
      return;
    }
    if (b === Building.Wall) {
      ring.position.set(0, 0.08, 0);
      ring.scale.setScalar(WALL_R * S + 1.6);
    } else {
      const s = this.slots.get(b);
      if (!s) return void (ring.visible = false);
      ring.position.set(s.pos.x, this.env.ground.heightAt(s.pos.x, s.pos.z) + 0.08, s.pos.z);
      ring.scale.setScalar(s.r + 1.4);
    }
    ring.visible = true;
  }

  // ---------------------------------------------------------------- each frame

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.effects.setViewport(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  private frame = (t: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    WORLD_TIME.value += dt;
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / 1.1);
      const k = f.t * f.t * (3 - 2 * f.t);
      this.controls.target.lerpVectors(f.from, f.to, k);
      this.camera.position.lerpVectors(f.camFrom, f.camTo, k);
      if (f.t >= 1) this.fly = null;
    }
    this.controls.update();
    this.keepInRealm();
    const time = WORLD_TIME.value;
    this.followView();
    this.realm.update(dt, time, this.camera.position, (at) => this.effects.smokePuff(at, 0.14, 0.6), (this.scene.fog as THREE.Fog | null)?.far ?? Infinity);
    if (++this.labelTick % 2 === 0) this.placeLabels();

    // buildings: chimney smoke, the windmill
    for (const s of this.slots.values()) {
      const m = s.model;
      if (!m) continue;
      if (m.spin) m.spin.rotation.z += dt * 0.7;
      if (m.smoke.length && time > s.nextSmoke) {
        s.nextSmoke = time + 0.5 + Math.random() * 0.4;
        for (const p of m.smoke) this.effects.smokePuff(p.clone().applyMatrix4(m.group.matrixWorld), 0.15, 0.7);
      }
    }
    for (const c of this.chimneys) {
      if (time > c.next) {
        c.next = time + 0.7 + Math.random() * 0.6;
        this.effects.smokePuff(c.at, 0.1, 0.5);
      }
    }
    // the build in progress: a bar over it, dust now and then
    const live = this.live;
    if (live?.upgrading) {
      const s = this.slots.get(live.upgradeTarget);
      const now = Date.now() / 1000;
      const k = Math.min(1, Math.max(0, 1 - (live.upgradeEndsAt - now) / Math.max(1, live.upgradeTotal)));
      if (s) {
        const h = (s.model?.height ?? 3) + 2.2;
        this.bar.group.position.set(s.pos.x, h, s.pos.z);
        this.bar.group.quaternion.copy(this.camera.quaternion);
        this.bar.fill.scale.x = Math.max(0.001, k);
        this.bar.group.visible = true;
        if (Math.random() < dt * 1.5) this.effects.dust(s.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * s.r * 2, 0.3, (Math.random() - 0.5) * s.r * 2)));
      }
    } else this.bar.group.visible = false;
    // the selection ring breathes
    if (this.selRing.visible) (this.selRing.material as THREE.MeshBasicMaterial).opacity = 0.7 + Math.sin(time * 3.2) * 0.25;

    // people
    for (const w of this.walkers) {
      let x: number;
      let z: number;
      let yaw: number;
      if (w.drill) {
        x = w.drill.x;
        z = w.drill.z;
        yaw = w.drill.yaw;
        w.state.moving = false;
        w.state.attackT += dt;
        if (time > w.drill.next) {
          w.drill.next = time + w.drill.every;
          w.state.attackT = 0;
        }
      } else {
        const [x0, z0] = w.path(w.t);
        w.t = (w.t + w.speed * dt) % 1;
        [x, z] = w.path(w.t);
        const dx = x - x0;
        const dz = z - z0;
        const v = Math.hypot(dx, dz) / Math.max(1e-4, dt);
        yaw = Math.atan2(dx, dz);
        w.state.moving = v > 0.05;
        w.state.speed = v;
      }
      w.vis.root.position.set(x, this.env.ground.heightAt(x, z), z);
      w.vis.root.rotation.y = yaw;
      // far away they are a few pixels tall: skip them (and their animation)
      const far = this.camera.position.distanceToSquared(w.vis.root.position) > 95 * 95;
      w.vis.root.visible = !far;
      if (!far) w.vis.update(dt, w.state);
    }

    this.env.update(dt, this.controls.target);
    this.effects.update(dt);
    if (this.shadowFrames > 0) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowFrames--;
    }
    this.renderer.render(this.scene, this.camera);
    this.adapt(dt);
    this.frames++;
    this.fpsT += dt;
    if (this.fpsT >= 1) {
      this.fps = Math.round(this.frames / this.fpsT);
      this.frames = 0;
      this.fpsT = 0;
    }
  };

  /** the camera stays over the realm and above its ground */
  private keepInRealm() {
    const t = this.controls.target;
    const lim = REALM_HALF - 160;
    const cx = Math.max(-lim, Math.min(lim, t.x));
    const cz = Math.max(-lim, Math.min(lim, t.z));
    if (cx !== t.x || cz !== t.z) {
      this.camera.position.x += cx - t.x;
      this.camera.position.z += cz - t.z;
      t.x = cx;
      t.z = cz;
    }
    const ground = this.realm.heightAt(this.camera.position.x, this.camera.position.z) + 2.5;
    if (this.camera.position.y < ground) this.camera.position.y = ground;
  }

  /** fog thins as the camera rises, so the realm shows from far up; shadows are drawn round what you look at */
  private followView() {
    const dist = this.camera.position.distanceTo(this.controls.target);
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      const sp = this.env.spec;
      fog.near = sp.fogNear + dist * 1.3;
      fog.far = sp.fogFar + dist * 4.2;
    }
    const t = this.controls.target;
    if (this.shadowAt.distanceTo(t) > 40) {
      this.shadowAt.set(t.x, 0, t.z);
      const sun = this.env.sun;
      const [sx, sy, sz] = this.env.spec.sunDir;
      sun.target.position.set(t.x, 0, t.z);
      sun.position.set(t.x + sx * 120, sy * 120 + this.realm.heightAt(t.x, t.z), t.z + sz * 120);
      sun.target.updateMatrixWorld();
      this.dirty(2);
    }
  }

  /** name labels over the realm's places; click one to fly there */
  private placeLabels() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const v = new THREE.Vector3();
    const dist = this.camera.position.distanceTo(this.controls.target);
    for (const s of this.realm.sites) {
      let el = this.labelEls.get(s.id);
      if (!el) {
        el = document.createElement("button");
        el.className = "colony3d-label";
        el.dataset.site = s.id;
        el.addEventListener("click", () => this.focusSite(s.id));
        this.labels.appendChild(el);
        this.labelEls.set(s.id, el);
      }
      const text = s.built ? s.name : `${s.name} · unclaimed (${s.need})`;
      if (el.dataset.text !== text) {
        el.dataset.text = text;
        el.textContent = text;
        el.classList.toggle("unclaimed", !s.built);
        el.title = s.built ? `${s.name} — level ${s.level}. Click to fly there.` : `Unclaimed land: reach ${s.need} to settle it.`;
      }
      v.set(s.x, this.realm.heightAt(s.x, s.z) + 16, s.z).project(this.camera);
      const far = this.camera.position.distanceTo(new THREE.Vector3(s.x, 0, s.z));
      const show = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 && dist > 45 && far > 35 && far < 2400;
      el.style.display = show ? "" : "none";
      if (show) el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
    }
  }

  /** lower the render resolution (to 60%) when frames are slow, raise it again when they are quick */
  private adapt(dt: number) {
    this.frameMs.push(dt * 1000);
    this.resT += dt;
    if (this.resT < 1) return;
    this.resT = 0;
    const sorted = [...this.frameMs].sort((a, b) => a - b);
    this.frameMs = [];
    const med = sorted[sorted.length >> 1] ?? 16;
    let s = this.resScale;
    if (med > 30 && s > 0.6) {
      s = Math.max(0.6, s * (med > 50 ? 0.8 : 0.9));
      this.goodSeconds = 0;
    } else if (med < 20) {
      if (++this.goodSeconds >= 3 && s < 1) {
        s = Math.min(1, s * 1.08);
        this.goodSeconds = 0;
      }
    } else this.goodSeconds = 0;
    if (s !== this.resScale) {
      this.resScale = s;
      this.renderer.setPixelRatio(this.basePixelRatio * s);
      this.resize();
    }
  }

  stats() {
    const i = this.renderer.info.render;
    return { fps: this.fps, calls: i.calls, triangles: i.triangles, level: this.opts.quality.level, res: Math.round(this.resScale * 100) };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.labels.remove();
  }
}

