// Modern Warfare: the 3D battlefield. It draws the battle the rules simulation (game/war.ts) runs; it never decides
// anything. Every soldier and vehicle on the field is a real 3D model, moving between simulation ticks.
//
// Units of measure: the simulation works in centimetres, the view in metres (÷100).

import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { FIELD_X, FIELD_Z, FORESTS, HOUSES, KINDS, inForest, nearHouse, type Ent, type StructKind, type War, type WarEvent } from "../../game/war";
import { treeAsset } from "../foliage";
import { fbm2, flag, pbr, rand, WORLD_TIME } from "../kit";
import type { Quality } from "../quality";
import { rubbleModel } from "../buildings";
import { WarFx } from "./fx";
import {
  LOOKS, barracksGeometry, baseDressing, bunkerGeometry, depotGeometry, hqGeometry, houseRoof, houseWalls, lowTree, soldierGeometry, vehicleGeometry,
  type Pose, type Trooper, type VehicleGeometry, type VehicleKind,
} from "./models";
import { TROOPER_VARIANTS, Trooper as Hero, farTrooperGeometry, hasTrooperTemplate, idleJobs, prewarmTroopers, trooperTemplate, type FarPose, type TrooperState } from "./trooper";

const M = 0.01;
const FX = FIELD_X * M;
const FZ = FIELD_Z * M;
const POSES: Pose[] = ["aim", "walkA", "walkB"];
const FAR_POSES: FarPose[] = ["aim", "walkA", "walkB", "kneel", "dead"];
const SIDE_HEX = ["#3d7be0", "#e0453a"];

/** smallest signed difference between two angles */
const dAng = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** ground height outside the battlefield (inside it the ground is flat, as the rules have it) */
function hillHeight(x: number, z: number): number {
  const ox = Math.max(0, Math.abs(x) - FX - 6);
  const oz = Math.max(0, Math.abs(z) - FZ - 6);
  const out = Math.hypot(ox, oz);
  if (out <= 0) return 0;
  const ramp = Math.min(1, out / 90);
  return ramp * ramp * (8 + 26 * (fbm2(x * 0.006 + 3, z * 0.006 - 2, 4) * 0.5 + 0.5)) + fbm2(x * 0.03, z * 0.03, 2) * 1.2 * ramp;
}

interface VehMeshes {
  hull: THREE.InstancedMesh;
  turret: THREE.InstancedMesh;
  barrel: THREE.InstancedMesh;
  geo: VehicleGeometry;
}

export interface ViewStats {
  fps: number;
  calls: number;
  triangles: number;
  particles: number;
  /** render resolution, % of full */
  res: number;
  level: string;
  /** soldiers drawn fully modelled */
  heroes: number;
}

