// Close-up soldiers for the Modern Warfare battlefield: fully modelled modern infantry built with the Champion Duel
// character technology (the same sculpted human heads and faces, skin, hair, gloved hands with fingers and limb
// frames), dressed for today: a camouflage combat uniform, a plate carrier with magazine pouches and a radio, a high-cut
// helmet with a cover and the side's band, knee pads, combat boots, and a (fictional) rifle with an optic, or an
// anti-armour launcher. Every part is merged into one skinned mesh per material (about ten draw calls a soldier) and
// animated in code from the battle simulation's state: walking, running, standing aim, kneeling in cover, firing
// (recoil), reloading, hit reactions, falling and lying dead. Looks only: the rules are the same for every soldier.
//
// The battlefield shows these for the soldiers nearest the camera; everyone further away uses the light instanced
// figures in models.ts (the far level of detail).

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { SKIN_TONES, appearanceFromName, buildHumanHead, skinMats, type Appearance, type BeardStyle, type HairStyle } from "../duel/character";
import { FORE, SHIN, THIGH, UPPER, hand, outfitMats, type Limb } from "../duel/outfit";
import { extrude, lathe, mats as duelMats, mesh } from "../duel/parts";
import { plain } from "../kit";

export type TrooperKind = "rifle" | "marksman" | "at";

const HIP_H = 0.98;
/** detail of round parts: 1 for the close-up model, lower while building the light distant figures */
let DETAIL = 1;
const SEG = (n: number) => Math.max(4, Math.round(n * DETAIL));
const ext = (shape: THREE.Shape, depth: number, bevel = 0.004) => extrude(shape, depth, DETAIL < 1 ? 0 : bevel);
const SHOULDER = 0.215;

// ------------------------------------------------------------------ materials

interface SideStyle {
  base: string;
  blobs: string[];
  armour: string;
  gear: string;
  band: string;
}
/** side 0 (Blue): woodland pattern, ranger-green armour; side 1 (Red): arid pattern, coyote armour */
const STYLE: SideStyle[] = [
  { base: "#5d6b46", blobs: ["#3b4a2c", "#7c7a52", "#2a2b22", "#4f5d3a"], armour: "#4a5236", gear: "#3c4330", band: "#3d7ce0" },
  { base: "#b4a079", blobs: ["#8a744e", "#d3c49b", "#6c5a3c", "#a08a60"], armour: "#8b7556", gear: "#6f5d43", band: "#d8473a" },
];

function camoTexture(st: SideStyle, seed: number): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = st.base;
  g.fillRect(0, 0, 256, 256);
  let s = seed * 9301 + 49297;
  const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  // irregular blobs, drawn three times over so the pattern tiles
  for (let i = 0; i < 70; i++) {
    const cx = r() * 256;
    const cy = r() * 256;
    const rad = 10 + r() * 26;
    g.fillStyle = st.blobs[i % st.blobs.length];
    for (const ox of [-256, 0, 256])
      for (const oy of [-256, 0, 256]) {
        g.beginPath();
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2;
          const rr = rad * (0.55 + r() * 0.6);
          const x = cx + ox + Math.cos(a) * rr * 1.4;
          const y = cy + oy + Math.sin(a) * rr;
          k ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.closePath();
        g.fill();
      }
  }
  // a fine weave
  g.globalAlpha = 0.08;
  g.fillStyle = "#000";
  for (let y = 0; y < 256; y += 2) g.fillRect(0, y, 256, 1);
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export interface TroopMats {
  uniform: THREE.Material;
  uniformDark: THREE.Material;
  armour: THREE.Material;
  gear: THREE.Material;
  band: THREE.Material;
  boots: THREE.Material;
  pad: THREE.Material;
  polymer: THREE.Material;
  metal: THREE.Material;
  lens: THREE.Material;
  helmet: THREE.Material;
  tube: THREE.Material;
}
const matCache = new Map<number, TroopMats>();
function troopMats(side: 0 | 1): TroopMats {
  let m = matCache.get(side);
  if (m) return m;
  const st = STYLE[side];
  const camo = camoTexture(st, side + 3);
  m = {
    uniform: new THREE.MeshStandardMaterial({ map: camo, roughness: 0.96 }),
    uniformDark: new THREE.MeshStandardMaterial({ map: camo, color: "#9a9a9a", roughness: 0.96 }),
    armour: new THREE.MeshStandardMaterial({ color: st.armour, roughness: 0.88 }),
    gear: new THREE.MeshStandardMaterial({ color: st.gear, roughness: 0.9 }),
    band: new THREE.MeshStandardMaterial({ color: st.band, roughness: 0.6, emissive: new THREE.Color(st.band).multiplyScalar(0.25) }),
    boots: plain(side === 0 ? "#2a231c" : "#5a4632", 0.8),
    pad: plain("#26272a", 0.7),
    polymer: new THREE.MeshStandardMaterial({ color: "#1c1d1f", roughness: 0.62, metalness: 0.1 }),
    metal: new THREE.MeshStandardMaterial({ color: "#2e3135", roughness: 0.38, metalness: 0.75 }),
    lens: new THREE.MeshStandardMaterial({ color: "#2b4f7a", roughness: 0.05, metalness: 0.6, emissive: new THREE.Color("#0a1a30") }),
    helmet: new THREE.MeshStandardMaterial({ map: camo, color: "#c8c8c8", roughness: 0.92, side: THREE.DoubleSide }),
    tube: new THREE.MeshStandardMaterial({ color: side === 0 ? "#4d5638" : "#7d6a4a", roughness: 0.7 }),
  };
  matCache.set(side, m);
  return m;
}

// ------------------------------------------------------------------ who

const HAIR_M: HairStyle[] = ["cropped", "shaved", "short", "cropped", "bald"];
const HAIR_F: HairStyle[] = ["bun", "cropped", "bun", "short"];
const BEARD: BeardStyle[] = ["none", "stubble", "short", "stubble", "none", "moustache"];
/** a soldier's face and build: varied, from a fixed list so the same soldier always looks the same */
export function trooperAppearance(side: 0 | 1, k: number): Appearance {
  const a = appearanceFromName(`trooper-${side}-${k}`);
  const f = a.sex === "f";
  return {
    ...a,
    hair: f ? HAIR_F[k % HAIR_F.length] : HAIR_M[k % HAIR_M.length],
    beard: f ? "none" : BEARD[k % BEARD.length],
    marks: [],
    helmet: "none",
    // gloves on the hands (the duel's eastern outfit wears leather gloves)
    uniform: "eastern",
    age: 0.12 + ((k * 37) % 40) / 100,
  };
}

