// The realm around the colony: a landscape about 2.6 km across beyond the town's own valley, with room for a
// kingdom — villages with their farms, a gold mine and an iron mine, castles, army camps, forests, the river with its
// bridges, roads joining everything to the town, and mountains on the horizon.
//
// The realm grows with the colony: every place is tied to a level the player has really reached (the Town Hall for
// villages, the mines for the mine workings, the Barracks for army camps, Towers and Walls for castles). A place not
// yet reached is shown as staked, unclaimed land with what it needs. Looks only: the economy, construction and battles
// are unchanged (the town's own layout, which battles use, is untouched).

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Building, Unit } from "../../game/rules";
import { buildingModel, cottageModel, plotModel, stallModel, WallRing, wellModel, type HouseStyle } from "../buildings";
import type { Environment } from "../environment";
import { treeAsset } from "../foliage";
import { fbm2, plain, rand, tex } from "../kit";
import type { Quality } from "../quality";
import { createProceduralUnit, type TeamLook, type UnitAnimState, type UnitVisual } from "../soldiers";
import { lowTree } from "../war/models";

/** half the realm's width, metres */
export const REALM_HALF = 1300;
/** inside this (the town's valley) the colony's own landscape is drawn */
const INNER = 98;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ shared helpers (also used by the town view)

/**
 * Bake a group of static scenery into one mesh per material (the materials are shared from the kit's cache), so a
 * whole village costs a handful of draw calls instead of hundreds.
 */
export function mergeStatic(root: THREE.Object3D, shadows: boolean): THREE.Group {
  root.updateMatrixWorld(true);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const own: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible || Array.isArray(m.material)) return;
    if (m.material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      // waving flags and the like animate in the mesh's own space: keep them whole
      const c = new THREE.Mesh(m.geometry, m.material);
      m.matrixWorld.decompose(c.position, c.quaternion, c.scale);
      c.castShadow = shadows;
      own.push(c);
      return;
    }
    let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g = g.applyMatrix4(m.matrixWorld);
    const list = byMat.get(m.material) ?? [];
    list.push(g);
    byMat.set(m.material, list);
  });
  const out = new THREE.Group();
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  if (own.length) out.add(...own);
  return out;
}

/** crop rows for a field: wheat, young green crops, ploughed earth or cabbages, as a tiling texture */
const fieldTex = new Map<number, THREE.CanvasTexture>();
export function fieldTexture(kind: number): THREE.CanvasTexture {
  let t = fieldTex.get(kind % 4);
  if (t) return t;
  const N = 256;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  // soil, crop, crop highlight: muted, as fields look from a hill
  const [soil, crop, hi] = [
    ["#7d6847", "#b89a56", "#cdb172"], // ripe wheat
    ["#6e5a40", "#6f8a44", "#86a05a"], // young barley
    ["#6a5440", "#5a4632", "#7a6248"], // ploughed
    ["#6e5a40", "#5d7d48", "#77965c"], // cabbages
  ][kind % 4];
  g.fillStyle = soil;
  g.fillRect(0, 0, N, N);
  const rnd = rand(kind * 31 + 7);
  for (let y = 0; y < N; y += 16) {
    for (let x = 0; x < N; x += 2) {
      const wob = Math.sin((x + y) * 0.05) * 1.2;
      const k = kind % 4;
      if (k === 2) {
        g.fillStyle = rnd() > 0.5 ? crop : hi;
        g.fillRect(x, y + 5 + wob, 2, 4 + rnd() * 3);
        continue;
      }
      if (k === 3 && x % 10 !== 0) continue;
      g.globalAlpha = 0.55 + rnd() * 0.45;
      g.fillStyle = rnd() > 0.6 ? hi : crop;
      if (k === 3) {
        g.beginPath();
        g.arc(x + 3, y + 8 + wob, 3 + rnd() * 1.5, 0, Math.PI * 2);
        g.fill();
      } else g.fillRect(x, y + 2 + wob + rnd() * 2, 2, 9 + rnd() * 4);
    }
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = rnd() > 0.5 ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.06)";
    g.fillRect(rnd() * N, rnd() * N, 2 + rnd() * 3, 2 + rnd() * 3);
  }
  t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  fieldTex.set(kind % 4, t);
  return t;
}

const fieldMats = new Map<number, THREE.MeshStandardMaterial>();
function fieldMat(kind: number) {
  let m = fieldMats.get(kind);
  if (!m) fieldMats.set(kind, (m = new THREE.MeshStandardMaterial({ map: fieldTexture(kind), roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1 })));
  return m;
}

