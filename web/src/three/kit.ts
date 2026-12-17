// Shared 3D toolkit: PBR materials from the CC0 textures in /public/textures (Poly Haven), geometry with UVs
// in real-world metres (so textures tile at the right size), and a builder that merges each model into a few
// draw calls.

import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const BASE = import.meta.env.BASE_URL;
const loader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();
let maxAniso = 4;

export function setMaxAnisotropy(n: number) {
  maxAniso = n;
  for (const t of texCache.values()) t.anisotropy = n;
}

/** Load one map of a texture set (diff, nor or rough), cached and set to repeat. */
export function tex(id: string, map: "diff" | "nor" | "rough"): THREE.Texture {
  const key = `${id}/${map}`;
  let t = texCache.get(key);
  if (!t) {
    t = loader.load(`${BASE}textures/${id}/${map}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    if (map === "diff") t.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, t);
  }
  return t;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();

/** A physically based material from a texture set, optionally tinted. */
export function pbr(id: string, opts: { tint?: string; normal?: number; rough?: number; metal?: number } = {}): THREE.MeshStandardMaterial {
  const key = `${id}|${opts.tint ?? ""}|${opts.normal ?? 1}|${opts.rough ?? 1}|${opts.metal ?? 0}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      map: tex(id, "diff"),
      normalMap: tex(id, "nor"),
      roughnessMap: tex(id, "rough"),
      roughness: opts.rough ?? 1,
      metalness: opts.metal ?? 0,
      color: new THREE.Color(opts.tint ?? "#ffffff"),
    });
    m.normalScale.setScalar(opts.normal ?? 1);
    matCache.set(key, m);
  }
  return m;
}