// ------------------------------------------------------------------ weapons
// Gun space: the right hand's grip at the origin, +z the muzzle, +y up.

export interface GunPoints {
  /** the support (left) hand */
  support: THREE.Vector3;
  /** the magazine well, for reloading */
  well: THREE.Vector3;
  muzzle: THREE.Vector3;
}

function rifleModel(m: TroopMats): { group: THREE.Group; pts: GunPoints } {
  const g = new THREE.Group();
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0) => g.add(mesh(new THREE.BoxGeometry(w, h, d), mat, { x, y, z, rx }));
  const cyl = (r: number, len: number, mat: THREE.Material, x: number, y: number, z: number, seg = 10) => g.add(mesh(new THREE.CylinderGeometry(r, r, len, SEG(seg)), mat, { x, y, z, rx: Math.PI / 2 }));
  box(0.046, 0.068, 0.3, m.metal, 0, 0.045, 0.05); // receiver
  box(0.052, 0.058, 0.25, m.polymer, 0, 0.046, 0.32); // handguard
  box(0.022, 0.012, 0.52, m.metal, 0, 0.086, 0.17); // top rail
  cyl(0.0095, 0.17, m.metal, 0, 0.046, 0.52, 8); // barrel
  cyl(0.015, 0.055, m.metal, 0, 0.046, 0.62, 8); // muzzle brake
  box(0.034, 0.15, 0.068, m.polymer, 0, -0.045, 0.11, 0.22); // magazine
  box(0.03, 0.1, 0.042, m.polymer, 0, -0.035, -0.01, -0.32); // pistol grip
  box(0.04, 0.068, 0.2, m.polymer, 0, 0.03, -0.19); // stock
  box(0.046, 0.11, 0.024, m.pad, 0, 0.02, -0.29); // butt pad
  cyl(0.019, 0.11, m.metal, 0, 0.118, 0.07, 12); // optic
  box(0.02, 0.022, 0.05, m.metal, 0, 0.096, 0.07);
  g.add(mesh(new THREE.CircleGeometry(0.016, SEG(12)), m.lens, { x: 0, y: 0.118, z: 0.126 }));
  box(0.03, 0.05, 0.03, m.polymer, 0, 0.0, 0.3); // vertical grip
  return { group: g, pts: { support: new THREE.Vector3(0, -0.02, 0.3), well: new THREE.Vector3(0, -0.05, 0.11), muzzle: new THREE.Vector3(0, 0.046, 0.65) } };
}

function marksmanModel(m: TroopMats): { group: THREE.Group; pts: GunPoints } {
  const g = new THREE.Group();
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0) =>
    g.add(mesh(new THREE.BoxGeometry(w, h, d), mat, { x, y, z, rx }));
  const cyl = (r: number, len: number, mat: THREE.Material, x: number, y: number, z: number, seg = 12) =>
    g.add(mesh(new THREE.CylinderGeometry(r, r, len, SEG(seg)), mat, { x, y, z, rx: Math.PI / 2 }));
  box(0.052, 0.07, 0.34, m.metal, 0, 0.045, 0.06);
  box(0.06, 0.052, 0.34, m.polymer, 0, 0.05, 0.39);
  box(0.022, 0.012, 0.71, m.metal, 0, 0.09, 0.27);
  cyl(0.009, 0.33, m.metal, 0, 0.046, 0.72);
  cyl(0.015, 0.06, m.metal, 0, 0.046, 0.91);
  box(0.038, 0.17, 0.075, m.polymer, 0, -0.05, 0.08, 0.16);
  box(0.032, 0.1, 0.045, m.polymer, 0, -0.035, -0.025, -0.32);
  box(0.044, 0.072, 0.25, m.polymer, 0, 0.03, -0.21);
  box(0.046, 0.07, 0.04, m.pad, 0, 0.025, -0.34);
  cyl(0.025, 0.2, m.metal, 0, 0.145, 0.18);
  cyl(0.018, 0.06, m.polymer, 0, 0.145, 0.18);
  g.add(mesh(new THREE.CircleGeometry(0.016, SEG(12)), m.lens, { x: 0, y: 0.145, z: 0.286 }));
  box(0.028, 0.045, 0.04, m.polymer, 0, 0.0, 0.39);
  box(0.018, 0.1, 0.12, m.metal, -0.055, -0.01, 0.45, -0.15);
  box(0.018, 0.1, 0.12, m.metal, 0.055, -0.01, 0.45, -0.15);
  return { group: g, pts: { support: new THREE.Vector3(0, -0.02, 0.4), well: new THREE.Vector3(0, -0.06, 0.08), muzzle: new THREE.Vector3(0, 0.046, 0.94) } };
}

function launcherModel(m: TroopMats): { group: THREE.Group; pts: GunPoints } {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.052, 0.052, 1.0, SEG(14)), m.tube, { y: 0.09, z: 0.12, rx: Math.PI / 2 }));
  g.add(mesh(new THREE.CylinderGeometry(0.062, 0.058, 0.12, SEG(14)), m.polymer, { y: 0.09, z: 0.62, rx: Math.PI / 2 })); // front cap
  g.add(mesh(new THREE.CylinderGeometry(0.066, 0.06, 0.1, SEG(14)), m.polymer, { y: 0.09, z: -0.36, rx: Math.PI / 2 })); // rear
  g.add(mesh(new THREE.BoxGeometry(0.06, 0.08, 0.12), m.polymer, { x: -0.07, y: 0.12, z: 0.1 })); // sight unit
  g.add(mesh(new THREE.CircleGeometry(0.02, SEG(10)), m.lens, { x: -0.07, y: 0.12, z: 0.161 }));
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.1, 0.04), m.polymer, { y: -0.01, z: 0, rx: -0.25 })); // grip
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.08, 0.035), m.polymer, { y: 0.0, z: 0.28 })); // front grip
  g.add(mesh(new THREE.BoxGeometry(0.06, 0.04, 0.16), m.pad, { y: 0.04, z: -0.1 })); // shoulder rest
  return { group: g, pts: { support: new THREE.Vector3(0, -0.02, 0.28), well: new THREE.Vector3(0, 0.0, -0.3), muzzle: new THREE.Vector3(0, 0.09, 0.66) } };
}