// ------------------------------------------------------------------ the places

export type SiteKind = "village" | "goldmine" | "ironmine" | "castle" | "camp";

export interface RealmSite {
  id: string;
  name: string;
  kind: SiteKind;
  x: number;
  z: number;
  /** radius of its flattened ground */
  r: number;
  /** what it needs, e.g. "Town Hall 4" */
  need: string;
  /** built now (from the colony's levels) */
  built: boolean;
  /** how developed it is (drives its size and the buildings' level) */
  level: number;
}

interface SiteRule {
  id: string;
  name: string;
  kind: SiteKind;
  r: number;
  /** which building and level it needs */
  b: Building;
  at: number;
  /** the level its buildings show, from the colony's levels */
  lvl: (L: number[]) => number;
}

const NEED_NAME: Partial<Record<Building, string>> = {
  [Building.TownHall]: "Town Hall",
  [Building.GoldMine]: "Gold Mine",
  [Building.IronMine]: "Iron Mine",
  [Building.Barracks]: "Barracks",
  [Building.Tower]: "Tower",
  [Building.Wall]: "Wall",
};

const VILLAGES = ["Oakford", "Millbrook", "Ashby", "Thornfield", "Kingsmead", "Harrowgate", "Wrenwick", "Stonebridge"];
const VILLAGE_TH = [1, 2, 3, 4, 5, 6, 8, 10];
const RULES: SiteRule[] = [
  ...VILLAGES.map((name, i): SiteRule => ({ id: `village-${i}`, name, kind: "village", r: 46, b: Building.TownHall, at: VILLAGE_TH[i], lvl: (L) => L[Building.TownHall] })),
  { id: "goldmine", name: "Goldvein Mine", kind: "goldmine", r: 34, b: Building.GoldMine, at: 1, lvl: (L) => L[Building.GoldMine] },
  { id: "ironmine", name: "Ironcrag Mine", kind: "ironmine", r: 34, b: Building.IronMine, at: 1, lvl: (L) => L[Building.IronMine] },
  { id: "camp-0", name: "Field Camp", kind: "camp", r: 36, b: Building.Barracks, at: 1, lvl: (L) => L[Building.Barracks] },
  { id: "camp-1", name: "Eastmarch Garrison", kind: "camp", r: 36, b: Building.Barracks, at: 5, lvl: (L) => L[Building.Barracks] },
  { id: "castle-0", name: "Northwatch Castle", kind: "castle", r: 44, b: Building.Tower, at: 2, lvl: (L) => Math.max(L[Building.Tower], L[Building.Wall]) },
  { id: "castle-1", name: "Highmoor Keep", kind: "castle", r: 44, b: Building.Tower, at: 5, lvl: (L) => Math.max(L[Building.Tower], L[Building.Wall]) },
  { id: "castle-2", name: "Raven's Hold", kind: "castle", r: 44, b: Building.Wall, at: 7, lvl: (L) => Math.max(L[Building.Tower], L[Building.Wall]) },
];

/** where each kind of place goes: [nearest, furthest] from the town, metres */
const RANGE: Record<SiteKind, [number, number]> = {
  village: [190, 760],
  goldmine: [320, 520],
  ironmine: [320, 560],
  camp: [230, 460],
  castle: [520, 920],
};

// ------------------------------------------------------------------ the realm

interface SiteView {
  site: RealmSite;
  group: THREE.Group;
  key: string;
  smoke: THREE.Vector3[];
  people: { vis: UnitVisual; x: number; z: number; yaw: number; next: number; state: UnitAnimState }[];
}

export class Realm {
  readonly group = new THREE.Group();
  readonly sites: RealmSite[] = [];
  private views = new Map<string, SiteView>();
  private roads: [number, number][][] = [];
  private flat: { x: number; z: number; r: number; h: number }[] = [];
  private river: boolean;
  private farTrees: THREE.InstancedMesh[] = [];
  private shadows: boolean;

  constructor(
    private env: Environment,
    private seed: number,
    private q: Quality,
  ) {
    this.river = env.spec.water !== "none";
    this.shadows = q.shadows > 0;
    this.placeSites();
    this.group.add(this.terrain());
    if (this.river) this.group.add(this.water());
    this.group.add(this.roadMeshes());
    this.group.add(...this.forests());
  }

  // ---------------------------------------------------------------- height