/** A plain material (metal, cloth, skin...). */
export function plain(color: string, rough = 0.8, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const key = `plain|${color}|${rough}|${metal}|${JSON.stringify(extra)}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
    matCache.set(key, m);
  }
  return m;
}

export const MAT = {
  stone: () => pbr("castle_wall_varriation", { tint: "#e6e2da" }),
  plasterStone: () => pbr("plastered_stone_wall", { tint: "#e8dfcf" }),
  wood: () => pbr("wood_planks", { tint: "#b08a66" }),
  darkWood: () => pbr("wood_planks", { tint: "#7a5a40" }),
  logs: () => pbr("wood_planks", { tint: "#9a7656", normal: 1.4 }),
  charred: () => pbr("wood_planks", { tint: "#2a2420", normal: 0.6 }),
  thatch: () => pbr("thatch_roof_angled", { tint: "#d6c39a" }),
  tiles: () => pbr("clay_roof_tiles_02", { tint: "#c9a08a" }),
  rock: () => pbr("rock_face", { tint: "#b9b2a6" }),
  dirt: () => pbr("rocky_trail", { tint: "#a08a70" }),
  sandstone: () => pbr("plastered_stone_wall", { tint: "#e3c9a0" }),
  iron: () => plain("#3b3d40", 0.45, 0.85),
  steel: () => plain("#a7adb4", 0.32, 0.9),
  gold: () => plain("#c9a14a", 0.28, 1),
  rope: () => plain("#8a7356", 0.95),
  glow: () => plain("#ff8a2a", 0.6, 0, { emissive: new THREE.Color("#ff6a10"), emissiveIntensity: 2.2 }),
  darkness: () => plain("#0b0a09", 1),
};

// ------------------------------------------------------------------ geometry in metres

function scaleFaceUVs(geo: THREE.BufferGeometry, faces: [number, number][], tile: number) {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const per = uv.count / faces.length;
  for (let f = 0; f < faces.length; f++) {
    const [su, sv] = faces[f];
    for (let i = f * per; i < (f + 1) * per; i++) uv.setXY(i, (uv.getX(i) * su) / tile, (uv.getY(i) * sv) / tile);
  }
  uv.needsUpdate = true;
}

/** Box with textures tiling every `tile` metres on each face. */
export function box(w: number, h: number, d: number, tile = 2): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z
  scaleFaceUVs(g, [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]], tile);
  return g;
}

export function cylinder(rTop: number, rBottom: number, h: number, seg = 16, tile = 2, open = false): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, open);
  const circ = Math.PI * 2 * Math.max(rTop, rBottom);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * circ) / tile, (uv.getY(i) * h) / tile);
  return g;
}

export function cone(r: number, h: number, seg = 16, tile = 2): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(r, h, seg, 1, true);
  const slant = Math.hypot(r, h);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * Math.PI * 2 * r) / tile, (uv.getY(i) * slant) / tile);
  return g;
}

/** Triangular gable end (in the XY plane, base on y=0), extruded `depth` along z. */
export function gable(w: number, h: number, depth: number, tile = 2): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(0, h);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / tile, uv.getY(i) / tile);
  return g;
}

/** A lumpy rock: displaced icosahedron. */
export function rockGeo(seed: number, detail = 3): THREE.BufferGeometry {
  // weld the icosahedron's vertices so the rock gets smooth normals instead of flat facets
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute("normal");
  ico.deleteAttribute("uv");
  const g = mergeVertices(ico);
  const p = g.attributes.position as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise3(v.x * 1.7 + seed, v.y * 1.7, v.z * 1.7) * 0.35 + noise3(v.x * 4 + seed, v.y * 4, v.z * 4) * 0.1;
    v.multiplyScalar(1 + n);
    p.setXYZ(i, v.x, v.y, v.z);
    // planar-ish mapping so the rock texture wraps without seams standing out
    uv[i * 2] = (v.x + v.z * 0.7) * 0.9;
    uv[i * 2 + 1] = v.y * 0.9;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * A faceted crag of the given size (metres): sharp broken faces rather than a smooth pebble, with the texture mapped
 * in real metres so it isn't stretched across a big rock.
 */
export function cragGeo(seed: number, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, 2);
  ico.deleteAttribute("normal");
  ico.deleteAttribute("uv");
  const g = mergeVertices(ico);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise3(v.x * 1.3 + seed, v.y * 1.3, v.z * 1.3) * 0.45 + noise3(v.x * 3.1 + seed, v.y * 3.1, v.z * 3.1) * 0.18;
    v.multiplyScalar(1 + n);
    // flat-ish bottom so it sits in the ground; strata: squash bands a little
    if (v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.3;
    p.setXYZ(i, v.x * sx, v.y * sy, v.z * sz);
  }
  const flat = g.toNonIndexed();
  const q = flat.attributes.position as THREE.BufferAttribute;
  const uv = new Float32Array(q.count * 2);
  for (let i = 0; i < q.count; i++) {
    uv[i * 2] = (q.getX(i) + q.getZ(i) * 0.6) / 2.2;
    uv[i * 2 + 1] = q.getY(i) / 2.2;
  }
  flat.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  flat.computeVertexNormals();
  return flat;
}

// ------------------------------------------------------------------ merging

export interface Place {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  s?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export function placeMatrix(at: Place): THREE.Matrix4 {
  _e.set(at.rx ?? 0, at.ry ?? 0, at.rz ?? 0);
  _q.setFromEuler(_e);
  _p.set(at.x ?? 0, at.y ?? 0, at.z ?? 0);
  _s.set((at.sx ?? 1) * (at.s ?? 1), (at.sy ?? 1) * (at.s ?? 1), (at.sz ?? 1) * (at.s ?? 1));
  return _m.compose(_p, _q, _s);
}

/** Collects pieces per material, then merges each material's pieces into one mesh. */
export class Kit {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(geo: THREE.BufferGeometry, mat: THREE.Material, at: Place = {}, parent?: THREE.Matrix4): this {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()) as THREE.BufferGeometry;
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    const m = placeMatrix(at).clone();
    if (parent) m.premultiply(parent);
    g.applyMatrix4(m);
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, (list = []));
    list.push(g);
    return this;
  }

  build(shadows = true): THREE.Group {
    const group = new THREE.Group();
    for (const [mat, geos] of this.parts) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      group.add(mesh);
      for (const g of geos) g.dispose();
    }
    this.parts.clear();
    return group;
  }
}

// ------------------------------------------------------------------ noise (deterministic, for terrain & props)

function hash3(x: number, y: number, z: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(xf);
  const v = s(yf);
  const w = s(zf);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return (
    L(
      L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v),
      L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v),
      w,
    ) *
      2 -
    1
  );
}

export function fbm2(x: number, z: number, oct = 4): number {
  let a = 0.5;
  let f = 1;
  let s = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise3(x * f, 0.5, z * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}

/** Seeded random in [0,1) for placing props. */
export function rand(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

// ------------------------------------------------------------------ shared animated uniforms

/** Time uniform shared by every wind-animated material (flags, trees, water). */
export const WORLD_TIME = { value: 0 };

/** Make a material sway with the wind: vertices move more the higher they are above `pivotY`. */
export function addWind(mat: THREE.Material, strength = 0.08, pivotY = 0, freq = 1.3) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WORLD_TIME;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float hgt = max(position.y - ${pivotY.toFixed(2)}, 0.0);
        vec3 wp = vec3(0.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix[3].xyz;
        #endif
        float ph = uTime * ${freq.toFixed(2)} + wp.x * 0.21 + wp.z * 0.17;
        transformed.x += sin(ph) * ${strength.toFixed(3)} * hgt * hgt * 0.12;
        transformed.z += cos(ph * 0.8) * ${strength.toFixed(3)} * hgt * hgt * 0.08;`,
      );
  };
  mat.customProgramCacheKey = () => `wind${strength}${pivotY}${freq}`;
}

