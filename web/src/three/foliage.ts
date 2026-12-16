// Natural-looking trees and grass the way real-time games do it: solid trunks plus "cards" (small quads) carrying
// painted leaf, needle and grass textures with see-through edges. The textures are painted at start-up, so there
// is nothing to download.

import * as THREE from "three";
import { addWind, noise3, rand } from "./kit";

type Paint = (g: CanvasRenderingContext2D, r: () => number, size: number) => void;
const texCache = new Map<string, THREE.Texture>();

function painted(key: string, size: number, paint: Paint): THREE.Texture {
  let t = texCache.get(key);
  if (t) return t;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  paint(g, rand(key.length * 977 + 3), size);
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}

const hsl = (h: number, s: number, l: number) => `hsl(${h.toFixed(0)}, ${s.toFixed(0)}%, ${l.toFixed(0)}%)`;

/** A cluster of broad leaves around a few twigs. */
function leafTexture(hue: number): THREE.Texture {
  return painted(`leaf${hue}`, 256, (g, r, n) => {
    g.strokeStyle = "rgba(70,50,30,0.9)";
    g.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      g.moveTo(n / 2, n / 2);
      const a = r() * Math.PI * 2;
      g.lineTo(n / 2 + Math.cos(a) * n * 0.4, n / 2 + Math.sin(a) * n * 0.4);
      g.stroke();
    }
    for (let i = 0; i < 340; i++) {
      // denser near the middle, round silhouette
      const a = r() * Math.PI * 2;
      const d = Math.pow(r(), 0.7) * n * 0.44;
      const x = n / 2 + Math.cos(a) * d;
      const y = n / 2 + Math.sin(a) * d;
      const s = 7 + r() * 9;
      g.save();
      g.translate(x, y);
      g.rotate(r() * Math.PI * 2);
      const light = 18 + r() * 22 - (d / n) * 8;
      g.fillStyle = hsl(hue + (r() - 0.5) * 18, 38 + r() * 22, light);
      g.beginPath();
      g.ellipse(0, 0, s, s * 0.48, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = `rgba(0,0,0,0.18)`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(-s, 0);
      g.lineTo(s, 0);
      g.stroke();
      g.restore();
    }
  });
}