  /** the river's line beyond the valley (the same river that runs past the town) */
  private riverZ(x: number) {
    return this.env.ground.riverZ(x) + Math.sin(x * 0.006 + this.seed) * 40 * smooth(INNER, 300, Math.abs(x));
  }

  /** the realm's own land, before places are levelled */
  private wild(x: number, z: number): number {
    const r = Math.hypot(x, z);
    let h = 6 + fbm2(x * 0.0032 + this.seed * 0.7, z * 0.0032 - 3.1, 5) * 26 + fbm2(x * 0.013 + 5, z * 0.013 + 2, 3) * 4;
    // a few long ridges
    h += Math.max(0, 1 - Math.abs(fbm2(x * 0.0018 - 7, z * 0.0018 + 4, 3)) * 4) * 22 * smooth(250, 500, r);
    // mountains round the edge of the realm
    h += smooth(880, 1250, r) * (70 + fbm2(x * 0.006 + 9, z * 0.006, 4) * 50);
    if (this.river) {
      const dz = Math.abs(z - this.riverZ(x));
      const bank = 1 - smooth(9, 30, dz);
      h = h * (1 - bank) - bank * 1.6;
    }
    return h;
  }

  /** ground height anywhere: the town's valley inside, the realm outside, blended between */
  heightAt(x: number, z: number): number {
    const m = Math.max(Math.abs(x), Math.abs(z));
    if (m <= INNER) return this.env.ground.heightAt(x, z);
    let h = this.wild(x, z);
    // the places stand on levelled ground
    for (const f of this.flat) {
      const d = Math.hypot(x - f.x, z - f.z);
      if (d < f.r + 30) h += (f.h - h) * (1 - smooth(f.r, f.r + 30, d));
    }
    const k = smooth(INNER, 150, m);
    return this.env.ground.heightAt(x, z) * (1 - k) + h * k;
  }

  // ---------------------------------------------------------------- where things go