// ------------------------------------------------------------------ the body

/** a sleeve: a tapered upper arm and forearm, turned from profiles (bottom to top) so the shapes read as limbs */
function arm(m: TroopMats, left: boolean, k: number): Limb {
  const limb = { a: new THREE.Object3D(), b: new THREE.Object3D(), end: new THREE.Object3D() };
  limb.b.position.y = -UPPER;
  limb.end.position.y = -FORE;
  limb.a.add(limb.b);
  limb.b.add(limb.end);
  const U = UPPER;
  const F = FORE;
  limb.a.add(mesh(new THREE.SphereGeometry(0.063 * k, SEG(14), SEG(10)), m.uniform, { y: -0.02 })); // deltoid
  limb.a.add(mesh(lathe([[0, -U - 0.01], [0.044 * k, -U + 0.01], [0.05 * k, -U * 0.72], [0.058 * k, -U * 0.38], [0.061 * k, -0.04], [0.05 * k, 0.03], [0, 0.05]], SEG(14)), m.uniform));
  if (left) limb.a.add(mesh(new THREE.BoxGeometry(0.006, 0.045, 0.06), m.band, { x: 0.06 * k, y: -0.09 })); // flag patch
  limb.b.add(mesh(new THREE.SphereGeometry(0.046 * k, SEG(12), SEG(8)), m.uniform));
  limb.b.add(mesh(lathe([[0, -F + 0.01], [0.036 * k, -F + 0.02], [0.039 * k, -F * 0.72], [0.048 * k, -F * 0.3], [0.047 * k, -0.01], [0, 0.03]], SEG(14)), m.uniform));
  limb.b.add(mesh(new THREE.CylinderGeometry(0.042 * k, 0.04 * k, 0.045, SEG(12)), m.uniformDark, { y: -F * 0.88 })); // cuff
  return limb;
}

/** trouser leg over a thigh and shin, a hard knee pad, a cargo pocket on the outside, a laced combat boot */
function leg(m: TroopMats, k: number, side: number): Limb & { foot: THREE.Object3D } {
  const limb = { a: new THREE.Object3D(), b: new THREE.Object3D(), end: new THREE.Object3D(), foot: new THREE.Object3D() };
  const T = THIGH;
  const S = SHIN;
  limb.b.position.y = -T;
  limb.end.position.y = -S;
  limb.a.add(limb.b);
  limb.b.add(limb.end);
  limb.end.add(limb.foot);
  limb.a.add(mesh(lathe([[0, -T - 0.02], [0.058 * k, -T + 0.01], [0.066 * k, -T * 0.72], [0.08 * k, -T * 0.4], [0.088 * k, -0.08], [0.084 * k, 0.0], [0.06 * k, 0.05], [0, 0.07]], SEG(16)), m.uniform));
  limb.a.add(mesh(new THREE.BoxGeometry(0.034, 0.15, 0.11), m.uniformDark, { x: side * 0.078 * k, y: -T * 0.52 })); // cargo pocket
  limb.a.add(mesh(new THREE.BoxGeometry(0.038, 0.035, 0.115), m.uniformDark, { x: side * 0.08 * k, y: -T * 0.52 + 0.07 })); // its flap
  limb.b.add(mesh(new THREE.SphereGeometry(0.06 * k, SEG(12), SEG(8)), m.uniform));
  limb.b.add(mesh(lathe([[0, -S], [0.05 * k, -S + 0.01], [0.054 * k, -S * 0.75], [0.064 * k, -S * 0.42], [0.062 * k, -0.06], [0.058 * k, 0.01], [0, 0.04]], SEG(16)), m.uniform));
  limb.b.add(mesh(ext(roundRect(0.085, 0.105, 0.03), 0.022, 0.008), m.pad, { y: -0.035, z: 0.058 * k, rx: 0.12 })); // knee pad
  limb.b.add(mesh(new THREE.CylinderGeometry(0.062 * k, 0.062 * k, 0.014, SEG(12), 1, true), m.pad, { y: -0.075 })); // its strap
  limb.b.add(mesh(new THREE.CylinderGeometry(0.06, 0.056, 0.05, SEG(12)), m.uniformDark, { y: -S * 0.84 })); // bloused at the boot
  // a combat boot: sole, toe and an ankle shaft
  const s = new THREE.Shape();
  s.moveTo(-0.075, 0);
  s.lineTo(0.16, 0);
  s.quadraticCurveTo(0.19, 0.022, 0.165, 0.055);
  s.quadraticCurveTo(0.1, 0.085, 0.03, 0.1);
  s.lineTo(-0.075, 0.13);
  s.closePath();
  const boot = ext(s, 0.095, 0.014);
  boot.rotateY(-Math.PI / 2);
  limb.foot.add(mesh(boot, m.boots, { y: -0.075 }));
  limb.foot.add(mesh(new THREE.BoxGeometry(0.1, 0.022, 0.25), m.pad, { y: -0.075, z: 0.04 }));
  limb.foot.add(mesh(new THREE.CylinderGeometry(0.058, 0.056, 0.13, SEG(12)), m.boots, { y: 0.0 }));
  return limb;
}

function roundRect(w: number, h: number, r: number) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r);
  s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r);
  s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  return s;
}