/** A drooping conifer branch: twig with needle sprays, optionally snow on top. */
function needleTexture(snow: boolean): THREE.Texture {
  return painted(`needle${snow}`, 256, (g, r, n) => {
    const twig = (x0: number, y0: number, x1: number, y1: number, w: number) => {
      g.strokeStyle = "rgba(60,42,28,1)";
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    };
    // main twig from left (trunk side) to right tip, with side twigs
    twig(4, n / 2, n - 8, n / 2 + 10, 5);
    for (let i = 0; i < 9; i++) {
      const t = 0.12 + (i / 9) * 0.8;
      const x = 4 + t * (n - 12);
      const y = n / 2 + t * 10;
      const len = (1 - t * 0.6) * n * 0.34;
      twig(x, y, x + len * 0.6, y - len * 0.8, 2);
      twig(x, y, x + len * 0.6, y + len * 0.8, 2);
    }
    // needles
    for (let i = 0; i < 2600; i++) {
      const t = r();
      const spread = (1 - t * 0.65) * n * 0.36;
      const x = 6 + t * (n - 14) + (r() - 0.5) * 10;
      const y = n / 2 + t * 10 + (r() - 0.5) * 2 * spread * Math.sqrt(r());
      const a = (r() - 0.5) * 1.6 + (y < n / 2 ? -0.5 : 0.5);
      const l = 5 + r() * 6;
      g.strokeStyle = hsl(128 + (r() - 0.5) * 20, 30 + r() * 20, 12 + r() * 16);
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
    if (snow) {
      for (let i = 0; i < 520; i++) {
        const t = r();
        const spread = (1 - t * 0.65) * n * 0.3;
        const x = 6 + t * (n - 14);
        const y = n / 2 - r() * spread * 0.9;
        g.fillStyle = `rgba(240,245,250,${0.7 + r() * 0.3})`;
        g.beginPath();
        g.ellipse(x, y, 3 + r() * 5, 1.5 + r() * 2.5, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}

/** A tuft of grass blades. */
function grassTexture(hue: number): THREE.Texture {
  return painted(`grass${hue}`, 128, (g, r, n) => {
    for (let i = 0; i < 46; i++) {
      const x = n * 0.15 + r() * n * 0.7;
      const h = n * (0.45 + r() * 0.5);
      const lean = (r() - 0.5) * n * 0.35;
      const w = 2 + r() * 3;
      const grad = g.createLinearGradient(0, n, 0, n - h);
      grad.addColorStop(0, hsl(hue, 32, 24));
      grad.addColorStop(1, hsl(hue - 8 + (r() - 0.5) * 14, 34 + r() * 14, 46 + r() * 14));
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x - w, n);
      g.quadraticCurveTo(x + lean * 0.3, n - h * 0.6, x + lean, n - h);
      g.quadraticCurveTo(x + lean * 0.3 + w * 0.5, n - h * 0.55, x + w, n);
      g.closePath();
      g.fill();
    }
  });
}

// ------------------------------------------------------------------ card geometry

interface Card {
  c: THREE.Vector3; // centre
  u: THREE.Vector3; // half-width axis
  v: THREE.Vector3; // half-height axis
  n: THREE.Vector3; // normal used for lighting
}

function cardsGeometry(cards: Card[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  cards.forEach((k, i) => {
    const corners = [
      [-1, -1, 0, 0],
      [1, -1, 1, 0],
      [1, 1, 1, 1],
      [-1, 1, 0, 1],
    ];
    for (const [a, b, s, t] of corners) {
      pos.push(k.c.x + k.u.x * a + k.v.x * b, k.c.y + k.u.y * a + k.v.y * b, k.c.z + k.u.z * a + k.v.z * b);
      nor.push(k.n.x, k.n.y, k.n.z);
      uv.push(s, t);
    }
    const o = i * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export type TreeKind = "broadleaf" | "pine" | "snowpine" | "dead";

export interface TreeAsset {
  trunk: THREE.BufferGeometry;
  trunkMat: THREE.Material;
  crown?: THREE.BufferGeometry;
  crownMat?: THREE.Material;
}

const barkMat = () => {
  const m = new THREE.MeshStandardMaterial({ color: "#4b3b2d", roughness: 0.95 });
  addWind(m, 0.015, 2, 1.1);
  return m;
};

function trunkGeo(h: number, r0: number, r1: number, branches: number, seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const t = new THREE.CylinderGeometry(r1, r0, h, 9, 6);
  const p = t.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const bend = noise3(y * 0.3 + seed, seed, 0) * 0.25 * (y / h + 0.5);
    p.setX(i, p.getX(i) + bend);
  }
  t.translate(0, h / 2, 0);
  parts.push(t);
  const r = rand(seed * 11 + 1);
  for (let i = 0; i < branches; i++) {
    const len = 1.2 + r() * 1.8;
    const b = new THREE.CylinderGeometry(0.03, 0.09, len, 5).translate(0, len / 2, 0);
    b.rotateZ(0.6 + r() * 0.5);
    b.rotateY(r() * Math.PI * 2);
    b.translate(0, h * (0.45 + r() * 0.45), 0);
    parts.push(b);
  }
  const merged = mergeAll(parts);
  merged.computeVertexNormals();
  return merged;
}

function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part;
    g.computeVertexNormals();
    const P = g.attributes.position as THREE.BufferAttribute;
    const N = g.attributes.normal as THREE.BufferAttribute;
    const U = g.attributes.uv as THREE.BufferAttribute | undefined;
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      nor.push(N.getX(i), N.getY(i), N.getZ(i));
      uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Build a tree type: trunk + a crown of leaf/needle cards. */
export function treeAsset(kind: TreeKind, hue: number, seed: number): TreeAsset {
  const r = rand(seed * 7919 + 17);
  if (kind === "dead") {
    return { trunk: trunkGeo(5.5, 0.32, 0.08, 7, seed), trunkMat: barkMat() };
  }
  const cards: Card[] = [];
  if (kind === "broadleaf") {
    // a rounded crown made of a few overlapping lobes
    const lobes = [
      [0, 6.2, 0, 2.8],
      [1.6, 5.4, 0.6, 2.1],
      [-1.5, 5.6, -0.4, 2.2],
      [0.3, 5.3, 1.6, 2.0],
      [-0.4, 7.4, -0.7, 2.0],
      [0.8, 4.8, -1.4, 1.9],
    ];
    const centre = new THREE.Vector3(0, 6, 0);
    for (const [lx, ly, lz, lr] of lobes) {
      const n = Math.round(lr * 9);
      for (let i = 0; i < n; i++) {
        const dir = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
        const c = new THREE.Vector3(lx, ly, lz).addScaledVector(dir, lr * (0.45 + r() * 0.55));
        const normal = c.clone().sub(centre).normalize().lerp(new THREE.Vector3(0, 1, 0), 0.25).normalize();
        const tang = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(r() - 0.5, 1, r() - 0.5)).normalize();
        const bit = new THREE.Vector3().crossVectors(dir, tang).normalize();
        const s = 1.1 + r() * 0.7;
        cards.push({ c, u: tang.multiplyScalar(s), v: bit.multiplyScalar(s), n: normal });
      }
    }
    const mat = new THREE.MeshStandardMaterial({ map: leafTexture(hue), alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.82 });
    addWind(mat, 0.06, 2, 1.25);
    return { trunk: trunkGeo(5.2, 0.34, 0.16, 6, seed), trunkMat: barkMat(), crown: cardsGeometry(cards), crownMat: mat };
  }
  // conifers: tiers of drooping branches, shorter towards the top
  const snow = kind === "snowpine";
  const height = 11;
  const tiers = 13;
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1);
    const y = 2.2 + k * (height - 2.6);
    const len = (1 - k) * 2.9 + 0.5;
    const per = Math.round(5 + (1 - k) * 4);
    for (let i = 0; i < per; i++) {
      const a = (i / per) * Math.PI * 2 + r() * 0.6 + t * 0.7;
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const droop = 0.35 + r() * 0.25;
      const along = out.clone().multiplyScalar(Math.cos(droop)).setY(-Math.sin(droop));
      const side = new THREE.Vector3(-out.z, 0, out.x);
      const c = new THREE.Vector3(0, y, 0).addScaledVector(along, len * 0.5);
      const flat = side.clone().multiplyScalar(len * 0.42);
      // two crossed cards per branch so it reads from every angle
      const up = new THREE.Vector3().crossVectors(along, side).normalize();
      const n = out.clone().multiplyScalar(0.6).setY(0.8).normalize();
      cards.push({ c, u: along.clone().multiplyScalar(len * 0.5), v: flat, n });
      cards.push({ c: c.clone().addScaledVector(up, 0.05), u: along.clone().multiplyScalar(len * 0.5), v: up.multiplyScalar(len * 0.3), n });
    }
  }
  // the leader at the top
  cards.push({ c: new THREE.Vector3(0, height + 0.2, 0), u: new THREE.Vector3(0.35, 0, 0), v: new THREE.Vector3(0, 0.8, 0), n: new THREE.Vector3(0, 1, 0) });
  const mat = new THREE.MeshStandardMaterial({ map: needleTexture(snow), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9 });
  addWind(mat, 0.035, 2, 1.0);
  return { trunk: trunkGeo(height, 0.3, 0.06, 0, seed), trunkMat: barkMat(), crown: cardsGeometry(cards), crownMat: mat };
}

/** Crossed grass cards for a tuft. */
export function grassAsset(hue: number): { geo: THREE.BufferGeometry; mat: THREE.Material } {
  const cards: Card[] = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI;
    const u = new THREE.Vector3(Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32);
    cards.push({ c: new THREE.Vector3(0, 0.26, 0), u, v: new THREE.Vector3(0, 0.27, 0), n: new THREE.Vector3(0, 1, 0) });
  }
  const mat = new THREE.MeshStandardMaterial({ map: grassTexture(hue), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1 });
  addWind(mat, 1.2, 0, 1.9);
  return { geo: cardsGeometry(cards), mat };
}