/** Cloth flapping (for banners hung from x = 0). */
export function addFlap(mat: THREE.Material) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WORLD_TIME;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float k = max(position.x, 0.0);
        transformed.z += sin(position.x * 3.2 - uTime * 4.5) * 0.09 * k + sin(position.y * 2.0 - uTime * 3.1) * 0.03 * k;`,
      );
  };
  mat.customProgramCacheKey = () => "flap";
}

// ------------------------------------------------------------------ banners with house crests

const bannerCache = new Map<string, THREE.Texture>();

/** A cloth banner texture: field colour, gold border and the house crest. */
export function bannerTexture(color: string, crestPath: string | null): THREE.Texture {
  const key = `${color}|${crestPath?.slice(0, 40)}`;
  const hit = bannerCache.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 384;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 256, 384);
  grad.addColorStop(0, color);
  grad.addColorStop(1, shade(color, -0.35));
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 384);
  // woven texture
  g.globalAlpha = 0.07;
  for (let y = 0; y < 384; y += 3) {
    g.fillStyle = y % 6 ? "#000" : "#fff";
    g.fillRect(0, y, 256, 1);
  }
  g.globalAlpha = 1;
  g.strokeStyle = "#c9a14a";
  g.lineWidth = 10;
  g.strokeRect(14, 14, 228, 356);
  if (crestPath) {
    g.save();
    g.translate(128 - 80, 192 - 80);
    g.scale(160 / 512, 160 / 512);
    g.fillStyle = "#d9b25c";
    g.shadowColor = "rgba(0,0,0,0.5)";
    g.shadowBlur = 12;
    g.fill(new Path2D(crestPath));
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  bannerCache.set(key, t);
  return t;
}

export function shade(hex: string, k: number): string {
  const c = new THREE.Color(hex);
  if (k < 0) c.multiplyScalar(1 + k);
  else c.lerp(new THREE.Color("#ffffff"), k);
  return `#${c.getHexString()}`;
}

/** A flag on a pole, hung from the pole at x=0, waving. */
export function flag(color: string, crest: string | null, w = 1.4, h = 2.0): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(w, h, 14, 8);
  geo.translate(w / 2, 0, 0);
  const mat = new THREE.MeshStandardMaterial({ map: bannerTexture(color, crest), side: THREE.DoubleSide, roughness: 0.9 });
  addFlap(mat);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  return m;
}