/** chest: torso volume, plate carrier (front and back plates, cummerbund, straps), pouches, radio */
function torso(m: TroopMats, kind: TrooperKind, girth: number, hips: THREE.Object3D, spine: THREE.Object3D, chest: THREE.Object3D, neck: THREE.Object3D, skin: THREE.Material) {
  const g = girth;
  // trousers, seat and belt, one turned volume so the waist reads as one piece with the legs
  hips.add(mesh(lathe([[0, -0.13], [0.09 * g, -0.12], [0.14 * g, -0.08], [0.158 * g, -0.02], [0.156 * g, 0.06], [0.15 * g, 0.13], [0, 0.15]], SEG(20), 0.74), m.uniform));
  const belt = new THREE.CylinderGeometry(0.16 * g, 0.158 * g, 0.05, SEG(20));
  belt.scale(1, 1, 0.76);
  hips.add(mesh(belt, m.gear, { y: 0.085 }));
  hips.add(mesh(new THREE.BoxGeometry(0.05, 0.04, 0.014), m.metal, { y: 0.085, z: 0.121 * g })); // buckle
  for (const x of [-0.12, 0.12]) hips.add(mesh(new THREE.BoxGeometry(0.06, 0.08, 0.05), m.gear, { x: x * g, y: 0.05, z: -0.08, ry: x > 0 ? 0.6 : -0.6 }));
  // abdomen and chest, overlapping so a bend at the waist doesn't open a gap
  spine.add(mesh(lathe([[0, -0.06], [0.148 * g, -0.05], [0.15 * g, 0.08], [0.162 * g, 0.2], [0.17 * g, 0.27], [0, 0.29]], SEG(20), 0.7), m.uniform));
  chest.add(mesh(lathe([[0, -0.12], [0.165 * g, -0.1], [0.185 * g, 0.04], [0.19 * g, 0.16], [0.172 * g, 0.235], [0.12 * g, 0.28], [0.07, 0.3], [0, 0.31]], SEG(20), 0.66), m.uniform));
  chest.add(mesh(new THREE.CylinderGeometry(0.064, 0.075, 0.05, SEG(14)), m.uniformDark, { y: 0.29 })); // collar
  neck.add(mesh(new THREE.CylinderGeometry(0.048, 0.054, 0.12, SEG(14)), skin, { y: 0.02, z: 0.005 })); // neck
  // plate carrier
  const plate = ext(roundRect(0.3 * g, 0.34, 0.05), 0.04, 0.012);
  chest.add(mesh(plate, m.armour, { y: 0.05, z: 0.13 }));
  chest.add(mesh(plate.clone(), m.armour, { y: 0.06, z: -0.13 }));
  const cb = new THREE.CylinderGeometry(0.19 * g, 0.184 * g, 0.16, SEG(20), 1, true);
  cb.scale(1, 1, 0.72);
  chest.add(mesh(cb, m.armour, { y: -0.04 }));
  for (const x of [-0.105, 0.105]) chest.add(mesh(new THREE.BoxGeometry(0.06, 0.03, 0.27), m.armour, { x: x * g, y: 0.225 }));
  // three rifle-magazine pouches across the front, an admin pouch above
  for (const x of [-0.085, 0, 0.085]) {
    chest.add(mesh(new THREE.BoxGeometry(0.07, 0.1, 0.045), m.gear, { x: x * g, y: -0.03, z: 0.172 }));
    chest.add(mesh(new THREE.BoxGeometry(0.072, 0.025, 0.05), m.armour, { x: x * g, y: 0.025, z: 0.174 }));
  }
  chest.add(mesh(new THREE.BoxGeometry(0.15, 0.08, 0.03), m.gear, { y: 0.1, z: 0.164 }));
  chest.add(mesh(new THREE.BoxGeometry(0.06, 0.04, 0.012), m.band, { x: -0.06, y: 0.16, z: 0.153 })); // flag on the chest
  // radio on the back, with its antenna; an anti-armour gunner carries a spare rocket instead of a pack
  chest.add(mesh(new THREE.BoxGeometry(0.075, 0.15, 0.05), m.gear, { x: 0.08, y: 0.06, z: -0.172 }));
  const ant = new THREE.CylinderGeometry(0.004, 0.004, 0.38, SEG(5));
  chest.add(mesh(ant, m.polymer, { x: 0.1, y: 0.3, z: -0.18, rz: -0.12 }));
  if (kind === "at") chest.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.7, SEG(12)), m.tube, { x: -0.07, y: 0.12, z: -0.21, rz: 0.25 }));
  else chest.add(mesh(new THREE.BoxGeometry(0.2, 0.22, 0.08), m.gear, { x: -0.04, y: 0.02, z: -0.2 })); // assault pack
}

/** a high-cut combat helmet over the duel head: shell with a camo cover, the side's band, rails, a mount and a chin strap */
function helmet(m: TroopMats, head: THREE.Object3D) {
  const g = new THREE.Group();
  const shell = lathe(
    [
      [0.108, 0.0],
      [0.11, 0.022],
      [0.106, 0.05],
      [0.094, 0.082],
      [0.072, 0.108],
      [0.04, 0.124],
      [0.0, 0.13],
    ],
    SEG(24),
    1.12,
  );
  g.add(mesh(shell, m.helmet));
  g.add(mesh(new THREE.CylinderGeometry(0.111, 0.111, 0.014, SEG(24), 1, true).scale(1, 1, 1.12), m.band, { y: 0.03 }));
  for (const s of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.012, 0.022, 0.09), m.polymer, { x: s * 0.108, y: 0.045, z: 0.0 })); // side rails
  g.add(mesh(new THREE.BoxGeometry(0.045, 0.035, 0.016), m.polymer, { y: 0.075, z: 0.116, rx: -0.4 })); // mount
  const strap = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.098, 0.0, 0.02), new THREE.Vector3(-0.07, -0.12, 0.05), new THREE.Vector3(0, -0.165, 0.075), new THREE.Vector3(0.07, -0.12, 0.05), new THREE.Vector3(0.098, 0.0, 0.02)]);
  if (DETAIL >= 1) g.add(mesh(new THREE.TubeGeometry(strap, 14, 0.004, 4), m.polymer));
  g.position.set(0, 0.052, -0.012);
  g.rotation.x = -0.2;
  head.add(g);
}

// ------------------------------------------------------------------ baking into one skinned mesh

interface Template {
  parents: number[];
  pos: THREE.Vector3[];
  quat: THREE.Quaternion[];
  names: string[];
  inverses: THREE.Matrix4[];
  parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  pts: GunPoints;
}

/**
 * Plain-coloured materials (no textures, nothing special) are folded into three shared ones that take their colour
 * from the vertices: a soldier then draws in a handful of calls instead of one per material.
 */
