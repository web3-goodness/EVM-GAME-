// Shared building blocks for the duel champions: armour finishes, materials, and small geometry helpers.

import * as THREE from "three";
import { bannerTexture, MAT, plain, shade } from "../kit";
import type { WarriorLook } from "./warrior";

export type SteelFinish = "bright" | "dark" | "gilded" | "bronze" | "blued";
/** plate, trim and mail colours and plate roughness for each armour finish */
export const STEEL: Record<SteelFinish, { plate: string; trim: string; mail: string; rough: number }> = {
  bright: { plate: "#b4b9bf", trim: "#c9a14a", mail: "#80868c", rough: 0.34 },
  dark: { plate: "#4d5157", trim: "#a7742f", mail: "#4a4d52", rough: 0.42 },
  gilded: { plate: "#8d8f93", trim: "#e0b85a", mail: "#6d6f73", rough: 0.3 },
  bronze: { plate: "#9a7448", trim: "#c99a52", mail: "#6b5a44", rough: 0.4 },
  blued: { plate: "#4f5f78", trim: "#b8bcc4", mail: "#454f5e", rough: 0.3 },
};

// ------------------------------------------------------------------ materials

export function noiseNormalMap(seed: number, scale: number, strength: number): THREE.Texture {
  const n = 256;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  const h = new Float32Array(n * n);
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // a few octaves of blurred dents: hammered metal
  for (let o = 0; o < 3; o++) {
    const k = 8 << o;
    const grid = Array.from({ length: k * k }, r);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const fx = (x / n) * k;
        const fy = (y / n) * k;
        const x0 = Math.floor(fx) % k;
        const y0 = Math.floor(fy) % k;
        const x1 = (x0 + 1) % k;
        const y1 = (y0 + 1) % k;
        const tx = fx - Math.floor(fx);
        const ty = fy - Math.floor(fy);
        const sx = tx * tx * (3 - 2 * tx);
        const sy = ty * ty * (3 - 2 * ty);
        const v =
          grid[y0 * k + x0] * (1 - sx) * (1 - sy) + grid[y0 * k + x1] * sx * (1 - sy) + grid[y1 * k + x0] * (1 - sx) * sy + grid[y1 * k + x1] * sx * sy;
        h[y * n + x] += v / (1 << o);
      }
  }
  const img = g.createImageData(n, n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x - 1 + n) % n)];
      const dy = h[((y + 1) % n) * n + x] - h[((y - 1 + n) % n) * n + x];
      const i = (y * n + x) * 4;
      img.data[i] = 128 + dx * strength * 127;
      img.data[i + 1] = 128 + dy * strength * 127;
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(scale, scale);
  return t;
}

export function mailNormalMap(): THREE.Texture {
  // interlocking rings
  const n = 128;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgb(128,128,255)";
  g.fillRect(0, 0, n, n);
  const ring = (cx: number, cy: number) => {
    for (let a = 0; a < Math.PI * 2; a += 0.2) {
      const x = cx + Math.cos(a) * 7;
      const y = cy + Math.sin(a) * 7;
      g.fillStyle = `rgb(${128 + Math.cos(a) * 110},${128 + Math.sin(a) * 110},200)`;
      g.beginPath();
      g.arc(x, y, 2.4, 0, Math.PI * 2);
      g.fill();
    }
  };
  for (let y = 0; y < n + 16; y += 12) for (let x = 0; x < n + 16; x += 16) ring(x + ((y / 12) % 2) * 8, y);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  return t;
}

let hammered: THREE.Texture | null = null;
let mailNor: THREE.Texture | null = null;
const matCache = new Map<string, THREE.Material>();

export function mats(look: WarriorLook) {
  hammered ??= noiseNormalMap(7, 2, 0.9);
  mailNor ??= mailNormalMap();
  const key = `${look.cloth}|${look.steel}|${look.crest?.slice(0, 30)}`;
  const get = <T extends THREE.Material>(k: string, make: () => T): T => {
    const kk = `${key}|${k}`;
    let m = matCache.get(kk) as T | undefined;
    if (!m) matCache.set(kk, (m = make()));
    return m;
  };
  const fin = STEEL[look.steel] ?? STEEL.bright;
  return {
    plate: get("plate", () => new THREE.MeshStandardMaterial({
      color: fin.plate, metalness: 1, roughness: fin.rough, normalMap: hammered!, normalScale: new THREE.Vector2(0.35, 0.35),
    })),
    trim: get("trim", () => new THREE.MeshStandardMaterial({ color: fin.trim, metalness: 1, roughness: 0.3 })),
    mail: get("mail", () => new THREE.MeshStandardMaterial({ color: fin.mail, metalness: 0.9, roughness: 0.55, normalMap: mailNor!, normalScale: new THREE.Vector2(1.2, 1.2) })),
    leather: get("leather", () => plain("#4a3322", 0.75)),
    darkLeather: get("dleather", () => plain("#2a1d14", 0.8)),
    cloth: get("cloth", () => new THREE.MeshStandardMaterial({ color: look.cloth, roughness: 0.92, side: THREE.DoubleSide })),
    clothDark: get("clothd", () => new THREE.MeshStandardMaterial({ color: shade(look.cloth, -0.35), roughness: 0.92, side: THREE.DoubleSide })),
    tabard: get("tabard", () => new THREE.MeshStandardMaterial({ map: bannerTexture(look.cloth, look.crest), roughness: 0.9, side: THREE.DoubleSide })),
    shieldFace: get("shield", () => new THREE.MeshStandardMaterial({ map: bannerTexture(look.cloth, look.crest), roughness: 0.6, metalness: 0.05 })),
    plume: get("plume", () => new THREE.MeshStandardMaterial({ color: shade(look.cloth, 0.1), roughness: 1 })),
    slit: get("slit", () => plain("#050505", 1)),
    blade: get("blade", () => new THREE.MeshStandardMaterial({ color: "#d9dde2", metalness: 1, roughness: 0.18 })),
    wood: get("wood", () => MAT.darkWood()),
    grip: get("grip", () => plain("#3b2717", 0.85)),
  };
}
export type Mats = ReturnType<typeof mats>;

// ------------------------------------------------------------------ geometry helpers

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Authoring space for poses: right, up, forward (the model faces +z, so its right is -x). */
export const P = (r: number, u: number, f: number) => new THREE.Vector3(-r, u, f);

export function lathe(points: [number, number][], seg = 24, depth = 1): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  g.scale(1, 1, depth);
  g.computeVertexNormals();
  return g;
}

export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, at?: { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; s?: number }) {
  const m = new THREE.Mesh(geo, mat);
  if (at) {
    m.position.set(at.x ?? 0, at.y ?? 0, at.z ?? 0);
    m.rotation.set(at.rx ?? 0, at.ry ?? 0, at.rz ?? 0);
    if (at.s) m.scale.setScalar(at.s);
  }
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function extrude(shape: THREE.Shape, depth: number, bevel = 0.004): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 12 });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}