  private placeSites() {
    const rnd = rand(this.seed * 131 + 17);
    const taken: { x: number; z: number; r: number }[] = [];
    for (const rule of RULES) {
      const [r0, r1] = RANGE[rule.kind];
      let best: [number, number] | null = null;
      for (let k = 0; k < 400 && !best; k++) {
        const a = rnd() * Math.PI * 2;
        const d = r0 + rnd() * (r1 - r0);
        const x = Math.cos(a) * d;
        const z = Math.sin(a) * d;
        if (this.river && Math.abs(z - this.riverZ(x)) < rule.r + 45) continue;
        if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + rule.r + 90)) continue;
        // mines want hills, the rest want gentle ground
        const h = this.wild(x, z);
        if ((rule.kind === "goldmine" || rule.kind === "ironmine") && h < 6 && k < 300) continue;
        best = [x, z];
      }
      const [x, z] = best ?? [r0, 0];
      taken.push({ x, z, r: rule.r });
      this.flat.push({ x, z, r: rule.r, h: Math.max(0.5, this.wild(x, z)) });
      this.sites.push({ id: rule.id, name: rule.name, kind: rule.kind, x, z, r: rule.r, need: `${NEED_NAME[rule.b]} ${rule.at}`, built: false, level: 0 });
    }
    // roads: from the town's south or east gate, out along the gate road, then on to each place
    for (const s of this.sites) {
      const gate: [number, number] = Math.abs(s.x) > Math.abs(s.z) || s.z > 0 ? [Math.sign(s.x || 1) * 34, Math.sin(34 * 0.06) * 2.5] : [Math.sin(-34 * 0.05) * 3, -34];
      const out: [number, number] = [gate[0] * 2.6, gate[1] * 2.6];
      const pts: [number, number][] = [];
      const leg = (a: [number, number], b: [number, number], wob: number) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.max(2, Math.ceil(len / 5));
        const px = -(b[1] - a[1]) / len;
        const pz = (b[0] - a[0]) / len;
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          const w = Math.sin(t * Math.PI) * wob * Math.sin(t * 7 + s.x * 0.01);
          pts.push([a[0] + (b[0] - a[0]) * t + px * w, a[1] + (b[1] - a[1]) * t + pz * w]);
        }
      };
      leg(gate, out, 2);
      leg(out, [s.x - Math.sign(s.x - out[0]) * s.r * 0.6, s.z - Math.sign(s.z - out[1]) * s.r * 0.6], 18);
      this.roads.push(pts);
    }
  }

  // ---------------------------------------------------------------- the land

  private terrain(): THREE.Mesh {
    // a grid that is denser near the town (where the camera usually is) and coarser towards the horizon
    const seg = { low: 170, medium: 230, high: 300 }[this.q.level];
    const geo = new THREE.PlaneGeometry(2, 2, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const warp = (u: number) => Math.sign(u) * Math.pow(Math.abs(u), 1.7) * REALM_HALF;
    for (let i = 0; i < pos.count; i++) {
      const x = warp(pos.getX(i));
      const z = warp(pos.getZ(i));
      const inside = Math.max(Math.abs(x), Math.abs(z)) < INNER - 1;
      // inside the valley the town's own ground is drawn: tuck this one just under it
      pos.setXYZ(i, x, inside ? this.env.ground.heightAt(x, z) - 0.5 : this.heightAt(x, z), z);
      uv.setXY(i, x / 5, z / 5);
    }
    geo.computeVertexNormals();
    const s = this.env.spec;
    const mat = new THREE.MeshStandardMaterial({ map: tex(s.ground, "diff"), normalMap: tex(s.ground, "nor"), roughnessMap: tex(s.ground, "rough"), color: s.groundTint });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vWPos;
          float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
            return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }`,
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          // break up tiling, and colour the land as it is: meadow, darker woodland ground, rock and snow up high
          vec4 big = texture2D(map, vMapUv * 0.11);
          diffuseColor.rgb = mix(diffuseColor.rgb, big.rgb * diffuse, 0.5);
          float macro = vnoise(vWPos.xz * 0.012) * 0.6 + vnoise(vWPos.xz * 0.05) * 0.4;
          diffuseColor.rgb *= mix(0.74, 1.12, macro);
          float rock = smoothstep(26.0, 60.0, vWPos.y + vnoise(vWPos.xz * 0.04) * 12.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.41, 0.39) * (0.8 + macro * 0.3), rock);
          float snow = smoothstep(95.0, 125.0, vWPos.y + vnoise(vWPos.xz * 0.03) * 14.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 0.97), snow);`,
        );
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = "realm-terrain";
    return mesh;
  }

  private water(): THREE.Group {
    const g = new THREE.Group();
    const ice = this.env.spec.water === "ice";
    const mat = new THREE.MeshStandardMaterial({ color: ice ? "#c9dde6" : "#2d464e", roughness: ice ? 0.2 : 0.08, metalness: 0.1, transparent: !ice, opacity: ice ? 1 : 0.9 });
    // the river beyond the valley, both ways (the valley draws its own stretch)
    for (const [a, b] of [[-REALM_HALF, -INNER + 2], [INNER - 2, REALM_HALF]]) {
      const n = 220;
      const geo = new THREE.PlaneGeometry(1, 1, n, 1);
      const p = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const t = p.getX(i) + 0.5;
        const x = a + (b - a) * t;
        const side = p.getY(i) > 0 ? 1 : -1;
        p.setXYZ(i, x, -0.95, this.riverZ(x) + side * 17);
      }
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      mat.side = THREE.DoubleSide;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  private roadMeshes(): THREE.Group {
    const g = new THREE.Group();
    const s = this.env.spec;
    const dirt = tex("rocky_trail", "diff");
    const mat = new THREE.MeshStandardMaterial({ map: dirt, color: s.dirtTint, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const stone = plain("#8a8379", 0.9);
    const wood = plain("#6b4f36", 0.85);
    const bridges = new THREE.Group();
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (const pts of this.roads) {
      const base = pos.length / 3;
      let along = 0;
      let wet: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x, z] = pts[i];
        const [nx, nz] = pts[Math.min(pts.length - 1, i + 1)];
        const [px, pz] = pts[Math.max(0, i - 1)];
        let dx = nx - px;
        let dz = nz - pz;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l;
        dz /= l;
        if (i > 0) along += Math.hypot(x - px, z - pz);
        const overWater = this.river && Math.abs(z - this.riverZ(x)) < 19;
        if (overWater) wet.push(i);
        for (const side of [-1, 1]) {
          const ex = x - dz * side * 2.1;
          const ez = z + dx * side * 2.1;
          const y = overWater ? 0.75 : this.heightAt(ex, ez) + 0.06;
          pos.push(ex, y, ez);
          uv.push(side > 0 ? 1 : 0, along / 5);
        }
        if (i > 0) {
          const a = base + (i - 1) * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
        // a bridge where the road crosses the river: deck, rails and stone piers
        if ((!overWater || i === pts.length - 1) && wet.length) {
          const [x0, z0] = pts[Math.max(0, wet[0] - 1)];
          const [x1, z1] = pts[Math.min(pts.length - 1, wet[wet.length - 1] + 1)];
          const len = Math.hypot(x1 - x0, z1 - z0);
          const yaw = Math.atan2(x1 - x0, z1 - z0);
          const br = new THREE.Group();
          br.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
          br.rotation.y = yaw;
          br.add(new THREE.Mesh(new THREE.BoxGeometry(5, 0.4, len + 2), wood).translateY(0.6));
          for (const sx of [-2.4, 2.4]) br.add(new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.9, len + 2), wood).translateY(1.2).translateX(sx));
          for (let k = -1; k <= 1; k++) br.add(new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.2, 2.2), stone).translateY(-0.9).translateZ((k * len) / 3));
          bridges.add(br);
          wet = [];
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    g.add(m);
    g.add(mergeStatic(bridges, this.shadows));
    return g;
  }

  /** is this spot clear of places, roads and the river (for trees) */
  private clear(x: number, z: number, pad: number) {
    if (Math.max(Math.abs(x), Math.abs(z)) < INNER + 6) return false;
    if (this.river && Math.abs(z - this.riverZ(x)) < 22 + pad) return false;
    for (const s of this.sites) if (Math.hypot(x - s.x, z - s.z) < s.r + 14 + pad) return false;
    return true;
  }
  private nearRoad(x: number, z: number, d: number) {
    for (const pts of this.roads)
      for (let i = 0; i < pts.length; i += 2) if (Math.abs(pts[i][0] - x) < d && Math.abs(pts[i][1] - z) < d) return true;
    return false;
  }

  /** woods across the realm: detailed trees near the town, light ones further out (one instanced mesh per kind) */
  private forests(): THREE.Object3D[] {
    const rnd = rand(this.seed * 977 + 3);
    const veg = Math.max(0.5, this.q.vegetation);
    const nearN = Math.round({ low: 260, medium: 460, high: 700 }[this.q.level] * veg);
    const farN = Math.round({ low: 1400, medium: 2400, high: 3600 }[this.q.level] * veg);
    const out: THREE.Object3D[] = [];
    // woods: patches of a few dozen to a few hundred metres across
    const woods: [number, number, number][] = [];
    for (let k = 0; k < 400 && woods.length < 34; k++) {
      const a = rnd() * Math.PI * 2;
      const d = INNER + 40 + Math.sqrt(rnd()) * (REALM_HALF - 200);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (!this.clear(x, z, 10)) continue;
      woods.push([x, z, 50 + rnd() * 130]);
    }
    const spots = (n: number, r0: number, r1: number) => {
      const list: [number, number, number, number][] = [];
      const inRange = woods.filter(([x, z]) => Math.hypot(x, z) > r0 - 120 && Math.hypot(x, z) < r1 + 120);
      for (let k = 0; k < n * 8 && list.length < n; k++) {
        let x: number;
        let z: number;
        if (rnd() < 0.85 && inRange.length) {
          const [wx, wz, wr] = inRange[Math.floor(rnd() * inRange.length)];
          const a = rnd() * Math.PI * 2;
          const d = Math.sqrt(rnd()) * wr * (0.75 + fbm2(Math.cos(a) * 3 + wx, Math.sin(a) * 3) * 0.3);
          x = wx + Math.cos(a) * d;
          z = wz + Math.sin(a) * d;
        } else {
          const a = rnd() * Math.PI * 2;
          const d = r0 + Math.sqrt(rnd()) * (r1 - r0);
          x = Math.cos(a) * d;
          z = Math.sin(a) * d;
        }
        const rr = Math.hypot(x, z);
        if (rr < r0 || rr > r1) continue;
        if (!this.clear(x, z, 0) || this.nearRoad(x, z, 6)) continue;
        const y = this.heightAt(x, z);
        if (y > 70) continue; // the bare mountain tops
        list.push([x, y, z, 0.8 + rnd() * 0.6]);
      }
      return list;
    };
    const o = new THREE.Object3D();
    const fill = (im: THREE.InstancedMesh, list: [number, number, number, number][], k = 1) => {
      list.forEach(([x, y, z, s], i) => {
        o.position.set(x, y - 0.2, z);
        o.rotation.set(0, (i * 2.39996) % 6.283, 0);
        o.scale.setScalar(s * k);
        o.updateMatrix();
        im.setMatrixAt(i, o.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
    };
    // near: the same detailed trees as the valley
    const near = spots(nearN, INNER + 8, 420);
    for (const [kind, part] of [["broadleaf", near.filter((_, i) => i % 3)], ["pine", near.filter((_, i) => !(i % 3))]] as const) {
      const t = treeAsset(kind, this.env.spec.hue, kind === "pine" ? 3 : 5);
      const trunk = new THREE.InstancedMesh(t.trunk, t.trunkMat, part.length);
      fill(trunk, part);
      trunk.castShadow = this.shadows;
      out.push(trunk);
      if (t.crown && t.crownMat) {
        const crown = new THREE.InstancedMesh(t.crown, t.crownMat, part.length);
        fill(crown, part);
        crown.castShadow = this.shadows;
        out.push(crown);
      }
    }
    // far: light trees (they are a few pixels tall from here), in map chunks so those off screen aren't drawn
    const far = spots(farN, 380, REALM_HALF - 60);
    const lmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const geos = { broadleaf: lowTree("broadleaf", 1), pine: lowTree("pine", 1) };
    const CH = 6;
    const cell = (v: number) => Math.min(CH - 1, Math.max(0, Math.floor(((v + REALM_HALF) / (2 * REALM_HALF)) * CH)));
    const chunks = new Map<string, [number, number, number, number][]>();
    far.forEach((t, i) => {
      const key = `${i % 2 ? "broadleaf" : "pine"}|${cell(t[0])}|${cell(t[2])}`;
      const list = chunks.get(key) ?? [];
      list.push(t);
      chunks.set(key, list);
    });
    for (const [key, part] of chunks) {
      const kind = key.split("|")[0] as "broadleaf" | "pine";
      const im = new THREE.InstancedMesh(geos[kind], lmat, part.length);
      fill(im, part, 1.6);
      im.castShadow = false;
      im.receiveShadow = true;
      im.userData.chunk = true;
      out.push(im);
      this.farTrees.push(im);
    }
    return out;
  }

  // ---------------------------------------------------------------- the colony's levels -> what stands in the realm

  /** build, grow or clear the realm's places for the colony's current levels */
  setLevels(levels: number[], style: HouseStyle, team: TeamLook) {
    const L = levels.map((v) => v ?? 0);
    RULES.forEach((rule, i) => {
      const site = this.sites[i];
      site.built = (L[rule.b] ?? 0) >= rule.at;
      site.level = site.built ? Math.max(1, rule.lvl(L)) : 0;
      const extra = rule.kind === "village" ? L[Building.Farm] : 0;
      const key = `${site.built ? site.level : 0}|${extra}|${style.color}|${style.crest}`;
      const old = this.views.get(site.id);
      if (old?.key === key) return;
      if (old) {
        this.group.remove(old.group);
        for (const p of old.people) this.group.remove(p.vis.root);
      }
      const v = this.buildSite(site, L, style, team, i);
      v.key = key;
      this.views.set(site.id, v);
      this.group.add(v.group);
      for (const p of v.people) this.group.add(p.vis.root);
    });
  }

  private buildSite(site: RealmSite, L: number[], style: HouseStyle, team: TeamLook, n: number): SiteView {
    const g = new THREE.Group();
    const view: SiteView = { site, group: g, key: "", smoke: [], people: [] };
    const rnd = rand(this.seed * 53 + n * 7919);
    const raw = new THREE.Group();
    const place = (o: THREE.Object3D, dx: number, dz: number, ry: number) => {
      const x = site.x + dx;
      const z = site.z + dz;
      o.position.set(x, this.heightAt(x, z), z);
      o.rotation.y = ry;
      raw.add(o);
      return o;
    };
    const smokeOf = (o: THREE.Object3D) => {
      const sm = o.userData.smoke as THREE.Vector3 | undefined;
      if (sm) {
        o.updateMatrix();
        view.smoke.push(sm.clone().applyMatrix4(o.matrix));
      }
    };
    if (!site.built) {
      // unclaimed land: a staked plot and a marker post
      place(plotModel(Math.min(10, site.r * 0.25)), 0, 0, 0);
      const post = new THREE.Group();
      post.add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 4.2, 6).translate(0, 2.1, 0), plain("#6b4f36", 0.85)));
      post.add(new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 0.06).translate(0.8, 3.5, 0), plain("#d9cfb4", 0.8)));
      place(post, 0, 0, rnd() * 6);
      g.add(mergeStatic(raw, this.shadows));
      return view;
    }
    const lvl = Math.min(10, site.level);
    const tier = (lvl >= 7 ? 2 : lvl >= 4 ? 1 : 0) as 0 | 1 | 2;
    if (site.kind === "village") {
      // a green with a well and stalls, cottages round it facing in, fields beyond
      place(wellModel(), 0, 0, rnd() * 6);
      for (let i = 0; i < Math.min(3, 1 + Math.floor(lvl / 3)); i++) place(stallModel(i + n, style.color), 5 + i * 2.8, -4 + i * 0.5, -0.3);
      const homes = Math.min(16, 5 + lvl);
      for (let i = 0; i < homes; i++) {
        const a = (i / homes) * Math.PI * 2 + rnd() * 0.25;
        const d = 12 + (i % 2) * 8 + rnd() * 4;
        const c = cottageModel(n * 31 + i, tier);
        const o = place(c, Math.cos(a) * d, Math.sin(a) * d, Math.atan2(-Math.cos(a), -Math.sin(a)) + Math.PI / 2 + (rnd() - 0.5) * 0.3);
        if (rnd() > 0.4) smokeOf(o);
      }
      // a storehouse at the bigger villages
      if (lvl >= 5) place(buildingModel(Building.Storage, Math.max(1, lvl - 2), style, n + 3).group, -6, 8, rnd() * 6);
      // farms: a patchwork of fields on the far side from the town, more as the colony's farms grow
      const fields = Math.min(14, 3 + (L[Building.Farm] ?? 0));
      const away = Math.atan2(site.z, site.x);
      const ux = Math.cos(away);
      const uz = Math.sin(away);
      const byKind = new Map<number, THREE.BufferGeometry[]>();
      for (let i = 0; i < fields; i++) {
        const row = Math.floor(i / 5);
        const col = (i % 5) - 2;
        const fw = 15;
        const fd = 11;
        // across the road away from the town: rows outward, columns sideways
        const ox = ux * (site.r * 0.62 + 8 + row * (fd + 1.6)) - uz * col * (fw + 1.6);
        const oz = uz * (site.r * 0.62 + 8 + row * (fd + 1.6)) + ux * col * (fw + 1.6);
        const kind = (i * 7 + n) % 4;
        const geo = this.fieldGeo(site.x + ox, site.z + oz, fw, fd, -away + Math.PI / 2);
        const list = byKind.get(kind) ?? [];
        list.push(geo);
        byKind.set(kind, list);
      }
      for (const [kind, list] of byKind) {
        const m = new THREE.Mesh(mergeGeometries(list, false)!, fieldMat(kind));
        m.receiveShadow = true;
        g.add(m);
        list.forEach((x) => x.dispose());
      }
    } else if (site.kind === "goldmine" || site.kind === "ironmine") {
      const b = site.kind === "goldmine" ? Building.GoldMine : Building.IronMine;
      place(buildingModel(b, lvl, style, n + 11).group, 0, 0, rnd() * 6);
      // spoil heaps, a second working, ore carts and the miners' huts
      const rock = plain(site.kind === "goldmine" ? "#8a7a5c" : "#5e5a56", 0.95);
      for (let i = 0; i < 3 + Math.floor(lvl / 3); i++) {
        const heap = new THREE.Mesh(new THREE.ConeGeometry(3 + rnd() * 3, 2 + rnd() * 2.5, 9), rock);
        place(heap, Math.cos(i * 2.1) * (14 + rnd() * 8), Math.sin(i * 2.1) * (14 + rnd() * 8), rnd() * 3);
      }
      if (lvl >= 4) place(buildingModel(b, Math.max(1, lvl - 3), style, n + 17).group, -16, 10, rnd() * 6);
      for (let i = 0; i < 3 + Math.floor(lvl / 4); i++) smokeOf(place(cottageModel(n * 17 + i, 0), 16 + i * 6, -14 + i * 3, rnd() * 6));
    } else if (site.kind === "camp") {
      // a palisade (stone once the barracks is big), the barracks, tents and soldiers drilling
      const ring = new WallRing(site.r * 0.72, lvl >= 6 ? 3 : 1, 12, n + 5);
      ring.group.position.set(site.x, this.heightAt(site.x, site.z), site.z);
      raw.add(ring.group);
      place(buildingModel(Building.Barracks, lvl, style, n + 21).group, -8, -6, rnd() * 6);
      const canvas = plain("#d8cdb2", 0.95);
      const pole = plain("#6b4f36", 0.85);
      for (let i = 0; i < 6 + lvl; i++) {
        const tent = new THREE.Group();
        tent.add(new THREE.Mesh(new THREE.ConeGeometry(2.1, 2.8, 4).rotateY(Math.PI / 4).translate(0, 1.4, 0), canvas));
        tent.add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.4, 5).translate(0, 1.7, 0), pole));
        const a = 0.6 + (i / (6 + lvl)) * Math.PI * 1.7;
        place(tent, Math.cos(a) * site.r * 0.5, Math.sin(a) * site.r * 0.5, a);
      }
      const drill = { low: 3, medium: 6, high: 9 }[this.q.level];
      for (let i = 0; i < drill; i++) {
        const vis = createProceduralUnit(i % 3 === 2 ? Unit.Archer : Unit.Spearman, team, 900 + n * 20 + i);
        vis.root.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o as THREE.Mesh).castShadow = this.q.level === "high") : null));
        const x = site.x + 6 + (i % 3) * 1.4;
        const z = site.z + 4 + Math.floor(i / 3) * 1.5;
        view.people.push({ vis, x, z, yaw: -Math.PI / 2, next: (i % 3) * 0.3, state: { moving: false, speed: 0, attackT: 99, hitT: 99, dead: false, deadT: 0, victory: false } });
      }
    } else {
      // a castle: a curtain wall at the realm's wall level, a keep, towers
      const ring = new WallRing(site.r * 0.75, Math.max(3, lvl), 14, n + 9);
      ring.group.position.set(site.x, this.heightAt(site.x, site.z), site.z);
      raw.add(ring.group);
      place(buildingModel(Building.TownHall, Math.max(4, lvl), style, n + 31).group, 0, 0, rnd() * 6);
      for (let i = 0; i < 2 + Math.floor(lvl / 4); i++) {
        const a = (i / (2 + Math.floor(lvl / 4))) * Math.PI * 2 + 0.7;
        place(buildingModel(Building.Tower, Math.max(2, lvl), style, n + 41 + i).group, Math.cos(a) * site.r * 0.45, Math.sin(a) * site.r * 0.45, a);
      }
      for (let i = 0; i < 4; i++) smokeOf(place(cottageModel(n * 13 + i, 2), -14 + i * 7, 14, Math.PI));
    }
    raw.updateMatrixWorld(true);
    g.add(mergeStatic(raw, this.shadows));
    return view;
  }

  /** a field following the ground (world space), with its crop rows */
  private fieldGeo(x: number, z: number, w: number, d: number, yaw: number): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(w, d, 6, 5).rotateX(-Math.PI / 2).rotateY(yaw);
    const p = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const wx = p.getX(k) + x;
      const wz = p.getZ(k) + z;
      p.setXYZ(k, wx, this.heightAt(wx, wz) + 0.08, wz);
      uv.setXY(k, uv.getX(k) * (w / 7), uv.getY(k) * (d / 7));
    }
    geo.computeVertexNormals();
    return geo;
  }

  // ---------------------------------------------------------------- each frame

  /** chimney smoke and the soldiers drilling in the camps (only when the camera is near enough to see them) */
  update(dt: number, time: number, cam: THREE.Vector3, puff: (at: THREE.Vector3) => void, fogFar = Infinity) {
    for (const im of this.farTrees) {
      const b = im.boundingSphere;
      if (b) im.visible = cam.distanceTo(b.center) - b.radius < fogFar;
    }
    for (const v of this.views.values()) {
      const d = Math.hypot(cam.x - v.site.x, cam.z - v.site.z);
      v.group.visible = Math.hypot(d, cam.y) - v.site.r < fogFar;
      if (d < 260 && Math.random() < dt * 1.2) {
        const s = v.smoke[Math.floor(Math.random() * v.smoke.length)];
        if (s) puff(s);
      }
      const near = d < 140;
      for (const p of v.people) {
        p.vis.root.visible = near;
        if (!near) continue;
        p.vis.root.position.set(p.x, this.heightAt(p.x, p.z), p.z);
        p.vis.root.rotation.y = p.yaw;
        p.state.attackT += dt;
        if (time > p.next) {
          p.next = time + 2.4;
          p.state.attackT = 0;
        }
        p.vis.update(dt, p.state);
      }
    }
  }

  /** the place nearest a ground point, if the point is on it */
  siteAt(x: number, z: number): RealmSite | null {
    for (const s of this.sites) if (Math.hypot(x - s.x, z - s.z) < s.r) return s;
    return null;
  }
}