const SOLID = {
  matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.04 }),
  semi: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.12 }),
  metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.72 }),
};
function solidFor(mat: THREE.Material): THREE.MeshStandardMaterial | null {
  const m = mat as THREE.MeshStandardMaterial;
  if (!m.isMeshStandardMaterial || (m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) return null;
  if (m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.alphaMap || m.emissiveMap || m.bumpMap || m.aoMap) return null;
  if (m.transparent || m.side !== THREE.FrontSide || m.vertexColors || m.flatShading || m.emissive.getHex() !== 0) return null;
  if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return null;
  return m.metalness > 0.4 ? SOLID.metal : m.roughness < 0.6 ? SOLID.semi : SOLID.matte;
}

function bake(root: THREE.Object3D, joints: Record<string, THREE.Object3D>, pts: GunPoints): Template {
  root.updateMatrixWorld(true);
  const names = Object.keys(joints);
  const list = names.map((n) => joints[n]);
  const index = new Map(list.map((j, i) => [j, i]));
  const parents = list.map((j, i) => {
    if (i === 0) return -1;
    const p = index.get(j.parent!);
    if (p === undefined) throw new Error(`joint ${names[i]} is not under another joint`);
    return p;
  });
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.traverse((o) => {
    const me = o as THREE.Mesh;
    if (!me.isMesh) return;
    let p: THREE.Object3D | null = me.parent;
    while (p && !index.has(p)) p = p.parent;
    const ji = p ? index.get(p)! : 0;
    let g = me.geometry.clone().applyMatrix4(me.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    for (const n of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(n)) g.deleteAttribute(n);
    const cnt = g.attributes.position.count;
    if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    const si = new Uint16Array(cnt * 4);
    const sw = new Float32Array(cnt * 4);
    for (let v = 0; v < cnt; v++) {
      si[v * 4] = ji;
      sw[v * 4] = 1;
    }
    g.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    let mat = me.material as THREE.Material;
    const solid = solidFor(mat);
    if (solid) {
      const c = (mat as THREE.MeshStandardMaterial).color;
      const col = new Float32Array(cnt * 3);
      for (let v = 0; v < cnt; v++) col.set([c.r, c.g, c.b], v * 3);
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      mat = solid;
    }
    const arr = byMat.get(mat) ?? [];
    arr.push(g);
    byMat.set(mat, arr);
  });
  const parts: Template["parts"] = [];
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (merged) {
      merged.computeBoundingSphere();
      parts.push({ geo: merged, mat });
    }
  }
  return {
    parents,
    names,
    pos: list.map((j) => j.position.clone()),
    quat: list.map((j) => j.quaternion.clone()),
    inverses: list.map((j) => j.matrixWorld.clone().invert()),
    parts,
    pts,
  };
}

const templates = new Map<string, Template>();
/** build (once) the soldier model for a side, kind and face; the slow part, so callers spread these over frames */
export function trooperTemplate(side: 0 | 1, kind: TrooperKind, variant: number, lite = false): Template {
  const key = `${side}|${kind}|${variant}${lite ? "|lite" : ""}`;
  let t = templates.get(key);
  if (t) return t;
  const m = troopMats(side);
  const who = trooperAppearance(side, variant + (kind === "at" ? 11 : 0));
  const f = who.sex === "f";
  const girth = f ? 0.9 : 1;
  const limbK = f ? 0.88 : 1;
  const root = new THREE.Group();
  const J: Record<string, THREE.Object3D> = {};
  const joint = (name: string, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    parent.add(o);
    J[name] = o;
    return o;
  };
  const body = joint("body", root);
  const hips = joint("hips", body, 0, HIP_H, 0);
  const spine = joint("spine", hips, 0, 0.12, 0);
  const chest = joint("chest", spine, 0, 0.24, 0);
  const neck = joint("neck", chest, 0, 0.29, 0);
  const head = joint("head", neck, 0, 0.075, 0);
  const sh = f ? 0.192 : SHOULDER;
  const shR = joint("shoulderR", chest, -sh, 0.18, 0);
  const shL = joint("shoulderL", chest, sh, 0.18, 0);
  // the duel's human head and face (a light build: a simple head of the same size and skin tone)
  const sk = lite ? null : skinMats(who);
  const skinPlain = sk ? sk.plain : plain(SKIN_TONES[who.skin], 0.62);
  torso(m, kind, girth, hips, spine, chest, neck, skinPlain);
  const dm = duelMats({ cloth: STYLE[side].base, crest: null, steel: "dark" });
  if (sk) buildHumanHead(head, who, sk, { plate: m.helmet, trim: m.metal, cloth: m.uniform, leather: m.gear, plume: m.band });
  else {
    head.add(mesh(new THREE.SphereGeometry(0.094, SEG(14), SEG(12)).scale(0.88, 1.12, 1), skinPlain, { y: 0.035, z: 0.006 }));
    head.add(mesh(new THREE.BoxGeometry(0.03, 0.045, 0.03), skinPlain, { y: 0.03, z: 0.095 })); // nose
  }
  helmet(m, head);
  // arms with gloved hands (the duel's hands: palm, four three-jointed fingers, thumb)
  const o = sk ? outfitMats({ cloth: STYLE[side].base, crest: null }, who, dm, sk) : null;
  for (const [name, at, left] of [["R", shR, false], ["L", shL, true]] as const) {
    const a = arm(m, left, limbK);
    at.add(a.a);
    J[`arm${name}`] = a.a;
    J[`fore${name}`] = a.b;
    J[`wrist${name}`] = a.end;
    let h: THREE.Object3D;
    if (o) h = hand(dm, o, who, left);
    else {
      // a gloved fist
      h = new THREE.Object3D();
      h.add(mesh(new THREE.SphereGeometry(0.042, SEG(10), SEG(8)).scale(0.75, 1.15, 0.55), m.gear, { y: -0.045 }));
    }
    a.end.add(h);
    J[`hand${name}`] = h;
  }
  // legs
  for (const [name, x] of [["R", -0.105], ["L", 0.105]] as const) {
    const l = leg(m, limbK, Math.sign(x));
    l.a.position.set(x * girth, -0.05, 0);
    hips.add(l.a);
    J[`thigh${name}`] = l.a;
    J[`shin${name}`] = l.b;
    J[`ankle${name}`] = l.end;
    J[`foot${name}`] = l.foot;
  }
  // the weapon, carried from the chest (the hands reach for it)
  const gun = joint("gun", chest);
  const w = kind === "at" ? launcherModel(m) : kind === "marksman" ? marksmanModel(m) : rifleModel(m);
  gun.add(w.group);
  t = bake(root, J, w.pts);
  templates.set(key, t);
  return t;
}

// ------------------------------------------------------------------ a soldier on the field

export interface TrooperState {
  alive: boolean;
  /** seconds since it fell */
  deadFor: number;
  moving: boolean;
  /** metres a second */
  speed: number;
  /** where the weapon points, relative to where the body faces (radians, + to its left) */
  aim: number;
  aiming?: boolean;
  /** kneeling (in cover, or pinned down) */
  crouch: boolean;
  /** 0..1 through a reload, or -1 */
  reload: number;
  /** seconds since its last shot (large if none) */
  shotAge: number;
  /** seconds since it was last hit */
  hitAge: number;
  /** falls back (1) or forward (-1) */
  fall: number;
}

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _u = new THREE.Vector3();
const _x = new THREE.Vector3();
const _z = new THREE.Vector3();
const _y = new THREE.Vector3();
const _p = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const X = new THREE.Vector3(1, 0, 0);
const sm = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Two-bone reach: turn the upper bone (at the origin, hanging along its -y) and bend the lower bone about its x so
 * the end reaches `t` (in the upper bone's parent space), the joint between bowing towards `pole`.
 */
export function reach(upper: THREE.Object3D, lower: THREE.Object3D, t: THREE.Vector3, U: number, F: number, pole: THREE.Vector3) {
  const d = Math.min(Math.max(t.length(), Math.abs(U - F) + 1e-3), U + F - 1e-3);
  const dir = _v.copy(t).normalize();
  const a = Math.acos(Math.min(1, Math.max(-1, (U * U + d * d - F * F) / (2 * U * d))));
  const inner = Math.acos(Math.min(1, Math.max(-1, (U * U + F * F - d * d) / (2 * U * F))));
  _n.crossVectors(dir, pole);
  if (_n.lengthSq() < 1e-8) _n.set(1, 0, 0);
  _n.normalize();
  const perp = _p.crossVectors(_n, dir); // towards the pole
  _u.copy(dir).multiplyScalar(Math.cos(a)).addScaledVector(perp, Math.sin(a)).normalize(); // upper bone direction
  // basis: y = -u; z = -(direction to the target, across the upper bone); x = y × z
  const y = _y.copy(_u).negate();
  _z.copy(dir).addScaledVector(_u, -_u.dot(dir));
  if (_z.lengthSq() < 1e-8) _z.copy(perp).negate();
  _z.normalize().negate();
  _x.crossVectors(y, _z).normalize();
  _m.makeBasis(_x, y, _z);
  upper.quaternion.setFromRotationMatrix(_m);
  lower.quaternion.setFromAxisAngle(X, Math.PI - inner);
}

const POLE_R = new THREE.Vector3(-0.7, -1, -0.25).normalize();
const POLE_L = new THREE.Vector3(0.7, -1, -0.15).normalize();

export class Trooper {
  readonly root = (() => {
    const g = new THREE.Group();
    g.rotation.order = "YXZ"; // turn to face, then tip over (falling) about its own side-to-side axis
    return g;
  })();
  readonly bones: THREE.Bone[];
  private b: Record<string, THREE.Bone> = {};
  private t: Template;
  phase = Math.random() * 6;
  private kick = 0;
  private lastShotAge = 99;
  private crouchK = 0;
  private runK = 0;
  private moveK = 0;
  private readonly lean: number;
  readonly kind: TrooperKind;

  constructor(t: Template, kind: TrooperKind, shadows: boolean) {
    this.t = t;
    this.kind = kind;
    this.bones = t.pos.map((p, i) => {
      const bone = new THREE.Bone();
      bone.position.copy(p);
      bone.quaternion.copy(t.quat[i]);
      bone.name = t.names[i];
      this.b[t.names[i]] = bone;
      return bone;
    });
    t.parents.forEach((p, i) => {
      if (p >= 0) this.bones[p].add(this.bones[i]);
    });
    this.root.add(this.bones[0]);
    const skeleton = new THREE.Skeleton(this.bones, t.inverses.map((m) => m.clone()));
    for (const part of t.parts) {
      const s = new THREE.SkinnedMesh(part.geo, part.mat);
      s.bind(skeleton, new THREE.Matrix4());
      s.frustumCulled = false;
      s.castShadow = shadows;
      s.receiveShadow = false;
      this.root.add(s);
    }
    this.lean = 0.9 + Math.random() * 0.2;
  }

  /** pose the soldier for this frame */
  update(s: TrooperState, dt: number) {
    const B = this.b;
    const k = Math.min(1, dt * 8);
    // ---- what it's doing, eased so stances blend
    if (s.shotAge < this.lastShotAge) this.kick = 1;
    this.lastShotAge = s.shotAge;
    this.kick = Math.max(0, this.kick - dt * 9);
    this.moveK += ((s.alive && s.moving ? 1 : 0) - this.moveK) * k;
    this.runK += ((s.alive && s.moving && s.speed > 2.4 ? 1 : 0) - this.runK) * k;
    this.crouchK += ((s.alive && !s.moving && s.crouch ? 1 : 0) - this.crouchK) * Math.min(1, dt * 5);
    const mv = this.moveK;
    const run = this.runK;
    const cr = this.crouchK;
    const at = this.kind === "at";
    const marksman = this.kind === "marksman";

    // ---- legs: stride matched to speed, so the feet don't skate
    const stride = 1.25 + run * 0.6;
    this.phase += (s.alive && s.moving ? (s.speed / stride) * Math.PI * 2 : 0) * dt;
    const ph = this.phase;
    const amp = (0.42 + run * 0.32) * mv;
    const knee = (0.55 + run * 0.65) * mv;
    // standing: feet a little apart, left foot forward; kneeling: right knee down, left foot planted forward
    const standR = -0.08;
    const standL = -0.22;
    const thighR = -Math.sin(ph) * amp + (1 - mv) * (standR * (1 - cr) + 0.12 * cr);
    const thighL = Math.sin(ph) * amp + (1 - mv) * (standL * (1 - cr) - 1.38 * cr);
    const shinR = Math.max(0, Math.sin(ph + 0.9)) * knee + (1 - mv) * (0.12 * (1 - cr) + 1.5 * cr);
    const shinL = Math.max(0, Math.sin(ph + 0.9 + Math.PI)) * knee + (1 - mv) * (0.16 * (1 - cr) + 1.4 * cr);
    B.thighR.rotation.set(thighR, 0, 0.03);
    B.thighL.rotation.set(thighL, 0, -0.03);
    B.shinR.rotation.set(shinR, 0, 0);
    B.shinL.rotation.set(shinL, 0, 0);
    B.footR.rotation.set(-shinR * 0.35 - thighR * 0.4 * (1 - mv) - 0.5 * cr, 0, 0);
    B.footL.rotation.set(-(thighL + shinL) * (1 - mv) * 0.9 + 0.1 * cr, 0, 0);
    const bob = mv * Math.abs(Math.cos(ph)) * (0.025 + run * 0.03);
    B.hips.position.y = HIP_H - 0.025 - bob - cr * 0.44 - (1 - mv) * (1 - cr) * 0.02;
    B.hips.position.z = cr * -0.05;

    // ---- upper body: lean into a run; turn the chest towards the aim
    const aim = Math.max(-1.1, Math.min(1.1, s.aim));
    const ready = mv * (1 - run * 0.2); // weapon at the low ready while moving
    B.spine.rotation.set(run * 0.28 * this.lean + mv * 0.06 + cr * 0.12, aim * 0.45, 0);
    B.chest.rotation.set(-cr * 0.08, aim * 0.4 + (1 - mv) * 0.22, Math.sin(ph) * 0.04 * mv);
    B.hips.rotation.set(0, -(1 - mv) * 0.2, 0);

    // ---- weapon in chest space
    const gun = B.gun;
    if (at) {
      // launcher on the right shoulder, or carried along
      gun.position.set(-0.14 + ready * 0.05, 0.14 - ready * 0.2, 0.2 + ready * 0.05);
      gun.rotation.set(ready * 0.5, ready * 0.3, 0);
    } else {
      gun.position.set(-0.075 + ready * 0.02, 0.205 - ready * 0.2, 0.31 - ready * 0.05);
      gun.rotation.set(ready * 0.62 - 0.05, ready * 0.42 + 0.06, 0);
    }
    if (s.aiming && !at) {
      B.spine.rotation.x -= 0.035;
      gun.position.y += 0.035;
    }
    if (s.reload >= 0 && s.alive && !at) {
      // tilt the rifle, swap the magazine
      gun.rotation.z = -0.55;
      gun.rotation.x += 0.25;
      gun.position.y -= 0.04;
    }
    gun.position.z -= this.kick * (at ? 0.06 : 0.035);
    gun.rotation.x -= this.kick * (at ? 0.1 : marksman ? 0.12 : 0.07);
    B.chest.rotation.x -= this.kick * (marksman ? 0.06 : 0.04);

    // ---- hit: a jolt back that eases out
    const hit = s.alive ? Math.max(0, 1 - s.hitAge / 0.35) : 0;
    B.spine.rotation.x -= hit * 0.3;
    B.chest.rotation.z += hit * 0.12;

    // ---- head: look along the sights, or ahead
    B.neck.rotation.set(0.08 * (1 - mv) + run * -0.15, aim * 0.15, 0);
    B.head.rotation.set((1 - mv) * 0.14 * (at ? 0 : 1) - cr * 0.05, (1 - mv) * -0.12, (1 - mv) * -0.08);

    // ---- hands reach the weapon (two-bone, in chest space)
    gun.updateMatrix();
    const grip = _v.set(0, 0, 0).applyMatrix4(gun.matrix);
    const sup = s.reload >= 0 && s.alive && !at
      ? // to the pouches and back to the magazine well
        new THREE.Vector3().copy(s.reload < 0.5 ? new THREE.Vector3(-0.02, -0.03, 0.17) : this.t.pts.well).applyMatrix4(s.reload < 0.5 ? _m.identity() : gun.matrix)
      : new THREE.Vector3().copy(this.t.pts.support).applyMatrix4(gun.matrix);
    const tR = grip.clone().sub(B.shoulderR.position);
    reach(B.armR, B.foreR, tR, UPPER, FORE + 0.045, POLE_R);
    const tL = sup.sub(B.shoulderL.position);
    reach(B.armL, B.foreL, tL, UPPER, FORE + 0.045, POLE_L);
    // the hands turn in to grip: right around the pistol grip, left under the handguard
    B.handR.rotation.set(0.2, 0, 0.35);
    B.handL.rotation.set(0.25, 0, -0.55);

    // ---- falling and lying dead
    if (!s.alive) {
      const t = sm(0, 0.9, s.deadFor);
      const buckle = sm(0, 0.35, s.deadFor);
      B.hips.position.y -= buckle * 0.25;
      // knees give way as it drops; lying down, the legs settle flat on the ground (the knees a little up on its back)
      const down = sm(0.35, 0.9, s.deadFor);
      const back = s.fall > 0 ? 1 : 0;
      B.shinR.rotation.x = B.shinR.rotation.x * (1 - down) + buckle * 0.6 * (1 - down) + down * (0.12 + back * 0.5);
      B.shinL.rotation.x = B.shinL.rotation.x * (1 - down) + buckle * 0.9 * (1 - down) + down * (0.05 + back * 0.2);
      B.thighR.rotation.x = B.thighR.rotation.x * (1 - down) + down * (back ? -0.3 : 0.05);
      B.thighL.rotation.x = B.thighL.rotation.x * (1 - down) + down * (back ? -0.12 : 0.02);
      B.footR.rotation.x *= 1 - down;
      B.footL.rotation.x *= 1 - down;
      B.spine.rotation.x += s.fall * -0.2 * t;
      B.chest.rotation.set(0, 0.1, 0.06 * s.fall * t);
      B.neck.rotation.set(-0.3 * s.fall * t, 0.5 * t, 0);
      // the whole body tips over its feet; once down it rests on its back (or front), lying on the ground, not in it
      this.root.rotation.x = s.fall * -1.5 * t * t;
      const th = this.root.rotation.x;
      const lift = 0.16 * t * t; // world-up, in the tipped frame
      B.body.position.set(0, lift * Math.cos(th), -lift * Math.sin(th) + s.fall * -0.1 * t);
      // the arms go limp and fling out; the rifle drops beside the body
      const limp = sm(0.1, 0.6, s.deadFor);
      if (limp > 0) {
        B.armR.quaternion.slerp(_q.setFromEuler(_e.set(0.2 * s.fall, 0, -1.15)), limp);
        B.armL.quaternion.slerp(_q.setFromEuler(_e.set(-0.5 * s.fall, 0, 0.95)), limp);
        B.foreR.quaternion.slerp(_q.setFromEuler(_e.set(0.5, 0, 0)), limp);
        B.foreL.quaternion.slerp(_q.setFromEuler(_e.set(0.9, 0, 0)), limp);
        B.thighR.rotation.z = 0.03 - 0.12 * limp;
        B.thighL.rotation.z = -0.03 + 0.18 * limp;
        gun.position.lerp(_v.set(-0.5, 0.05, -0.08 * s.fall), limp);
        gun.quaternion.slerp(_q.setFromEuler(_e.set(-Math.PI / 2, 0, Math.PI / 2)), limp);
      }
    } else {
      this.root.rotation.x = 0;
      B.body.position.set(0, 0, 0);
    }
  }
}

/** for a preview: a soldier of a side, kind and face */
export function makeTrooper(side: 0 | 1, kind: TrooperKind, variant: number, shadows = true) {
  return new Trooper(trooperTemplate(side, kind, variant), kind, shadows);
}

/** whether the model for this side, kind and face has been built already (building one is the slow part) */
export function hasTrooperTemplate(side: 0 | 1, kind: TrooperKind, variant: number) {
  return templates.has(`${side}|${kind}|${variant}`);
}

/** how many faces each kind of soldier comes in, per side */
export const TROOPER_VARIANTS: Record<TrooperKind, number> = { rifle: 3, marksman: 1, at: 2 };

/**
 * Build the soldier models ahead of need, one at a time when the page is idle, so nothing stalls a frame later.
 * Returns a cancel function.
 */
export function prewarmTroopers(delayMs = 1200, onDone?: () => void): () => void {
  const todo: [0 | 1, TrooperKind, number][] = [];
  for (const kind of ["rifle", "marksman", "at"] as TrooperKind[])
    for (let v = 0; v < TROOPER_VARIANTS[kind]; v++) for (const side of [0, 1] as const) if (!hasTrooperTemplate(side, kind, v)) todo.push([side, kind, v]);
  let stop = false;
  let handle = 0;
  const idle = (fn: () => void): number =>
    typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(fn, { timeout: 1500 }) : (setTimeout(fn, 200) as unknown as number);
  const next = () => {
    if (stop) return;
    const job = todo.shift();
    if (!job) return void onDone?.();
    trooperTemplate(...job);
    handle = idle(next);
  };
  const t = window.setTimeout(() => (handle = idle(next)), delayMs);
  return () => {
    stop = true;
    clearTimeout(t);
    if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(handle);
  };
}

// ------------------------------------------------------------------ the distant figures

export type FarPose = "aim" | "walkA" | "walkB" | "kneel" | "dead";

/** a texture's average colour (linear), for folding a textured part into a plain vertex colour */
function averageColour(tex: THREE.Texture): THREE.Color {
  const img = tex.image as CanvasImageSource & { width: number; height: number };
  const c = document.createElement("canvas");
  c.width = c.height = 8;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, 8, 8);
  const d = g.getImageData(0, 0, 8, 8).data;
  let r = 0, gg = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    gg += d[i + 1];
    b += d[i + 2];
  }
  const n = (d.length / 4) * 255;
  return new THREE.Color().setRGB(r / n, gg / n, b / n, THREE.SRGBColorSpace);
}
const avgCache = new Map<THREE.Texture, THREE.Color>();