export class WarView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private fx: WarFx;
  private sun: THREE.DirectionalLight;
  /** camera rig: where it looks (m), how far, which way round */
  private rig = { x: -62, z: 0, dist: 150, yaw: 0 };
  private want = { x: -62, z: 0, dist: 150, yaw: 0 };
  private inf: THREE.InstancedMesh[][][][] = [];
  private veh: Record<VehicleKind, VehMeshes>[] = [];
  private structMesh = new Map<number, THREE.Object3D>();
  private rubble = new Map<number, THREE.Object3D>();
  private flags: { meshes: THREE.Object3D[]; ring: THREE.Mesh; arc: THREE.Mesh; prog: number }[] = [];
  private selRings: THREE.InstancedMesh;
  private orderLines: THREE.LineSegments;
  private markers: { mesh: THREE.Mesh; t0: number }[] = [];
  private yawS: number[] = [];
  private tyawS: number[] = [];
  private recoil: number[] = [];
  private elev: number[] = [];
  private deadAt: number[] = [];
  private lastShot: number[] = [];
  private lastHit: number[] = [];
  /** the soldiers nearest the camera are drawn as fully modelled, animated people (the rest as lighter models) */
  private heroes = new Map<number, Hero>();
  private heroFree = new Map<string, Hero[]>();
  private heroKey = new Map<Hero, string>();
  private heroCap: number;
  /** heroes cast real shadows on High; below, a light stand-in casts it */
  private heroShadows: boolean;
  /** the middle distance: light posed figures of the same soldiers, instanced ([side][kind][pose][face]) */
  private mid: (THREE.InstancedMesh | undefined)[][][][] = [];
  private midDist: number;
  private stopMid: () => void = () => undefined;
  /** shadow-only stand-ins for the heroes (light geometry, drawn into the shadow map only) */
  private infShadow: THREE.InstancedMesh[][][] = [];
  private stopPrewarm: () => void = () => undefined;
  private frustum = new THREE.Frustum();
  private sphere = new THREE.Sphere(new THREE.Vector3(), 1.6);
  private heroDist: number;
  private heroState: TrooperState = { alive: true, deadFor: 0, moving: false, speed: 0, aim: 0, crouch: false, reload: -1, shotAge: 99, hitAge: 99, fall: 1 };
  private pending: { at: number; run: () => void }[] = [];
  private time = 0;
  private dummy = new THREE.Object3D();
  private m4 = new THREE.Matrix4();
  private m4b = new THREE.Matrix4();
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private v3 = new THREE.Vector3();
  private col = new THREE.Color();
  private frames = 0;
  private fpsT = 0;
  private fps = 0;
  private disposed = false;
  /** render resolution falls when frames are slow and recovers when they are quick */
  private basePixelRatio = 1;
  private resScale = 1;
  private frameMs: number[] = [];
  private goodSeconds = 0;
  private resT = 0;

  constructor(
    private host: HTMLElement,
    private war: War,
    private q: Quality,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(q.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = q.shadows > 0;
    this.renderer.shadowMap.type = q.level === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.basePixelRatio = q.pixelRatio;
    const lod = { low: [4, 26], medium: [10, 42], high: [16, 60] }[q.level];
    const ov = new URLSearchParams(location.search).get("heroes");
    this.heroCap = ov !== null ? Math.max(0, Math.min(40, Number(ov) || 0)) : lod[0];
    this.heroDist = lod[1];
    this.midDist = { low: 55, medium: 85, high: 120 }[q.level];
    this.heroShadows = q.level === "high";
    if (this.heroCap > 0) this.stopPrewarm = prewarmTroopers(1200, () => this.warmShaders());
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 2600);
    this.scene.fog = new THREE.Fog("#b9c7d3", 380, 1500);
    this.scene.background = new THREE.Color("#b9c7d3");

    this.sun = new THREE.DirectionalLight("#fff1d6", 2.6);
    this.sun.castShadow = q.shadows > 0;
    if (q.shadows) {
      this.sun.shadow.mapSize.set(q.shadows, q.shadows);
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.04;
    }
    this.scene.add(this.sun, this.sun.target, new THREE.HemisphereLight("#cfd8e0", "#4a3f30", 0.45));
    this.loadSky();

    this.fx = new WarFx(q.particles);
    this.scene.add(this.fx.group);
    this.buildGround();
    this.buildScenery();
    this.buildBases();
    this.buildPoints();
    this.buildUnits();

    const ringGeo = new THREE.RingGeometry(0.9, 1.15, 24).rotateX(-Math.PI / 2);
    this.selRings = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color: "#8dff8d", transparent: true, opacity: 0.85, depthWrite: false }), 600);
    this.selRings.count = 0;
    this.selRings.renderOrder = 4;
    this.scene.add(this.selRings);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(120 * 6), 3).setUsage(THREE.DynamicDrawUsage));
    lg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(120 * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.orderLines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }));
    this.orderLines.frustumCulled = false;
    this.orderLines.renderOrder = 5;
    this.scene.add(this.orderLines);
    for (let i = 0; i < 6; i++) {
      const mk = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.2, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#9cff9c", transparent: true, depthWrite: false }));
      mk.visible = false;
      mk.renderOrder = 5;
      this.scene.add(mk);
      this.markers.push({ mesh: mk, t0: -99 });
    }
    this.resize();
  }

  private async loadSky() {
    try {
      const hdr = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr`);
      if (this.disposed) return;
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromEquirectangular(hdr).texture;
      pmrem.dispose();
      this.scene.environmentIntensity = 0.7;
      this.scene.background = hdr;
      this.scene.backgroundIntensity = 0.9;
    } catch (e) {
      console.warn("sky not loaded", e);
    }
  }

  // ------------------------------------------------------------------ the world

  private buildGround() {
    const W = 1500;
    const D = 1100;
    // the field itself is flat; only the hills round it need vertices
    const seg = Math.round(this.q.terrainSegments * 0.8);
    const g = new THREE.PlaneGeometry(W, D, seg, Math.round(seg * 0.75)).rotateX(-Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      p.setY(i, hillHeight(p.getX(i), p.getZ(i)));
      uv.setXY(i, p.getX(i) / 7, p.getZ(i) / 7);
    }
    g.computeVertexNormals();
    const ground = new THREE.Mesh(g, pbr("leafy_grass", { tint: "#a7b884", normal: 0.8 }));
    ground.receiveShadow = true;
    this.scene.add(ground);
    // roads and worn ground: the main road between the bases, the north–south track, the base yards
    const strip = (x0: number, z0: number, x1: number, z1: number, w: number, id: string, tint: string, y = 0.025) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const sg = new THREE.PlaneGeometry(w, len, 1, Math.max(1, Math.round(len / 6))).rotateX(-Math.PI / 2);
      const su = sg.attributes.uv as THREE.BufferAttribute;
      const sp = sg.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < su.count; i++) su.setXY(i, sp.getX(i) / 5, sp.getZ(i) / 5);
      const mat = pbr(id, { tint }).clone();
      mat.transparent = false;
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -1;
      const m = new THREE.Mesh(sg, mat);
      m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      m.rotation.y = Math.atan2(x1 - x0, z1 - z0);
      m.receiveShadow = true;
      this.scene.add(m);
    };
    strip(-125, 0, 125, 0, 6.5, "rocky_trail", "#b8a88c");
    strip(0, -78, 0, 78, 5, "rocky_trail", "#b8a88c");
    strip(-520, 0, -125, 0, 6.5, "rocky_trail", "#b8a88c", 0.02);
    strip(125, 0, 520, 0, 6.5, "rocky_trail", "#b8a88c", 0.02);
    for (const s of [-1, 1]) {
      const yard = new THREE.Mesh(new THREE.CircleGeometry(44, 40).rotateX(-Math.PI / 2), pbr("aerial_sand", { tint: "#a69a84" }).clone());
      const yu = yard.geometry.attributes.uv as THREE.BufferAttribute;
      const yp = yard.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < yu.count; i++) yu.setXY(i, yp.getX(i) / 6, yp.getZ(i) / 6);
      (yard.material as THREE.MeshStandardMaterial).polygonOffset = true;
      (yard.material as THREE.MeshStandardMaterial).polygonOffsetFactor = -0.5;
      yard.position.set(s * 103, 0.015, 0);
      yard.receiveShadow = true;
      this.scene.add(yard);
    }
    // the edge of the field: a low line of posts so you can see where it ends
    const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.08, 1.2, 5).translate(0, 0.6, 0), new THREE.MeshStandardMaterial({ color: "#6b5a44", roughness: 0.9 }), 400);
    let n = 0;
    const post = (x: number, z: number) => {
      this.dummy.position.set(x, 0, z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      posts.setMatrixAt(n++, this.dummy.matrix);
    };
    for (let x = -FX; x <= FX; x += 6) {
      post(x, -FZ);
      post(x, FZ);
    }
    for (let z = -FZ + 6; z < FZ; z += 6) {
      post(-FX, z);
      post(FX, z);
    }
    posts.count = n;
    this.scene.add(posts);
  }

  private buildScenery() {
    const r = rand(77);
    const spots: [number, number, number, number][][] = [[], []];
    const far: [number, number, number, number][][] = [[], []];
    const veg = this.q.vegetation;
    // the forests that hide infantry in the rules
    for (const f of FORESTS) {
      const R = f.r * M;
      const n = Math.round(((R * R * Math.PI) / 16) * veg);
      for (let i = 0; i < n; i++) {
        const a = r() * Math.PI * 2;
        const d = Math.sqrt(r()) * R * 0.95;
        spots[r() < 0.6 ? 0 : 1].push([f.x * M + Math.cos(a) * d, f.z * M + Math.sin(a) * d, 0.75 + r() * 0.5, r() * 6.28]);
      }
    }
    // woods and copses all round the field, on the hills
    const around = Math.round(1100 * veg);
    for (let i = 0; i < around; i++) {
      const x = (r() - 0.5) * 1300;
      const z = (r() - 0.5) * 950;
      if (Math.abs(x) < FX + 10 && Math.abs(z) < FZ + 10) continue;
      if (Math.abs(z) < 12 && Math.abs(x) < 560) continue; // keep the road clear
      const patch = fbm2(x * 0.012, z * 0.012, 3);
      if (patch < -0.05 && r() > 0.2) continue;
      far[r() < 0.45 ? 0 : 1].push([x, z, 0.8 + r() * 0.7, r() * 6.28]);
    }
    const place = (im: THREE.InstancedMesh, list: [number, number, number, number][], j0 = 0) => {
      list.forEach(([x, z, s, a], j) => {
        this.dummy.position.set(x, hillHeight(x, z) - 0.2, z);
        this.dummy.rotation.set(0, a, 0);
        this.dummy.scale.set(s, s, s);
        this.dummy.updateMatrix();
        im.setMatrixAt(j0 + j, this.dummy.matrix);
      });
    };
    const kinds = ["broadleaf", "pine"] as const;
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
    const lowSet = (lists: [number, number, number, number][][], shadow: boolean) =>
      kinds.forEach((kind, i) => {
        for (const variant of [0, 1]) {
          const list = lists[i].filter((_, j) => j % 2 === variant);
          if (!list.length) continue;
          const im = new THREE.InstancedMesh(lowTree(kind, variant), treeMat, list.length);
          place(im, list);
          list.forEach(([x, z], j) => im.setColorAt(j, this.col.setScalar(0.82 + ((Math.abs(x * 7 + z * 13) | 0) % 30) / 100)));
          im.castShadow = shadow;
          im.receiveShadow = true;
          this.scene.add(im);
        }
      });
    // the forests in the field (they hide infantry in the rules): detailed trees on High, low-poly ones below;
    // they cast shadows so units under them sit in shade
    if (this.q.level === "high") {
      const assets = [treeAsset("broadleaf", 92, 3), treeAsset("pine", 96, 5)];
      assets.forEach((k, i) => {
        const trunk = new THREE.InstancedMesh(k.trunk, k.trunkMat, spots[i].length);
        place(trunk, spots[i]);
        this.scene.add(trunk);
        if (k.crown) {
          const crown = new THREE.InstancedMesh(k.crown, k.crownMat!, spots[i].length);
          place(crown, spots[i]);
          crown.castShadow = true;
          crown.receiveShadow = true;
          this.scene.add(crown);
        }
      });
    } else lowSet(spots, this.q.shadows > 0);
    // the woods round the field: always low-poly and no shadows (they are far from the fighting)
    lowSet(far, false);
    // village houses (they block movement and sight in the rules)
    const walls = houseWalls();
    const roof = houseRoof();
    const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const roofMat = pbr("clay_roof_tiles_02", { tint: "#c9a08a" });
    HOUSES.forEach((h, i) => {
      const g = new THREE.Group();
      const w = new THREE.Mesh(walls, wallMat);
      const rf = new THREE.Mesh(roof, roofMat);
      w.castShadow = rf.castShadow = true;
      w.receiveShadow = true;
      g.add(w, rf);
      const s = (h.r * M) / 5;
      g.scale.set(s, s, s);
      g.position.set(h.x * M, 0, h.z * M);
      g.rotation.y = (i % 3) * 0.6 + (h.x > 0 ? Math.PI : 0);
      this.scene.add(g);
    });
  }

  private buildBases() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
    const geos: Record<StructKind, THREE.BufferGeometry> = { hq: hqGeometry(), barracks: barracksGeometry(), depot: depotGeometry(), bunker: bunkerGeometry() };
    for (const e of this.war.ents) {
      if (e.cls !== "struct") continue;
      const g = new THREE.Group();
      const m = new THREE.Mesh(geos[e.kind as StructKind], mat);
      m.castShadow = m.receiveShadow = true;
      g.add(m);
      if (e.kind === "hq") {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 9, 6), new THREE.MeshStandardMaterial({ color: "#8a8a84", metalness: 0.6, roughness: 0.4 }));
        pole.position.set(-9, 4.5, 6);
        const fl = flag(SIDE_HEX[e.side], null, 2.6, 1.7);
        fl.position.set(-9, 8.0, 6);
        g.add(pole, fl);
      }
      g.position.set(e.x * M, 0, e.z * M);
      g.rotation.y = e.side === 0 ? Math.PI / 2 : -Math.PI / 2;
      this.scene.add(g);
      this.structMesh.set(e.id, g);
    }
    for (const s of [0, 1]) {
      const d = new THREE.Mesh(baseDressing(), mat);
      d.castShadow = d.receiveShadow = true;
      if (s === 1) d.scale.x = -1;
      this.scene.add(d);
    }
  }

  private buildPoints() {
    for (const p of this.war.points) {
      const x = p.x * M;
      const z = p.z * M;
      const R = p.r * M;
      const ring = new THREE.Mesh(new THREE.RingGeometry(R - 0.35, R, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#eeeadc", transparent: true, opacity: 0.6, depthWrite: false }));
      ring.position.set(x, 0.06, z);
      ring.renderOrder = 1;
      const arc = new THREE.Mesh(new THREE.RingGeometry(R + 0.1, R + 0.9, 64, 1, 0, 0.001).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: SIDE_HEX[0], transparent: true, opacity: 0.9, depthWrite: false }));
      arc.position.set(x, 0.07, z);
      arc.renderOrder = 1;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 9, 6), new THREE.MeshStandardMaterial({ color: "#9a9a92", metalness: 0.5, roughness: 0.5 }));
      pole.position.set(x, 4.5, z);
      pole.castShadow = true;
      const meshes = ["#e8e4d6", SIDE_HEX[0], SIDE_HEX[1]].map((c) => {
        const f = flag(c, null, 2.4, 1.6);
        f.position.set(x, 7.9, z);
        f.visible = false;
        return f;
      });
      meshes[0].visible = true;
      this.scene.add(ring, arc, pole, ...meshes);
      this.flags.push({ meshes, ring, arc, prog: 0 });
    }
  }

  private buildMidTier() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 });
    const jobs: (() => void)[] = [];
    for (const kind of ["rifle", "at"] as const)
      for (const k of [0, 1])
        for (const side of [0, 1] as const)
          FAR_POSES.forEach((pose, p) =>
            jobs.push(() => {
              if (this.disposed) return;
              const im = new THREE.InstancedMesh(farTrooperGeometry(side, kind, k, pose), mat, pose === "dead" ? 160 : 260);
              im.count = 0;
              im.castShadow = this.q.shadows > 0;
              im.frustumCulled = false;
              im.setColorAt(0, this.col.set("#ffffff"));
              this.scene.add(im);
              const ki = kind === "at" ? 1 : 0;
              (((this.mid[side] ??= [])[ki] ??= [])[p] ??= [])[k] = im;
            }),
          );
    this.stopMid = idleJobs(jobs, 300);
  }

  private buildUnits() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 });
    const vmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.25 });
    this.buildMidTier();
    const shadowOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    for (const s of [0, 1]) {
      const look = LOOKS[s];
      this.infShadow[s] = (["rifle", "at"] as Trooper[]).map((kind) =>
        POSES.map((pose) => {
          const im = new THREE.InstancedMesh(soldierGeometry(look, kind, pose, look.skin[0]), shadowOnly, 40);
          im.count = 0;
          im.castShadow = this.q.shadows > 0;
          im.frustumCulled = false;
          this.scene.add(im);
          return im;
        }),
      );
      this.inf[s] = (["rifle", "at"] as Trooper[]).map((kind) =>
        POSES.map((pose) =>
          [0, 1].map((k) => {
            const cap = pose === "aim" ? 460 : 200;
            const im = new THREE.InstancedMesh(soldierGeometry(look, kind, pose, look.skin[k]), mat, cap);
            im.count = 0;
            im.castShadow = this.q.shadows > 0;
            im.frustumCulled = false;
            im.setColorAt(0, this.col.set("#ffffff"));
            this.scene.add(im);
            return im;
          }),
        ),
      );
      const veh = {} as Record<VehicleKind, VehMeshes>;
      for (const kind of ["light", "mbt", "arty"] as VehicleKind[]) {
        const geo = vehicleGeometry(look, kind);
        const mk = (g: THREE.BufferGeometry) => {
          const im = new THREE.InstancedMesh(g, vmat, 60);
          im.count = 0;
          im.castShadow = this.q.shadows > 0;
          im.receiveShadow = true;
          im.frustumCulled = false;
          im.setColorAt(0, this.col.set("#ffffff"));
          this.scene.add(im);
          return im;
        };
        veh[kind] = { hull: mk(geo.hull), turret: mk(geo.turret), barrel: mk(geo.barrel), geo };
      }
      this.veh[s] = veh;
    }
  }

  // ------------------------------------------------------------------ camera

  resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.fx.setScale((h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360)));
  }

  private pitch(dist: number) {
    const k = Math.min(1, Math.max(0, (dist - 4) / 300));
    return 0.32 + Math.sqrt(k) * 0.82;
  }

  private placeCamera() {
    const r = this.rig;
    const p = this.pitch(r.dist);
    const h = Math.cos(p) * r.dist;
    const fwdX = Math.cos(r.yaw);
    const fwdZ = Math.sin(r.yaw);
    this.camera.position.set(r.x - fwdX * h, Math.sin(p) * r.dist + 1.2, r.z - fwdZ * h);
    this.camera.lookAt(r.x, 0.8, r.z);
    // shadows follow what you are looking at
    const half = Math.min(170, Math.max(28, r.dist * 0.85));
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -half;
    cam.right = cam.top = half;
    cam.near = 1;
    cam.far = 600;
    cam.updateProjectionMatrix();
    this.sun.target.position.set(r.x, 0, r.z);
    this.sun.position.set(r.x + 0.55 * 260, 0.62 * 260, r.z + 0.35 * 260);
  }

  /** drag the map by screen pixels */
  pan(dx: number, dy: number) {
    const k = (this.want.dist * 1.15) / (this.host.clientHeight || 600);
    const fx = Math.cos(this.want.yaw);
    const fz = Math.sin(this.want.yaw);
    // right on screen is (-fz, fx); up on screen is forward
    this.want.x += (-dx * -fz + dy * fx) * k;
    this.want.z += (-dx * fx + dy * fz) * k;
    this.clampWant();
  }
  /** keyboard: move along the view */
  nudge(forward: number, right: number, dt: number) {
    const s = this.want.dist * 1.1 * dt;
    const fx = Math.cos(this.want.yaw);
    const fz = Math.sin(this.want.yaw);
    this.want.x += (fx * forward - fz * right) * s;
    this.want.z += (fz * forward + fx * right) * s;
    this.clampWant();
  }
  rotate(d: number) {
    this.want.yaw += d;
  }
  zoomAt(clientX: number, clientY: number, f: number) {
    const before = this.pickM(clientX, clientY);
    this.want.dist = Math.min(420, Math.max(4, this.want.dist * f));
    if (before) {
      // keep the point under the cursor roughly where it is
      const k = 1 - f;
      this.want.x += (before[0] - this.want.x) * k * 0.9;
      this.want.z += (before[1] - this.want.z) * k * 0.9;
    }
    this.clampWant();
  }
  /** look at a point of the battlefield (cm) */
  focus(x: number, z: number, dist?: number) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return; // never let a bad position poison the camera
    this.want.x = x * M;
    this.want.z = z * M;
    if (dist) this.want.dist = dist;
    this.clampWant();
  }
  get zoom() {
    return this.rig.dist;
  }
  private clampWant() {
    this.want.x = Math.min(FX + 40, Math.max(-FX - 40, this.want.x));
    this.want.z = Math.min(FZ + 40, Math.max(-FZ - 40, this.want.z));
  }

  private pickM(clientX: number, clientY: number): [number, number] | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = this.ray.ray.intersectPlane(this.plane, this.v3);
    return hit ? [hit.x, hit.z] : null;
  }
  /** the battlefield point (cm) under a screen point */
  pick(clientX: number, clientY: number): [number, number] | null {
    const p = this.pickM(clientX, clientY);
    return p ? [p[0] / M, p[1] / M] : null;
  }
  /** where a battlefield point (cm) is on screen (client pixels), or null behind the camera */
  project(x: number, z: number, y = 1): [number, number] | null {
    this.v3.set(x * M, y, z * M).project(this.camera);
    if (this.v3.z > 1) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    return [r.left + ((this.v3.x + 1) / 2) * r.width, r.top + ((1 - this.v3.y) / 2) * r.height];
  }
  /** the four ground corners of the view (cm), for the minimap */
  footprint(): [number, number][] {
    const r = this.renderer.domElement.getBoundingClientRect();
    const out: [number, number][] = [];
    for (const [u, v] of [[0, 0.02], [1, 0.02], [1, 1], [0, 1]]) {
      const p = this.pick(r.left + u * r.width, r.top + v * r.height);
      out.push(p ?? [this.rig.x / M, this.rig.z / M]);
    }
    return out;
  }

  marker(x: number, z: number, color: string) {
    const m = this.markers.shift()!;
    m.mesh.position.set(x * M, 0.08, z * M);
    (m.mesh.material as THREE.MeshBasicMaterial).color.set(color);
    m.mesh.visible = true;
    m.t0 = this.time;
    this.markers.push(m);
  }

  // ------------------------------------------------------------------ each frame

  private muzzleOf(e: Ent): [number, number, number, number, number] {
    const yaw = this.tyawS[e.id - 1] ?? e.tyaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const x = e.x * M;
    const z = e.z * M;
    if (e.cls === "inf") return [x + fx * 0.7, 1.45, z + fz * 0.7, fx, fz];
    if (e.cls === "struct") return [x + fx * 3.2, 1.35, z + fz * 3.2, fx, fz];
    const L = e.kind === "mbt" ? 7.7 : e.kind === "light" ? 4.1 : 8.4;
    const y = e.kind === "mbt" ? 2.1 : e.kind === "light" ? 1.85 : 3.6;
    return [x + fx * L, y, z + fz * L, fx, fz];
  }

  private onEvents(events: WarEvent[]) {
    const w = this.war;
    for (const ev of events) {
      if (ev.e === "shot") {
        const f = w.ent(ev.from);
        if (!f) continue;
        const [mx, my, mz, fx, fz] = this.muzzleOf(f);
        const t = w.ent(ev.to);
        const ty = t ? (t.cls === "inf" ? 1.0 : t.cls === "struct" ? 2.0 : 1.4) : 1;
        const tx = ev.x2 * M;
        const tz = ev.z2 * M;
        this.lastShot[f.id - 1] = this.time;
        if (ev.w === "rocket") {
          this.fx.muzzle(mx, my, mz, -fx, -fz, false);
          this.fx.rocket(mx, my, mz, tx, tz);
          const dur = Math.max(0.2, Math.hypot(tx - mx, tz - mz) / 120);
          this.pending.push({ at: this.time + dur, run: () => this.fx.boom(tx, tz, ev.hit ? 2 : 1.4, false) });
        } else {
          const big = ev.w === "cannon";
          this.fx.muzzle(mx, my, mz, fx, fz, big);
          this.fx.tracer(mx, my, mz, tx, ev.hit ? ty : 0.1, tz, ev.w);
          if (big || ev.w === "autocannon") this.recoil[f.id - 1] = 1;
          const dur = Math.hypot(tx - mx, tz - mz) / (ev.w === "rifle" || ev.w === "mg" ? 900 : 700);
          if (ev.hit && t && t.cls === "inf") this.pending.push({ at: this.time + dur, run: () => (this.lastHit[t.id - 1] = this.time) });
          if (ev.w === "autocannon") this.pending.push({ at: this.time + dur, run: () => this.fx.boom(tx, tz, 0.9, false) });
          else if (!ev.hit) this.pending.push({ at: this.time + dur, run: () => this.fx.impact(tx, tz) });
        }
      } else if (ev.e === "shell") {
        const f = w.ent(ev.from);
        if (!f) continue;
        const [mx, my, mz, fx, fz] = this.muzzleOf(f);
        this.fx.muzzle(mx, my, mz, fx, fz, true);
        this.recoil[f.id - 1] = 1;
        this.fx.shell(mx, my, mz, ev.x * M, ev.z * M, (ev.land - w.tick) / 10);
      } else if (ev.e === "boom") {
        if (ev.r > 0) this.fx.boom(ev.x * M, ev.z * M, Math.max(1.6, ev.r * M * 0.75), ev.big);
      } else if (ev.e === "die") {
        this.deadAt[ev.id - 1] = this.time;
        const e = w.ent(ev.id)!;
        if (e.cls === "struct") this.ruin(e);
        else if (e.cls !== "inf") this.fx.boom(e.x * M, e.z * M, 4, true);
      }
    }
  }

  private ruin(e: Ent) {
    const g = this.structMesh.get(e.id);
    if (g) g.visible = false;
    const r = rubbleModel((e.radius * M) * 0.9, e.id, "stone");
    r.position.set(e.x * M, 0, e.z * M);
    this.scene.add(r);
    this.rubble.set(e.id, r);
    this.fx.boom(e.x * M, e.z * M, 6, true);
  }

  /** draw one frame: `sub` is how far we are between the last two ticks */
  frame(dt: number, sub: number, events: WarEvent[], prevX: number[], prevZ: number[], selected: Set<number>, paused: boolean) {
    this.time += dt;
    WORLD_TIME.value += dt;
    this.onEvents(events);
    const due = this.pending.filter((p) => p.at <= this.time);
    this.pending = this.pending.filter((p) => p.at > this.time);
    for (const p of due) p.run();
    // smooth the camera
    const k = 1 - Math.exp(-dt * 9);
    this.rig.x += (this.want.x - this.rig.x) * k;
    this.rig.z += (this.want.z - this.rig.z) * k;
    this.rig.dist += (this.want.dist - this.rig.dist) * k;
    this.rig.yaw += dAng(this.rig.yaw, this.want.yaw) * k;
    this.placeCamera();

    const w = this.war;
    const fdt = paused ? 0 : dt;
    const ia = 1 - Math.exp(-fdt * 10);
    const counts = new Map<THREE.InstancedMesh, number>();
    const put = (im: THREE.InstancedMesh, m: THREE.Matrix4, tint?: THREE.Color) => {
      const i = counts.get(im) ?? 0;
      if (i >= im.instanceMatrix.count) return;
      im.setMatrixAt(i, m);
      if (tint) im.setColorAt(i, tint);
      counts.set(im, i + 1);
    };
    let rings = 0;
    const ring = (x: number, z: number, s: number) => {
      if (rings >= 600) return;
      this.dummy.position.set(x, 0.07, z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(s, 1, s);
      this.dummy.updateMatrix();
      this.selRings.setMatrixAt(rings++, this.dummy.matrix);
    };
    this.chooseHeroes();
    const white = new THREE.Color("#ffffff");
    const wreck = new THREE.Color("#3a3430");
    for (const e of w.ents) {
      if (e.cls === "struct") {
        if (e.alive && e.hp < e.maxHp * 0.55) this.fx.burn(e.x * M + 2, 5, e.z * M, e.hp < e.maxHp * 0.25 ? 1 : 0.5, fdt);
        continue;
      }
      const i = e.id - 1;
      const x = (prevX[i] !== undefined ? prevX[i] + (e.x - prevX[i]) * sub : e.x) * M;
      const z = (prevZ[i] !== undefined ? prevZ[i] + (e.z - prevZ[i]) * sub : e.z) * M;
      if (this.yawS[i] === undefined) {
        this.yawS[i] = e.yaw;
        this.tyawS[i] = e.tyaw;
      }
      this.yawS[i] += dAng(this.yawS[i], e.yaw) * ia;
      this.tyawS[i] += dAng(this.tyawS[i], e.tyaw) * Math.min(1, ia * 1.6);
      const picked = e.alive && selected.has(e.squad);
      if (e.cls === "inf") {
        const died = this.deadAt[i];
        if (!e.alive && (died === undefined || this.time - died > 150)) continue;
        const kind: Trooper = e.kind === "at" ? "at" : "rifle";
        const skin = e.n % 2;
        let pose: Pose = "aim";
        let bob = 0;
        if (e.alive && e.moving) {
          const ph = this.time * 9 + e.id * 1.7;
          pose = Math.sin(ph) > 0 ? "walkA" : "walkB";
          bob = Math.abs(Math.sin(ph)) * 0.05;
        }
        const facing = e.alive && !e.moving && this.time - (this.lastShot[i] ?? -9) < 3 ? this.tyawS[i] : this.yawS[i];
        const hero = this.heroes.get(i);
        const kneel = this.kneels(e, i);
        const fallT = e.alive ? 0 : Math.min(1, (this.time - (died ?? -9)) / 0.45);
        if (hero) {
          this.poseHero(hero, e, i, x, z, facing, fdt, kneel);
          if (picked) ring(x, z, 0.55);
          if (this.heroShadows || this.q.shadows === 0) continue;
        }
        const tint = this.col.setScalar(e.alive ? 0.9 + ((e.id * 37) % 20) / 160 : 0.7);
        // the middle distance: the same soldier as a light posed figure (kneeling, lying dead: real poses)
        const cam = this.camera.position;
        const ki = kind === "at" ? 1 : 0;
        if (!hero && Math.hypot(x - cam.x, z - cam.z, cam.y) < this.midDist) {
          const fp: FarPose = !e.alive ? (fallT >= 1 ? "dead" : "aim") : pose !== "aim" ? pose : kneel ? "kneel" : "aim";
          const im = this.mid[e.side]?.[ki]?.[FAR_POSES.indexOf(fp)]?.[skin];
          if (im) {
            this.dummy.position.set(x, fp === "dead" ? 0 : bob, z);
            this.dummy.rotation.set(0, facing, 0);
            this.dummy.scale.set(1, 1, 1);
            if (!e.alive && fallT < 1) {
              this.dummy.rotation.set(-fallT * fallT * (Math.PI / 2) * 0.98, facing, 0, "YXZ");
              this.dummy.position.y = 0.1 * fallT;
            }
            this.dummy.updateMatrix();
            put(im, this.dummy.matrix, tint);
            if (picked) ring(x, z, 0.55);
            continue;
          }
        }
        this.dummy.position.set(x, bob, z);
        this.dummy.rotation.set(0, facing, 0);
        this.dummy.scale.set(1, kneel ? 0.74 : 1, 1);
        if (!e.alive) {
          this.dummy.rotation.set(-fallT * fallT * (Math.PI / 2) * 0.98, facing, 0, "YXZ");
          this.dummy.position.y = 0.1 * fallT;
        }
        this.dummy.updateMatrix();
        if (hero) {
          // the detailed soldier's shadow, cast by a light stand-in
          put(this.infShadow[e.side][ki][POSES.indexOf(pose)], this.dummy.matrix);
          continue;
        }
        put(this.inf[e.side][ki][POSES.indexOf(pose)][skin], this.dummy.matrix, tint);
        if (picked) ring(x, z, 0.55);
        continue;
      }
      // vehicles and guns
      const kind = e.kind as VehicleKind;
      const V = this.veh[e.side][kind];
      this.recoil[i] = Math.max(0, (this.recoil[i] ?? 0) - fdt * 2.4);
      const wantElev = kind === "arty" ? (e.still >= 15 || this.time - (this.lastShot[i] ?? -9) < 4 ? 0.62 : 0.06) : 0;
      this.elev[i] = (this.elev[i] ?? 0) + (wantElev - (this.elev[i] ?? 0)) * Math.min(1, fdt * 1.5);
      const moving = e.alive && e.moving;
      const pitch = moving ? Math.sin(this.time * 11 + e.id) * 0.006 : 0;
      this.dummy.position.set(x, 0, z);
      this.dummy.rotation.set(pitch, this.yawS[i], 0, "YXZ");
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      const hullM = this.m4.copy(this.dummy.matrix);
      const tint = e.alive ? white : wreck;
      put(V.hull, hullM, tint);
      const g = V.geo;
      const turretM = this.m4b.makeRotationY(e.alive ? dAng(this.yawS[i], this.tyawS[i]) : 0.4).setPosition(g.turretAt[0], g.turretAt[1], g.turretAt[2]).premultiply(hullM);
      put(V.turret, turretM, tint);
      const back = this.recoil[i] * (kind === "light" ? 0.18 : 0.55);
      const barrelM = new THREE.Matrix4()
        .makeTranslation(0, 0, -back)
        .premultiply(new THREE.Matrix4().makeRotationX(-(e.alive ? this.elev[i] : 0.15)))
        .premultiply(new THREE.Matrix4().makeTranslation(g.barrelAt[0], g.barrelAt[1], g.barrelAt[2]))
        .premultiply(turretM);
      put(V.barrel, barrelM, tint);
      if (moving) this.fx.dust(x - Math.sin(this.yawS[i]) * 3, z - Math.cos(this.yawS[i]) * 3, e.speed * 0.1, fdt);
      if (!e.alive) {
        const died = this.deadAt[i] ?? -999;
        if (this.time - died < 40) this.fx.burn(x, 1.8, z, this.time - died < 20 ? 1 : 0.4, fdt);
      } else if (e.hp < e.maxHp * 0.35) this.fx.burn(x, 2, z, 0.35, fdt);
      if (picked) ring(x, z, kind === "mbt" ? 4.6 : 4);
    }
    const live: THREE.InstancedMesh[] = [];
    for (const s of [0, 1]) {
      for (const a of this.infShadow[s]) live.push(...a);
      for (const a of this.mid[s] ?? []) for (const b of a ?? []) for (const im of b ?? []) if (im) live.push(im);
    }
    for (const im of live) {
      im.count = counts.get(im) ?? 0;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    for (const s of [0, 1])
      for (const a of this.inf[s]) for (const b of a) for (const im of b) {
        im.count = counts.get(im) ?? 0;
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
      }
    for (const s of [0, 1])
      for (const v of Object.values(this.veh[s]))
        for (const im of [v.hull, v.turret, v.barrel]) {
          im.count = counts.get(im) ?? 0;
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
        }
    this.selRings.count = rings;
    this.selRings.instanceMatrix.needsUpdate = true;
    // order lines for the selected squads
    const lp = this.orderLines.geometry.attributes.position as THREE.BufferAttribute;
    const lc = this.orderLines.geometry.attributes.color as THREE.BufferAttribute;
    let nl = 0;
    for (const id of selected) {
      const s = w.squads.get(id);
      if (!s || nl >= 120) continue;
      const [cx, cz] = w.centroid(s);
      const goal = s.order.t === "attack" ? w.ent(s.order.target) : null;
      const [gx, gz] = goal ? [goal.x, goal.z] : s.order.t === "fireAt" ? [s.order.x, s.order.z] : [s.goalX, s.goalZ];
      if (Math.hypot(gx - cx, gz - cz) < 300) continue;
      const c = s.order.t === "attack" || s.order.t === "fireAt" ? [1, 0.45, 0.38] : s.order.t === "move" || s.order.t === "retreat" ? [0.45, 0.9, 0.55] : [1, 0.85, 0.45];
      lp.setXYZ(nl * 2, cx * M, 0.3, cz * M);
      lp.setXYZ(nl * 2 + 1, gx * M, 0.3, gz * M);
      lc.setXYZ(nl * 2, c[0], c[1], c[2]);
      lc.setXYZ(nl * 2 + 1, c[0], c[1], c[2]);
      nl++;
    }
    this.orderLines.geometry.setDrawRange(0, nl * 2);
    lp.needsUpdate = true;
    lc.needsUpdate = true;
    // capture points
    w.points.forEach((p, i) => {
      const f = this.flags[i];
      f.meshes.forEach((m, j) => (m.visible = j === p.owner + 1));
      (f.ring.material as THREE.MeshBasicMaterial).color.set(p.owner === -1 ? "#eeeadc" : SIDE_HEX[p.owner]);
      const prog = Math.round((p.progress / 300) * 60) / 60;
      if (prog !== f.prog) {
        f.prog = prog;
        f.arc.geometry.dispose();
        const R = p.r * M;
        f.arc.geometry = new THREE.RingGeometry(R + 0.1, R + 0.9, 64, 1, Math.PI / 2, Math.max(0.001, Math.abs(prog) * Math.PI * 2)).rotateX(-Math.PI / 2);
        (f.arc.material as THREE.MeshBasicMaterial).color.set(SIDE_HEX[prog >= 0 ? 0 : 1]);
      }
    });
    // order markers
    for (const m of this.markers) {
      const a = (this.time - m.t0) / 0.7;
      m.mesh.visible = a < 1;
      if (a < 1) {
        const s = 1 + a * 2.5;
        m.mesh.scale.set(s, 1, s);
        (m.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - a;
      }
    }
    this.fx.update(fdt);
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    this.fpsT += dt;
    this.adapt(dt);
    if (this.fpsT >= 1) {
      this.fps = this.frames / this.fpsT;
      this.frames = 0;
      this.fpsT = 0;
    }
  }

  /** pick the soldiers nearest the camera for the detailed models; at most one new model is built a frame */
  private chooseHeroes() {
    const w = this.war;
    const cam = this.camera.position;
    const near: [number, number][] = [];
    this.camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    if (this.heroCap > 0)
      for (const e of w.ents) {
        if (e.cls !== "inf") continue;
        const i = e.id - 1;
        if (!e.alive && (this.deadAt[i] === undefined || this.time - this.deadAt[i] > 150)) continue;
        const dx = e.x * M - cam.x;
        const dz = e.z * M - cam.z;
        // the ones already detailed keep it a little longer, so models don't flicker at the edge
        const d = Math.sqrt(dx * dx + dz * dz + cam.y * cam.y) - (this.heroes.has(i) ? 4 : 0);
        if (d >= this.heroDist) continue;
        // only the ones on screen
        this.sphere.center.set(e.x * M, 0.9, e.z * M);
        if (this.frustum.intersectsSphere(this.sphere)) near.push([d, i]);
      }
    near.sort((a, b) => a[0] - b[0]);
    const want = new Set(near.slice(0, this.heroCap).map((n) => n[1]));
    const gone: number[] = [];
    for (const [i, h] of this.heroes) {
      if (want.has(i)) continue;
      gone.push(i);
      h.root.visible = false;
      const key = this.heroKey.get(h)!;
      const free = this.heroFree.get(key) ?? [];
      free.push(h);
      this.heroFree.set(key, free);
    }
    for (const i of gone) this.heroes.delete(i);
    let built = 0;
    for (const i of want) {
      if (this.heroes.has(i)) continue;
      const e = w.ent(i + 1);
      if (!e) continue;
      const side = e.side as 0 | 1;
      const kind = e.kind === "at" ? "at" : "rifle";
      const variant = e.id % TROOPER_VARIANTS[kind];
      const key = side + "|" + kind + "|" + variant;
      let h = this.heroFree.get(key)?.pop();
      if (!h) {
        // models are built ahead of time when the page is idle; building one here (slow) is only a late fallback
        if (!hasTrooperTemplate(side, kind, variant) && (this.time < 10 || built++ > 0)) continue;
        h = new Hero(trooperTemplate(side, kind, variant), kind, this.q.shadows > 0 && this.heroShadows);
        this.heroKey.set(h, key);
        this.scene.add(h.root);
      }
      h.root.visible = true;
      this.heroes.set(i, h);
    }
  }

  /** takes a knee when pinned down, or when holding a position in cover and fighting */
  private kneels(e: Ent, i: number) {
    if (!e.alive || e.moving) return false;
    if (e.sup > 0.6) return true;
    return e.still > 12 && this.time - (this.lastShot[i] ?? -99) < 8 && (inForest(e.x, e.z) || nearHouse(e.x, e.z));
  }

  private poseHero(h: Hero, e: Ent, i: number, x: number, z: number, facing: number, dt: number, kneel: boolean) {
    const st = this.heroState;
    const died = this.deadAt[i];
    st.alive = e.alive;
    st.deadFor = e.alive ? 0 : this.time - (died ?? this.time - 5);
    st.moving = e.alive && e.moving;
    st.speed = e.speed * 0.1; // cm a tick at 10 ticks a second, in m/s
    st.aim = 0;
    const shot = this.time - (this.lastShot[i] ?? -99);
    st.crouch = kneel;
    const rl = (KINDS as unknown as Record<string, { weapon?: { reload: number } }>)[e.kind]?.weapon?.reload ?? 35;
    st.reload = e.alive && e.reload > 0 ? 1 - e.reload / rl : -1;
    st.shotAge = shot;
    st.hitAge = this.time - (this.lastHit[i] ?? -99);
    st.fall = e.id % 3 === 0 ? -1 : 1;
    h.root.position.set(x, 0, z);
    h.root.rotation.y = facing;
    h.update(st, dt);
  }

  /**
   * Draw one soldier of each side and kind once, out of sight under the ground, so the graphics chip compiles their
   * shaders now rather than stalling the first time the camera comes close.
   */
  private warmShaders() {
    if (this.disposed) return;
    const warm: Hero[] = [];
    for (const side of [0, 1] as const)
      for (const kind of ["rifle", "at"] as const) {
        const h = new Hero(trooperTemplate(side, kind, 0), kind, this.q.shadows > 0 && this.heroShadows);
        h.root.position.set(this.rig.x, -40, this.rig.z);
        this.scene.add(h.root);
        warm.push(h);
      }
    this.pending.push({ at: this.time + 1.5, run: () => warm.forEach((h) => this.scene.remove(h.root)) });
  }

  /** how many soldiers are drawn fully modelled right now */
  get detailed() {
    return this.heroes.size;
  }

  /** keep the frame rate up on weak graphics chips by lowering the render resolution (down to 60%) */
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

  stats(): ViewStats {
    const i = this.renderer.info.render;
    return { fps: Math.round(this.fps), calls: i.calls, triangles: i.triangles, particles: this.fx.particles, res: Math.round(this.resScale * 100), level: this.q.level, heroes: this.heroes.size };
  }

  dispose() {
    this.disposed = true;
    this.stopPrewarm();
    this.stopMid();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
    });
  }
}

export { KINDS };