/**
 * One soldier, posed and frozen into a single light geometry with vertex colours (about a tenth of the close-up
 * model's triangles), for the instanced figures further from the camera. The same body, kit and proportions as the
 * close-up model, so switching between them is hard to see.
 */
export function farTrooperGeometry(side: 0 | 1, kind: TrooperKind, variant: number, pose: FarPose): THREE.BufferGeometry {
  const prev = DETAIL;
  DETAIL = 0.42;
  let t: Template;
  try {
    t = trooperTemplate(side, kind, variant, true);
  } finally {
    DETAIL = prev;
  }
  const tr = new Trooper(t, kind, false);
  const st: TrooperState = { alive: pose !== "dead", deadFor: pose === "dead" ? 6 : 0, moving: pose === "walkA" || pose === "walkB", speed: 0, aim: 0, crouch: pose === "kneel", reload: -1, shotAge: 99, hitAge: 99, fall: 1 };
  for (let i = 0; i < 4; i++) tr.update(st, 0.5);
  // then the stride itself, mid-step
  tr.phase = pose === "walkA" ? Math.PI / 2 : pose === "walkB" ? (Math.PI * 3) / 2 : 0;
  tr.update({ ...st, speed: st.moving ? 1.6 : 0 }, 1e-6);
  tr.root.updateMatrixWorld(true);
  const bm = tr.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, t.inverses[i]));
  const nm = bm.map((m) => new THREE.Matrix3().getNormalMatrix(m));
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (const part of t.parts) {
    const P = part.geo.attributes.position;
    const N = part.geo.attributes.normal;
    const C = part.geo.attributes.color;
    const SI = part.geo.attributes.skinIndex;
    const mat = part.mat as THREE.MeshStandardMaterial;
    const base = new THREE.Color(mat.color ?? "#808080");
    if (mat.map) {
      let a = avgCache.get(mat.map);
      if (!a) avgCache.set(mat.map, (a = averageColour(mat.map)));
      base.multiply(a);
    }
    for (let i = 0; i < P.count; i++) {
      const j = SI.getX(i);
      v.fromBufferAttribute(P, i).applyMatrix4(bm[j]);
      pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i).applyMatrix3(nm[j]).normalize();
      nor.push(v.x, v.y, v.z);
      if (C) c.fromBufferAttribute(C, i);
      else c.copy(base);
      col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

/** run jobs one at a time when the page is idle; returns a cancel function */
export function idleJobs(jobs: (() => void)[], delayMs = 0): () => void {
  let stop = false;
  let handle = 0;
  const idle = (fn: () => void): number =>
    typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(fn, { timeout: 1500 }) : (setTimeout(fn, 120) as unknown as number);
  const next = () => {
    if (stop) return;
    const job = jobs.shift();
    if (!job) return;
    job();
    handle = idle(next);
  };
  const t = window.setTimeout(() => (handle = idle(next)), delayMs);
  return () => {
    stop = true;
    clearTimeout(t);
    if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(handle);
  };
}
