// A full-size armoured champion for the 1v1 duel: plate harness over mail, a tabard with the house crest, a closed
// great helm with a plume, articulated gauntlets with fingers, a heater shield on the left arm (always), and five
// one-handed weapons (arming sword, longsword, bearded axe, war spear, war hammer). Arms reach with two-bone IK, so
// each attack is authored as the path of the hand and the weapon through the swing; legs plant their feet with IK
// too, with a stride matched to speed so they never skate. Every motion is driven by the duel simulation's state
// and timing, so what you see is exactly what the server decides.
//
// When rigged character models are added (see public/models/README.md), only the body changes; the weapons, timing
// and poses here stay the reference.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { attackFor, CHARGE_MAX, SWITCH_TICKS, type FighterView, type WeaponId } from "../../game/duel";
import { bannerTexture, MAT, plain, shade } from "../kit";

export interface WarriorLook {
  /** house colour (tabard, plume, shield) */
  cloth: string;
  crest: string | null;
  /** polished steel, or blackened for the rival */
  steel: "bright" | "dark";
}

// ------------------------------------------------------------------ materials

function noiseNormalMap(seed: number, scale: number, strength: number): THREE.Texture {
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

function mailNormalMap(): THREE.Texture {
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

function mats(look: WarriorLook) {
  hammered ??= noiseNormalMap(7, 2, 0.9);
  mailNor ??= mailNormalMap();
  const key = `${look.cloth}|${look.steel}|${look.crest?.slice(0, 30)}`;
  const get = <T extends THREE.Material>(k: string, make: () => T): T => {
    const kk = `${key}|${k}`;
    let m = matCache.get(kk) as T | undefined;
    if (!m) matCache.set(kk, (m = make()));
    return m;
  };
  const bright = look.steel === "bright";
  return {
    plate: get("plate", () => new THREE.MeshStandardMaterial({
      color: bright ? "#b4b9bf" : "#4d5157", metalness: 1, roughness: bright ? 0.34 : 0.42, normalMap: hammered!, normalScale: new THREE.Vector2(0.35, 0.35),
    })),
    trim: get("trim", () => new THREE.MeshStandardMaterial({ color: bright ? "#c9a14a" : "#a7742f", metalness: 1, roughness: 0.3 })),
    mail: get("mail", () => new THREE.MeshStandardMaterial({ color: bright ? "#80868c" : "#4a4d52", metalness: 0.9, roughness: 0.55, normalMap: mailNor!, normalScale: new THREE.Vector2(1.2, 1.2) })),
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
type Mats = ReturnType<typeof mats>;

// ------------------------------------------------------------------ geometry helpers

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Authoring space for poses: right, up, forward (the model faces +z, so its right is -x). */
const P = (r: number, u: number, f: number) => new THREE.Vector3(-r, u, f);

function lathe(points: [number, number][], seg = 24, depth = 1): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  g.scale(1, 1, depth);
  g.computeVertexNormals();
  return g;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, at?: { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; s?: number }) {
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

function extrude(shape: THREE.Shape, depth: number, bevel = 0.004): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 12 });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ weapons
// Weapon space: the grip (right hand) at the origin, the haft/blade along +y, the cutting edge / striking face
// along +z. Every weapon is held in the right hand; the left arm always carries the shield.

interface WeaponModel {
  group: THREE.Group;
  /** where the tip / head is, along +y (for trails and sparks) */
  tip: number;
  /** long weapons are carried on the back; short ones at the hip (where the draw reaches to) */
  onBack: boolean;
}

function swordModel(m: Mats): WeaponModel {
  const g = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(0, -0.026);
  s.lineTo(0.78, -0.02);
  s.quadraticCurveTo(0.85, -0.012, 0.9, 0);
  s.quadraticCurveTo(0.85, 0.012, 0.78, 0.02);
  s.lineTo(0, 0.026);
  s.closePath();
  const blade = extrude(s, 0.006, 0.0035);
  blade.rotateZ(Math.PI / 2); // length along +y
  blade.rotateY(Math.PI / 2); // width along z (the edges), thin along x
  g.add(mesh(blade, m.blade, { y: 0.085 }));
  // fuller (a darker groove down the middle)
  g.add(mesh(new THREE.BoxGeometry(0.0075, 0.55, 0.012), m.plate, { y: 0.4 }));
  // cross-guard, curving down slightly at the ends
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.028, 0.12), m.trim, { y: 0.075 }));
  g.add(mesh(new THREE.BoxGeometry(0.026, 0.024, 0.07), m.trim, { y: 0.066, z: 0.085, rx: 0.35 }));
  g.add(mesh(new THREE.BoxGeometry(0.026, 0.024, 0.07), m.trim, { y: 0.066, z: -0.085, rx: -0.35 }));
  g.add(mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.13, 10), m.grip, { y: 0 }));
  g.add(mesh(new THREE.SphereGeometry(0.028, 14, 10), m.trim, { y: -0.08, s: 1 }));
  return { group: g, tip: 0.98, onBack: false };
}

function longswordModel(m: Mats): WeaponModel {
  const g = new THREE.Group();
  // a long, tapering blade with a strong point for thrusting
  const s = new THREE.Shape();
  s.moveTo(0, -0.024);
  s.lineTo(0.62, -0.019);
  s.quadraticCurveTo(0.98, -0.012, 1.08, 0);
  s.quadraticCurveTo(0.98, 0.012, 0.62, 0.019);
  s.lineTo(0, 0.024);
  s.closePath();
  const blade = extrude(s, 0.0065, 0.0035);
  blade.rotateZ(Math.PI / 2);
  blade.rotateY(Math.PI / 2);
  g.add(mesh(blade, m.blade, { y: 0.1 }));
  g.add(mesh(new THREE.BoxGeometry(0.0078, 0.6, 0.011), m.plate, { y: 0.43 }));
  // straight, wide cross with a ring of steel at the centre
  g.add(mesh(new THREE.BoxGeometry(0.028, 0.026, 0.25), m.plate, { y: 0.09 }));
  g.add(mesh(new THREE.TorusGeometry(0.026, 0.006, 6, 14), m.plate, { y: 0.09, ry: Math.PI / 2 }));
  // a longer, leather-wrapped grip for a hand and a half, and a wheel pommel
  g.add(mesh(new THREE.CylinderGeometry(0.016, 0.019, 0.2, 10), m.grip, { y: -0.02 }));
  g.add(mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.018, 16), m.trim, { y: -0.135, rz: Math.PI / 2 }));
  return { group: g, tip: 1.18, onBack: true };
}

function axeModel(m: Mats): WeaponModel {
  const g = new THREE.Group();
  // a one-handed haft (with the shield in the other hand)
  g.add(mesh(new THREE.CylinderGeometry(0.018, 0.021, 0.84, 10), m.wood, { y: 0.2 }));
  g.add(mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.16, 10), m.grip, { y: -0.01 }));
  // bearded blade
  const s = new THREE.Shape();
  s.moveTo(0, 0.05);
  s.lineTo(0.09, 0.07);
  s.quadraticCurveTo(0.2, 0.13, 0.24, 0.12);
  s.quadraticCurveTo(0.27, 0.0, 0.24, -0.16);
  s.quadraticCurveTo(0.14, -0.13, 0.08, -0.04);
  s.lineTo(0, -0.04);
  s.closePath();
  const head = extrude(s, 0.016, 0.004);
  head.rotateY(-Math.PI / 2); // blade toward +z
  g.add(mesh(head, m.blade, { y: 0.52 }));
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.11, 0.06), m.plate, { y: 0.525, z: -0.01 }));
  g.add(mesh(new THREE.BoxGeometry(0.035, 0.05, 0.06), m.plate, { y: 0.53, z: -0.06 }));
  g.add(mesh(new THREE.ConeGeometry(0.022, 0.05, 8), m.plate, { y: -0.23, rx: Math.PI }));
  return { group: g, tip: 0.6, onBack: false };
}

function spearModel(m: Mats, cloth: THREE.Material): WeaponModel {
  const g = new THREE.Group();
  // held at the balance point, about a third of the way up the shaft
  g.add(mesh(new THREE.CylinderGeometry(0.017, 0.02, 2.15, 10), m.wood, { y: 0.35 }));
  g.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.16, 10), m.grip, { y: 0 }));
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.quadraticCurveTo(0.05, 0.08, 0.04, 0.2);
  s.lineTo(0, 0.36);
  s.lineTo(-0.04, 0.2);
  s.quadraticCurveTo(-0.05, 0.08, 0, 0);
  const blade = extrude(s, 0.008, 0.004);
  blade.rotateY(Math.PI / 2);
  g.add(mesh(blade, m.blade, { y: 1.45 }));
  g.add(mesh(new THREE.CylinderGeometry(0.014, 0.024, 0.12, 10), m.plate, { y: 1.4 }));
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.012, 0.12, 10, 1, true), cloth, { y: 1.29 }));
  g.add(mesh(new THREE.ConeGeometry(0.02, 0.09, 8), m.plate, { y: -0.75, rx: Math.PI }));
  return { group: g, tip: 1.8, onBack: true };
}

function hammerModel(m: Mats): WeaponModel {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.02, 0.023, 0.8, 10), m.wood, { y: 0.2 }));
  g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.17, 10), m.grip, { y: -0.01 }));
  // langets (steel strips down the haft)
  g.add(mesh(new THREE.BoxGeometry(0.046, 0.28, 0.012), m.plate, { y: 0.44 }));
  g.add(mesh(new THREE.BoxGeometry(0.012, 0.28, 0.046), m.plate, { y: 0.44 }));
  // head: flat striking face toward +z, spike behind, top spike
  g.add(mesh(new THREE.BoxGeometry(0.095, 0.1, 0.13), m.plate, { y: 0.6, z: 0.05 }));
  g.add(mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.04, 8), m.plate, { y: 0.6, z: 0.13, rx: Math.PI / 2 }));
  g.add(mesh(new THREE.ConeGeometry(0.035, 0.17, 6), m.plate, { y: 0.6, z: -0.09, rx: -Math.PI / 2 }));
  g.add(mesh(new THREE.ConeGeometry(0.025, 0.11, 6), m.plate, { y: 0.7 }));
  g.add(mesh(new THREE.ConeGeometry(0.024, 0.05, 8), m.plate, { y: -0.21, rx: Math.PI }));
  return { group: g, tip: 0.66, onBack: false };
}

function weaponModel(id: WeaponId, m: Mats): WeaponModel {
  switch (id) {
    case "sword":
      return swordModel(m);
    case "longsword":
      return longswordModel(m);
    case "axe":
      return axeModel(m);
    case "spear":
      return spearModel(m, m.cloth);
    case "hammer":
      return hammerModel(m);
  }
}

function shieldModel(m: Mats): THREE.Group {
  const g = new THREE.Group();
  const heater = (w: number, h: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w, h * 0.45);
    s.lineTo(w, h * 0.45);
    s.lineTo(w, h * 0.05);
    s.quadraticCurveTo(w * 0.95, -h * 0.35, 0, -h * 0.55);
    s.quadraticCurveTo(-w * 0.95, -h * 0.35, -w, h * 0.05);
    s.closePath();
    return s;
  };
  const back = extrude(heater(0.27, 0.68), 0.03, 0.01);
  g.add(mesh(back, m.plate));
  const faceGeo = new THREE.ShapeGeometry(heater(0.245, 0.62), 16);
  const uv = faceGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + 0.245) / 0.49, (uv.getY(i) + 0.37) / 0.68);
  g.add(mesh(faceGeo, m.shieldFace, { z: 0.026 }));
  // a steel rim along the top edge, and the boss
  g.add(mesh(new THREE.BoxGeometry(0.56, 0.022, 0.05), m.trim, { y: 0.305, z: 0.008 }));
  g.add(mesh(new THREE.SphereGeometry(0.045, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.trim, { z: 0.03, rx: Math.PI / 2 }));
  // enarmes (straps) on the back
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.035, 0.02), m.leather, { y: 0.05, z: -0.03 }));
  g.add(mesh(new THREE.BoxGeometry(0.035, 0.2, 0.02), m.leather, { y: -0.04, z: -0.03 }));
  return g;
}

// ------------------------------------------------------------------ gauntlet (fist around a grip along +y)

function gauntlet(m: Mats, left: boolean): THREE.Group {
  const g = new THREE.Group();
  const side = left ? -1 : 1;
  // back of the hand plate, behind the grip (-x side is the knuckles' direction)
  g.add(mesh(new THREE.BoxGeometry(0.035, 0.092, 0.07), m.plate, { x: -0.04 * side, y: 0, z: -0.012 }));
  // palm (leather) on the other side
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.088, 0.055), m.darkLeather, { x: 0.0, y: 0, z: -0.04 }));
  // four fingers curled around the grip, each in three segments
  for (let f = 0; f < 4; f++) {
    const y = 0.034 - f * 0.023;
    const r = 0.028;
    for (let k = 0; k < 3; k++) {
      const a = -0.9 + k * 1.05; // around the grip
      const seg = mesh(new THREE.BoxGeometry(0.02, 0.019, 0.028), k === 0 ? m.plate : m.darkLeather);
      seg.position.set(Math.cos(a + Math.PI * 0.65) * r * side, y, Math.sin(a + Math.PI * 0.65) * r + 0.004);
      seg.rotation.y = -(a + Math.PI * 0.65) * side;
      g.add(seg);
    }
  }
  // thumb wrapping over the fingers
  g.add(mesh(new THREE.BoxGeometry(0.022, 0.05, 0.022), m.plate, { x: 0.02 * side, y: 0.05, z: 0.02, rz: 0.5 * side }));
  // flared cuff
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.07, 12, 1, true), m.plate, { x: -0.035 * side, y: -0.075, z: -0.02, rz: 0.15 * side }));
  return g;
}

// ------------------------------------------------------------------ the body

const HIP_H = 0.98;
const UPPER = 0.3;
const FORE = 0.27;
const THIGH = 0.46;
const SHIN = 0.45;

interface Limb {
  a: THREE.Object3D;
  b: THREE.Object3D;
  end: THREE.Object3D;
}

function buildArm(m: Mats, left: boolean): Limb {
  const a = new THREE.Object3D();
  const b = new THREE.Object3D();
  const end = new THREE.Object3D();
  b.position.y = -UPPER;
  end.position.y = -FORE;
  a.add(b);
  b.add(end);
  // upper arm: mail sleeve with a rerebrace plate
  a.add(mesh(new THREE.CapsuleGeometry(0.06, UPPER - 0.08, 4, 12), m.mail, { y: -UPPER / 2 }));
  a.add(mesh(new THREE.CylinderGeometry(0.067, 0.061, UPPER * 0.6, 14, 1, true, Math.PI * 0.15, Math.PI * 1.4), m.plate, { y: -UPPER * 0.55 }));
  // couter (elbow cop) with a fan
  b.add(mesh(new THREE.SphereGeometry(0.064, 14, 10), m.plate, { z: -0.01 }));
  b.add(mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 16, 1, false, 0, Math.PI), m.plate, { x: left ? 0.045 : -0.045, rz: Math.PI / 2, ry: left ? 0 : Math.PI }));
  // forearm: vambrace
  b.add(mesh(new THREE.CapsuleGeometry(0.05, FORE - 0.08, 4, 12), m.mail, { y: -FORE / 2 }));
  b.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, FORE * 0.72, 14), m.plate, { y: -FORE * 0.5 }));
  return { a, b, end };
}

function buildLeg(m: Mats): Limb & { foot: THREE.Object3D } {
  const a = new THREE.Object3D();
  const b = new THREE.Object3D();
  const end = new THREE.Object3D();
  const foot = new THREE.Object3D();
  b.position.y = -THIGH;
  end.position.y = -SHIN;
  a.add(b);
  b.add(end);
  end.add(foot);
  a.add(mesh(new THREE.CapsuleGeometry(0.08, THIGH - 0.1, 4, 12), m.mail, { y: -THIGH / 2 }));
  // cuisse (thigh plate, front)
  a.add(mesh(new THREE.CylinderGeometry(0.092, 0.077, THIGH * 0.72, 14, 1, true, -Math.PI * 0.6, Math.PI * 1.2), m.plate, { y: -THIGH * 0.5 }));
  // poleyn (knee cop) with side wing
  b.add(mesh(new THREE.SphereGeometry(0.068, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.7), m.plate, { z: 0.02, rx: Math.PI / 2 }));
  b.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.012, 14, 1, false, 0, Math.PI), m.plate, { x: 0.06, z: 0.01, rz: Math.PI / 2 }));
  // greave
  b.add(mesh(new THREE.CylinderGeometry(0.068, 0.054, SHIN * 0.86, 14), m.plate, { y: -SHIN * 0.5 }));
  // sabaton: a pointed steel shoe
  const s = new THREE.Shape();
  s.moveTo(-0.07, 0);
  s.lineTo(0.17, 0);
  s.quadraticCurveTo(0.2, 0.012, 0.16, 0.035);
  s.quadraticCurveTo(0.08, 0.07, 0.02, 0.1);
  s.lineTo(-0.07, 0.1);
  s.closePath();
  const sab = extrude(s, 0.085, 0.012);
  sab.rotateY(-Math.PI / 2);
  foot.add(mesh(sab, m.plate, { y: -0.075 }));
  return { a, b, end, foot };
}

function buildTorso(m: Mats, chest: THREE.Object3D, spine: THREE.Object3D, hips: THREE.Object3D) {
  // breastplate (front) and backplate, one lathe, flattened front-to-back
  chest.add(
    mesh(
      lathe([[0.001, -0.32], [0.16, -0.32], [0.172, -0.22], [0.192, -0.08], [0.206, 0.05], [0.202, 0.14], [0.17, 0.2], [0.1, 0.235], [0.001, 0.24]], 28, 0.72),
      m.plate,
    ),
  );
  // a raised medial ridge and a gold neckline
  chest.add(mesh(new THREE.BoxGeometry(0.014, 0.42, 0.02), m.plate, { y: -0.05, z: 0.142 }));
  chest.add(mesh(new THREE.TorusGeometry(0.105, 0.012, 8, 24, Math.PI), m.trim, { y: 0.2, z: 0.03, rx: -1.1 }));
  // tabard: front and back panels hanging from the shoulders over the plate
  const panel = (front: boolean) => {
    const geo = new THREE.CylinderGeometry(0.212, 0.23, 0.5, 12, 4, true, front ? -0.75 : Math.PI - 0.75, 1.5);
    const p = mesh(geo, front ? m.tabard : m.cloth, { y: -0.08 });
    p.scale.z = 0.76;
    return p;
  };
  chest.add(panel(true), panel(false));
  // gorget
  chest.add(mesh(new THREE.CylinderGeometry(0.075, 0.12, 0.09, 18), m.plate, { y: 0.255 }));
  // pauldrons: three overlapping lames each side
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const l = mesh(new THREE.SphereGeometry(0.115 - k * 0.012, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), m.plate);
      l.position.set(side * (0.205 + k * 0.012), 0.2 - k * 0.055, 0);
      l.rotation.z = -side * (0.55 + k * 0.15);
      l.scale.set(1, 0.75, 1.05);
      chest.add(l);
    }
    const rim = mesh(new THREE.TorusGeometry(0.103, 0.008, 6, 20), m.trim, { x: side * 0.205, y: 0.2, rz: -side * 0.55, rx: Math.PI / 2 });
    rim.scale.set(1, 1.05, 0.75);
    chest.add(rim);
  }
  // fauld: lames around the belly, then belt
  for (let k = 0; k < 3; k++) {
    spine.add(mesh(new THREE.CylinderGeometry(0.168 + k * 0.006, 0.172 + k * 0.008, 0.06, 22, 1, true), m.plate, { y: 0.0 - k * 0.05, s: 1 }));
  }
  spine.children.slice(-3).forEach((c) => (c.scale.z = 0.74));
  hips.add(mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.05, 22), m.leather, { y: -0.02 }));
  hips.children[hips.children.length - 1].scale.z = 0.75;
  hips.add(mesh(new THREE.BoxGeometry(0.06, 0.05, 0.02), m.trim, { y: -0.02, z: 0.137 }));
  // mail skirt under the tabard
  const skirt = mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.3, 20, 1, true), m.mail, { y: -0.18 });
  skirt.scale.z = 0.8;
  hips.add(skirt);
}

function buildHead(m: Mats, head: THREE.Object3D) {
  // great helm: a barrel with a domed top
  const helm = lathe([[0.001, 0.17], [0.07, 0.165], [0.11, 0.14], [0.128, 0.09], [0.13, 0.0], [0.128, -0.09], [0.12, -0.13], [0.001, -0.13]], 28, 1.05);
  head.add(mesh(helm, m.plate, { y: 0.02 }));
  // eye slits (vision), breaths, and a gold cross on the face
  head.add(mesh(new THREE.BoxGeometry(0.2, 0.014, 0.03), m.slit, { y: 0.045, z: 0.124 }));
  head.add(mesh(new THREE.BoxGeometry(0.2, 0.006, 0.02), m.trim, { y: 0.065, z: 0.131 }));
  for (let i = 0; i < 5; i++) head.add(mesh(new THREE.BoxGeometry(0.008, 0.008, 0.02), m.slit, { x: 0.035 + (i % 3) * 0.022, y: -0.03 - Math.floor(i / 3) * 0.025, z: 0.126 }));
  head.add(mesh(new THREE.BoxGeometry(0.016, 0.2, 0.012), m.trim, { y: -0.01, z: 0.137 }));
  head.add(mesh(new THREE.BoxGeometry(0.12, 0.014, 0.012), m.trim, { y: 0.115, z: 0.12 }));
  // plume of horsehair sweeping back
  const curve = new THREE.CatmullRomCurve3([V(0, 0.16, 0.03), V(0, 0.24, -0.03), V(0, 0.22, -0.15), V(0, 0.1, -0.26), V(0, -0.05, -0.3)]);
  const tube = new THREE.TubeGeometry(curve, 20, 0.035, 8, false);
  tube.scale(0.45, 1, 1); // flatten the plume into a crest
  tube.computeVertexNormals();
  head.add(mesh(tube, m.plume));
  head.add(mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.04, 10), m.trim, { y: 0.17, z: 0.02 }));
}

// ------------------------------------------------------------------ poses

interface Key {
  s: number; // 0..3: windup 0-1, strike 1-2, recovery 2-3
  hand: THREE.Vector3;
  dir: THREE.Vector3;
  twist?: number;
  lean?: number;
  drop?: number;
  step?: number;
}
const K = (s: number, hand: [number, number, number], dir: [number, number, number], o: Partial<Omit<Key, "s" | "hand" | "dir">> = {}): Key => ({
  s,
  hand: P(...hand),
  dir: P(...dir).normalize(),
  ...o,
});

interface Stance {
  guard: Key;
  /** shield up: the weapon is drawn back, ready to answer */
  block: Key;
  /** running flat out */
  sprint: Key;
  victory: Key;
  light: Key[][];
  heavy: Key[];
}

// Every stance is one-handed (right hand), with the shield on the left arm.
const STANCE: Record<WeaponId, Stance> = {
  sword: {
    guard: K(0, [0.27, 1.08, 0.33], [-0.12, 0.8, 0.55]),
    block: K(0, [0.32, 1.22, 0.06], [-0.02, 0.92, 0.32], { twist: 0.12 }),
    sprint: K(0, [0.3, 0.98, 0.1], [0.05, 0.45, 0.9], { lean: 0.22 }),
    victory: K(0, [0.22, 2.02, 0.12], [0.02, 1, 0.12]),
    light: [
      [K(1, [0.5, 1.42, -0.05], [0.55, 0.35, -0.75], { twist: 0.5 }), K(1.5, [0.05, 1.3, 0.62], [-0.35, 0.1, 0.95], { twist: -0.15, lean: 0.12 }), K(2, [-0.35, 1.15, 0.42], [-0.95, -0.1, 0.25], { twist: -0.5, lean: 0.1 }), K(2.5, [-0.15, 1.12, 0.38], [-0.5, 0.5, 0.6], { twist: -0.25 })],
      [K(1, [-0.28, 1.3, 0.25], [-0.85, 0.3, -0.3], { twist: -0.5 }), K(1.5, [0.05, 1.25, 0.6], [0.3, 0.15, 0.95], { lean: 0.1 }), K(2, [0.5, 1.32, 0.25], [0.9, 0.3, -0.1], { twist: 0.45 }), K(2.5, [0.38, 1.2, 0.3], [0.3, 0.7, 0.4], { twist: 0.2 })],
      [K(1, [0.32, 1.25, -0.15], [0, 0.05, 1], { twist: 0.35, lean: -0.05 }), K(1.5, [0.06, 1.3, 0.78], [-0.05, 0, 1], { twist: -0.35, lean: 0.22, step: 0.3 }), K(2.1, [0.06, 1.3, 0.76], [-0.05, 0, 1], { twist: -0.35, lean: 0.2, step: 0.3 })],
    ],
    heavy: [K(1, [0.2, 1.98, -0.08], [0.05, 0.35, -0.95], { lean: -0.15, twist: 0.25 }), K(1.45, [0.1, 1.55, 0.6], [0, 0.65, 0.8], { lean: 0.15 }), K(2, [0.05, 0.95, 0.58], [0, -0.45, 0.9], { lean: 0.32, drop: 0.08, step: 0.2 }), K(2.6, [0.08, 0.98, 0.55], [0, -0.3, 0.95], { lean: 0.25, drop: 0.06, step: 0.2 })],
  },
  longsword: {
    // the longer blade sits further back, point at the rival's eyes
    guard: K(0, [0.29, 1.14, 0.26], [-0.1, 0.62, 0.78]),
    block: K(0, [0.34, 1.3, 0.0], [-0.02, 0.85, 0.45], { twist: 0.12 }),
    sprint: K(0, [0.3, 0.98, 0.06], [0.04, 0.55, 0.84], { lean: 0.22 }),
    victory: K(0, [0.24, 2.05, 0.1], [0.02, 1, 0.08]),
    light: [
      // a rising forehand diagonal, a backhand cut, then a straight thrust
      [K(1, [0.52, 1.5, -0.1], [0.5, 0.45, -0.75], { twist: 0.55 }), K(1.5, [0.08, 1.32, 0.66], [-0.4, 0.05, 0.92], { twist: -0.15, lean: 0.12 }), K(2, [-0.36, 1.1, 0.42], [-0.92, -0.2, 0.3], { twist: -0.5, lean: 0.12 }), K(2.5, [-0.12, 1.14, 0.36], [-0.45, 0.45, 0.7], { twist: -0.25 })],
      [K(1, [-0.3, 1.34, 0.2], [-0.85, 0.35, -0.35], { twist: -0.55 }), K(1.5, [0.06, 1.28, 0.64], [0.32, 0.12, 0.94], { lean: 0.12 }), K(2, [0.52, 1.3, 0.22], [0.9, 0.25, -0.15], { twist: 0.5 }), K(2.5, [0.38, 1.22, 0.28], [0.3, 0.65, 0.45], { twist: 0.2 })],
      [K(1, [0.34, 1.32, -0.25], [-0.02, 0.06, 1], { twist: 0.4, lean: -0.06 }), K(1.5, [0.05, 1.33, 0.86], [-0.04, 0.0, 1], { twist: -0.38, lean: 0.26, step: 0.35 }), K(2.15, [0.05, 1.33, 0.84], [-0.04, 0.0, 1], { twist: -0.38, lean: 0.24, step: 0.35 })],
    ],
    // a deep lunge thrust, the point driving between shield and body
    heavy: [K(1, [0.36, 1.38, -0.32], [-0.04, 0.08, 1], { twist: 0.55, lean: -0.12, drop: 0.06 }), K(1.4, [0.1, 1.28, 0.7], [-0.05, -0.04, 1], { twist: -0.3, lean: 0.3, step: 0.4, drop: 0.12 }), K(2, [0.05, 1.25, 0.9], [-0.05, -0.05, 1], { twist: -0.42, lean: 0.36, step: 0.45, drop: 0.14 }), K(2.6, [0.08, 1.22, 0.86], [-0.05, 0.0, 1], { twist: -0.38, lean: 0.3, step: 0.42, drop: 0.12 })],
  },
  axe: {
    guard: K(0, [0.28, 1.06, 0.3], [-0.1, 0.86, 0.45]),
    block: K(0, [0.33, 1.26, 0.02], [0.05, 0.95, 0.25], { twist: 0.12 }),
    sprint: K(0, [0.32, 0.95, 0.06], [0.05, 0.75, 0.6], { lean: 0.22 }),
    victory: K(0, [0.25, 1.98, 0.06], [-0.2, 1, 0.1]),
    light: [
      [K(1, [0.4, 1.66, -0.05], [0.4, 0.6, -0.7], { twist: 0.55 }), K(1.5, [0.1, 1.35, 0.52], [-0.3, 0.2, 0.95], { lean: 0.1 }), K(2, [-0.3, 0.98, 0.45], [-0.75, -0.45, 0.45], { twist: -0.4, lean: 0.2 }), K(2.5, [-0.1, 1.05, 0.42], [-0.4, 0.4, 0.7], { twist: -0.2 })],
      [K(1, [-0.25, 1.05, 0.25], [-0.8, -0.2, -0.5], { twist: -0.5 }), K(1.5, [0.05, 1.22, 0.55], [0.2, 0.3, 0.95]), K(2, [0.4, 1.5, 0.25], [0.85, 0.45, 0.1], { twist: 0.45 }), K(2.5, [0.3, 1.3, 0.3], [0.3, 0.8, 0.3], { twist: 0.2 })],
    ],
    heavy: [K(1, [0.2, 1.96, -0.22], [0.1, 0.1, -1], { lean: -0.25, twist: 0.3 }), K(1.45, [0.08, 1.5, 0.56], [0, 0.75, 0.65]), K(2, [0.02, 0.86, 0.62], [0, -0.6, 0.8], { lean: 0.4, drop: 0.12, step: 0.25 }), K(2.6, [0.02, 0.9, 0.6], [0, -0.5, 0.85], { lean: 0.35, drop: 0.1, step: 0.25 })],
  },
  spear: {
    // held underarm at the balance point, the head well forward
    guard: K(0, [0.25, 1.06, 0.04], [-0.1, 0.16, 1]),
    // overarm behind the shield wall, point still on the rival
    block: K(0, [0.3, 1.52, -0.08], [-0.06, -0.12, 1], { twist: 0.1 }),
    sprint: K(0, [0.3, 1.0, 0.02], [0.0, 0.3, 1], { lean: 0.2 }),
    victory: K(0, [0.26, 1.6, 0.1], [0, 1, 0.05]),
    light: [
      [K(1, [0.26, 1.15, -0.26], [-0.08, 0.08, 1], { twist: 0.25 }), K(1.5, [0.1, 1.2, 0.5], [-0.06, 0.04, 1], { lean: 0.15, twist: -0.2, step: 0.15 }), K(2.1, [0.1, 1.2, 0.48], [-0.06, 0.04, 1], { lean: 0.14, twist: -0.2, step: 0.15 })],
      [K(1, [0.26, 1.48, -0.24], [-0.06, -0.1, 1], { twist: 0.25 }), K(1.5, [0.08, 1.42, 0.5], [-0.05, -0.14, 1], { lean: 0.15, twist: -0.2, step: 0.15 }), K(2.1, [0.08, 1.4, 0.48], [-0.05, -0.14, 1], { lean: 0.14, twist: -0.2, step: 0.15 })],
      [K(1, [0.3, 1.1, -0.36], [-0.05, 0.08, 1], { twist: 0.4, drop: 0.06 }), K(1.5, [0.05, 1.2, 0.72], [-0.04, 0.02, 1], { lean: 0.3, twist: -0.3, step: 0.38, drop: 0.08 }), K(2.2, [0.05, 1.2, 0.7], [-0.04, 0.02, 1], { lean: 0.28, twist: -0.3, step: 0.38, drop: 0.08 })],
    ],
    heavy: [K(1, [0.42, 1.0, -0.1], [0.85, -0.3, -0.4], { twist: 0.6, drop: 0.15 }), K(1.5, [0.1, 0.95, 0.42], [-0.1, -0.35, 0.95], { drop: 0.25, lean: 0.15 }), K(2, [-0.3, 0.95, 0.3], [-0.9, -0.3, 0.25], { twist: -0.6, drop: 0.22 }), K(2.5, [-0.05, 1.0, 0.2], [-0.4, 0.05, 0.9], { twist: -0.3, drop: 0.12 })],
  },
  hammer: {
    guard: K(0, [0.28, 1.04, 0.28], [-0.1, 0.9, 0.35]),
    block: K(0, [0.34, 1.26, 0.0], [0.05, 0.96, 0.22], { twist: 0.12 }),
    sprint: K(0, [0.32, 0.95, 0.06], [0.05, 0.8, 0.55], { lean: 0.22 }),
    victory: K(0, [0.25, 1.98, 0.08], [-0.1, 1, 0.1]),
    light: [
      [K(1, [0.44, 1.46, -0.1], [0.5, 0.55, -0.65], { twist: 0.6 }), K(1.5, [0.1, 1.3, 0.5], [-0.4, 0.15, 0.9], { lean: 0.1 }), K(2, [-0.3, 1.15, 0.36], [-0.95, 0, 0.2], { twist: -0.5, lean: 0.12 }), K(2.5, [-0.1, 1.1, 0.34], [-0.45, 0.5, 0.6], { twist: -0.25 })],
      [K(1, [0.22, 0.86, 0.0], [0.2, -0.6, -0.75], { drop: 0.1, twist: 0.2 }), K(1.5, [0.06, 1.35, 0.5], [0, 0.6, 0.8]), K(2, [0.02, 1.75, 0.3], [0, 0.95, -0.1], { lean: -0.1 }), K(2.5, [0.1, 1.4, 0.3], [0, 0.95, 0.25])],
    ],
    heavy: [K(1, [0.14, 2.05, -0.3], [0, 0.05, -1], { lean: -0.3, twist: 0.2 }), K(1.4, [0.06, 1.45, 0.6], [0, 0.6, 0.8]), K(2, [0.02, 0.72, 0.66], [0, -0.85, 0.5], { lean: 0.5, drop: 0.2, step: 0.3 }), K(2.7, [0.02, 0.75, 0.64], [0, -0.8, 0.55], { lean: 0.45, drop: 0.18, step: 0.3 })],
  },
};

// Where the shield sits (left forearm), in body space, and which way its face points.
const SHIELD = {
  /** at rest on the arm, a little forward, covering the left side */
  guard: { pos: P(-0.27, 1.1, 0.36), normal: P(-0.25, 0, 1).normalize() },
  /** raised: covering chest and head, square to the rival */
  block: { pos: P(-0.05, 1.34, 0.46), normal: P(0, 0.05, 1).normalize() },
  /** pulled in tight to the chest while the weapon swings */
  attack: { pos: P(-0.22, 1.16, 0.26), normal: P(-0.45, 0, 0.9).normalize() },
  /** down at the side while running */
  sprint: { pos: P(-0.33, 0.98, 0.12), normal: P(-0.75, 0.05, 0.65).normalize() },
};

interface Pose {
  hand: THREE.Vector3;
  dir: THREE.Vector3;
  twist: number;
  lean: number;
  drop: number;
  step: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

function lerpPose(a: Pose, b: Pose, t: number, out: Pose): Pose {
  out.hand.lerpVectors(a.hand, b.hand, t);
  out.dir.lerpVectors(a.dir, b.dir, t).normalize();
  out.twist = a.twist + (b.twist - a.twist) * t;
  out.lean = a.lean + (b.lean - a.lean) * t;
  out.drop = a.drop + (b.drop - a.drop) * t;
  out.step = a.step + (b.step - a.step) * t;
  return out;
}

const keyPose = (k: Key): Pose => ({ hand: k.hand.clone(), dir: k.dir.clone(), twist: k.twist ?? 0, lean: k.lean ?? 0, drop: k.drop ?? 0, step: k.step ?? 0 });

/** Sample an attack's keys at s (0..3), smoothly, through the guard pose at both ends. */
function sampleAttack(keys: Key[], guard: Key, s: number, out: Pose): Pose {
  const all = [{ ...guard, s: 0 }, ...keys, { ...guard, s: 3 }];
  let i = 0;
  while (i < all.length - 2 && all[i + 1].s <= s) i++;
  const a = all[i];
  const b = all[i + 1];
  const t = clamp01((s - a.s) / Math.max(1e-3, b.s - a.s));
  // ease in to the wind-up, snap through the strike, ease out of recovery
  const e = s < 1 ? smooth(t) : s < 2 ? t : smooth(t);
  // Catmull-Rom on the hand so swings travel along an arc
  const p0 = all[Math.max(0, i - 1)].hand;
  const p3 = all[Math.min(all.length - 1, i + 2)].hand;
  const p1 = a.hand;
  const p2 = b.hand;
  const t2 = e * e;
  const t3 = t2 * e;
  out.hand.set(0, 0, 0)
    .addScaledVector(p0, -0.5 * t3 + t2 - 0.5 * e)
    .addScaledVector(p1, 1.5 * t3 - 2.5 * t2 + 1)
    .addScaledVector(p2, -1.5 * t3 + 2 * t2 + 0.5 * e)
    .addScaledVector(p3, 0.5 * t3 - 0.5 * t2);
  out.dir.lerpVectors(a.dir, b.dir, e).normalize();
  out.twist = (a.twist ?? 0) + ((b.twist ?? 0) - (a.twist ?? 0)) * e;
  out.lean = (a.lean ?? 0) + ((b.lean ?? 0) - (a.lean ?? 0)) * e;
  out.drop = (a.drop ?? 0) + ((b.drop ?? 0) - (a.drop ?? 0)) * e;
  out.step = (a.step ?? 0) + ((b.step ?? 0) - (a.step ?? 0)) * e;
  return out;
}

// ------------------------------------------------------------------ IK

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();

const BX = new THREE.Vector3();
const BY = new THREE.Vector3();
const BZ = new THREE.Vector3();
const BM = new THREE.Matrix4();
const BQ = new THREE.Quaternion();
const I1 = new THREE.Vector3();
const I2 = new THREE.Vector3();
const I3 = new THREE.Vector3();
const I4 = new THREE.Vector3();
const I5 = new THREE.Vector3();
const I6 = new THREE.Vector3();
const IQ = new THREE.Quaternion();

/** World rotation whose -y points along `along` and whose x is the bend axis. */
function boneQuat(along: THREE.Vector3, bend: THREE.Vector3, out: THREE.Quaternion) {
  BY.copy(along).negate().normalize();
  BX.copy(bend).addScaledVector(BY, -bend.dot(BY)).normalize();
  BZ.crossVectors(BX, BY);
  BM.makeBasis(BX, BY, BZ);
  return out.setFromRotationMatrix(BM);
}

function setWorldQuat(o: THREE.Object3D, world: THREE.Quaternion) {
  o.parent!.getWorldQuaternion(BQ);
  o.quaternion.copy(BQ.invert().multiply(world));
}

/** Two-bone IK: bend `limb` so its end reaches `target`, with the middle joint toward `pole`. Returns the end. */
function solveIK(limb: Limb, l1: number, l2: number, target: THREE.Vector3, pole: THREE.Vector3, out: THREE.Vector3) {
  limb.a.parent!.updateWorldMatrix(true, false);
  const S = limb.a.getWorldPosition(I1);
  const D = I2.subVectors(target, S);
  let d = D.length();
  d = Math.min(Math.max(d, 0.06), (l1 + l2) * 0.999);
  D.normalize();
  const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const A = Math.acos(Math.min(1, Math.max(-1, cosA)));
  I3.subVectors(pole, S);
  const n = I4.crossVectors(D, I3);
  if (n.lengthSq() < 1e-8) n.set(1, 0, 0);
  n.normalize();
  const U = I5.copy(D).applyAxisAngle(n, A);
  boneQuat(U, n, IQ);
  setWorldQuat(limb.a, IQ);
  limb.a.updateWorldMatrix(false, true);
  const E = limb.b.getWorldPosition(I3);
  const L = I6.copy(S).addScaledVector(D, d).sub(E).normalize();
  boneQuat(L, n, IQ);
  setWorldQuat(limb.b, IQ);
  limb.b.updateWorldMatrix(false, true);
  return limb.end.getWorldPosition(out);
}

// ------------------------------------------------------------------ fewer draw calls

/**
 * Bake the meshes that ride on the same bone into one mesh per material. The warrior is built from ~250 small
 * parts for detail; drawing them one by one costs the CPU dearly every frame (twice with shadows). Merged, each
 * bone draws in one or two calls and looks exactly the same.
 */
function mergeStatic(root: THREE.Object3D) {
  const nodes: THREE.Object3D[] = [];
  root.traverse((o) => nodes.push(o));
  for (const node of nodes) {
    const byMat = new Map<THREE.Material, THREE.Mesh[]>();
    for (const c of node.children) {
      const m = c as THREE.Mesh;
      if (!m.isMesh || c.children.length || Array.isArray(m.material) || m.userData.keep) continue;
      const list = byMat.get(m.material as THREE.Material) ?? [];
      list.push(m);
      byMat.set(m.material as THREE.Material, list);
    }
    for (const [mat, list] of byMat) {
      if (list.length < 2) continue;
      const geos = list.map((m) => {
        m.updateMatrix();
        let g = m.geometry.clone().applyMatrix4(m.matrix);
        if (g.index) g = g.toNonIndexed();
        for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
        if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
        return g;
      });
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      for (const m of list) {
        node.remove(m);
        m.geometry.dispose();
      }
      const one = new THREE.Mesh(merged, mat);
      one.castShadow = true;
      one.receiveShadow = true;
      node.add(one);
    }
  }
}

// ------------------------------------------------------------------ the warrior

export class Warrior {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private hips = new THREE.Object3D();
  private spine = new THREE.Object3D();
  private chest = new THREE.Object3D();
  private neck = new THREE.Object3D();
  private head = new THREE.Object3D();
  private shoulderR = new THREE.Object3D();
  private shoulderL = new THREE.Object3D();
  private armR: Limb;
  private armL: Limb;
  private legR: Limb & { foot: THREE.Object3D };
  private legL: Limb & { foot: THREE.Object3D };
  private handR: THREE.Group;
  private handL: THREE.Group;
  private tabardFront: THREE.Object3D;
  private mats: Mats;
  /** weapon models are made the first time they are drawn */
  private weapons = new Map<WeaponId, WeaponModel>();
  private shield: THREE.Group;
  /** the grip in world space, the edge direction, and the tip (for effects) */
  readonly grip = new THREE.Vector3();
  readonly tip = new THREE.Vector3();
  /** the shield's face centre in world space (for block sparks) */
  readonly shieldAt = new THREE.Vector3();
  private edge = new THREE.Vector3(0, 0, 1);
  private lastGrip = new THREE.Vector3();
  private phase = 0;
  private lastStep = 0;
  /** set on the frame a foot comes down (for footstep sounds) */
  footfall = false;
  private pose: Pose = { hand: new THREE.Vector3(), dir: new THREE.Vector3(), twist: 0, lean: 0, drop: 0, step: 0 };
  private shown: Pose = { hand: P(0.27, 1.08, 0.33), dir: P(-0.12, 0.8, 0.55).normalize(), twist: 0, lean: 0, drop: 0, step: 0 };
  private shieldPos = SHIELD.guard.pos.clone();
  private shieldNormal = SHIELD.guard.normal.clone();
  private shieldKick = 0;
  private hitKick = 0;
  private hitSide = 1;
  private lastState = "";
  private koFall = 0;
  private current: WeaponId = "sword";
  /** a soft trail behind the weapon during strikes */
  readonly trail: THREE.Mesh;
  private trailPts: THREE.Vector3[] = [];

  constructor(look: WarriorLook, first: WeaponId = "sword") {
    const m = mats(look);
    this.mats = m;
    this.root.add(this.body);
    this.body.add(this.hips);
    this.hips.position.y = HIP_H;
    this.hips.add(this.spine);
    this.spine.position.y = 0.12;
    this.spine.add(this.chest);
    this.chest.position.y = 0.24;
    this.chest.add(this.neck);
    this.neck.position.y = 0.29;
    this.neck.add(this.head);
    this.head.position.y = 0.11;
    this.neck.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.12, 12), m.mail, { y: 0.03 }));
    buildTorso(m, this.chest, this.spine, this.hips);
    buildHead(m, this.head);

    this.shoulderR.position.set(-0.215, 0.18, 0);
    this.shoulderL.position.set(0.215, 0.18, 0);
    this.chest.add(this.shoulderR, this.shoulderL);
    this.armR = buildArm(m, false);
    this.armL = buildArm(m, true);
    this.shoulderR.add(this.armR.a);
    this.shoulderL.add(this.armL.a);

    this.legR = buildLeg(m);
    this.legL = buildLeg(m);
    this.legR.a.position.set(-0.105, -0.05, 0);
    this.legL.a.position.set(0.105, -0.05, 0);
    this.hips.add(this.legR.a, this.legL.a);

    // tabard skirt panels below the belt (they swing with the legs)
    this.tabardFront = new THREE.Object3D();
    this.tabardFront.position.set(0, -0.04, 0.12);
    const tf = mesh(new THREE.PlaneGeometry(0.3, 0.46, 1, 4), m.tabard, { y: -0.23 });
    const uv = tf.geometry.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.4);
    this.tabardFront.add(tf);
    const tb = new THREE.Object3D();
    tb.position.set(0, -0.04, -0.12);
    tb.add(mesh(new THREE.PlaneGeometry(0.32, 0.46, 1, 4), m.cloth, { y: -0.23 }));
    this.hips.add(this.tabardFront, tb);

    // hands, weapon and shield live in root-space groups positioned each frame
    this.handR = gauntlet(m, false);
    this.handL = gauntlet(m, true);
    this.root.add(this.handR, this.handL);
    this.shield = shieldModel(m);
    this.root.add(this.shield);
    mergeStatic(this.root);
    this.weaponModel(first);

    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(16 * 2 * 3), 3));
    trailGeo.setAttribute("alpha", new THREE.BufferAttribute(new Float32Array(16 * 2), 1));
    const idx: number[] = [];
    for (let i = 0; i < 15; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    trailGeo.setIndex(idx);
    this.trail = new THREE.Mesh(
      trailGeo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color("#ffe8c0") } },
        vertexShader: "attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: "uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor * vA, vA); }",
      }),
    );
    this.trail.frustumCulled = false;
    this.trail.castShadow = false;
  }

  private weaponModel(id: WeaponId): WeaponModel {
    let w = this.weapons.get(id);
    if (!w) {
      w = weaponModel(id, this.mats);
      mergeStatic(w.group);
      w.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = true;
      });
      w.group.visible = false;
      this.root.add(w.group);
      this.weapons.set(id, w);
    }
    return w;
  }

  /** Make (and so upload) these weapons ahead of time, e.g. while the arena loads. */
  prepare(ids: WeaponId[]) {
    for (const id of ids) this.weaponModel(id);
  }

  /** the weapon in hand (it changes halfway through a switch) */
  get weapon(): WeaponId {
    return this.current;
  }

  /** A blow landed on the shield, or on the body: a jolt that eases out. */
  react(kind: "blocked" | "hit") {
    if (kind === "blocked") this.shieldKick = 1;
    else this.hitKick = 1;
  }

  /**
   * Pose the warrior for this frame. `f` is the simulation's view of the fighter, `toOpp` the direction to the
   * opponent (world), `dt` seconds since last frame.
   */
  update(f: FighterView, dt: number, toOpp: THREE.Vector3) {
    const wid = f.weapon;
    this.current = wid;
    const st = STANCE[wid];
    const t = f.t; // ticks into the state, fractional
    const weapon = this.weaponModel(wid);

    // ---------------- target pose
    let target: Pose;
    let shield = SHIELD.guard;
    this.footfall = false;
    if (f.state === "attack") {
      const a = attackFor(wid, f.heavy, f.combo);
      const s = t < a.windup ? t / a.windup : t < a.windup + a.active ? 1 + (t - a.windup) / a.active : 2 + Math.min(1, (t - a.windup - a.active) / a.recover);
      const keys = f.heavy ? st.heavy : st.light[Math.min(f.combo, st.light.length - 1)];
      target = sampleAttack(keys, st.guard, s, this.pose);
      shield = SHIELD.attack;
    } else if (f.state === "charge") {
      // drawn back at the top of the heavy, trembling with the effort as it builds
      const a = attackFor(wid, true, 0);
      const k = clamp01(t / Math.max(1, a.windup - 4));
      target = sampleAttack(st.heavy, st.guard, 0.86 * smooth(k), this.pose);
      const shake = Math.min(1, t / CHARGE_MAX) * 0.012;
      target.hand.x += Math.sin(t * 2.3) * shake;
      target.hand.y += Math.cos(t * 3.1) * shake;
      target.drop += 0.05 * k;
      shield = SHIELD.attack;
    } else if (f.state === "block" || f.state === "blockstun") {
      target = keyPose(st.block);
      shield = SHIELD.block;
      if (f.state === "blockstun") {
        const k = Math.max(0, 1 - t / Math.max(1, f.stun));
        target.hand.add(P(0, 0.02, -0.1 * k));
        target.lean -= 0.12 * k;
      }
    } else if (f.state === "victory") {
      target = keyPose(st.victory);
      target.lean = -0.08;
    } else if (f.state === "switch") {
      // put the weapon away (over the shoulder for long ones, at the hip for short) and draw the next
      const half = SWITCH_TICKS / 2;
      const first = t < half;
      const k = first ? smooth(clamp01(t / half)) : 1 - smooth(clamp01((t - half) / half));
      const onBack = weapon.onBack;
      const sheath: Pose = onBack
        ? { hand: P(0.16, 1.66, -0.16), dir: P(0.12, 0.55, -0.82).normalize(), twist: 0.35, lean: 0.02, drop: 0.02, step: 0 }
        : { hand: P(0.3, 0.9, -0.14), dir: P(0.18, -0.9, -0.35).normalize(), twist: 0.3, lean: 0.06, drop: 0.04, step: 0 };
      target = lerpPose(keyPose(st.guard), sheath, k, this.pose);
    } else if (f.state === "stunned") {
      const k = Math.sin(clamp01(t / Math.max(1, f.stun)) * Math.PI);
      target = lerpPose(keyPose(st.guard), { hand: P(0.45, 1.6, -0.25), dir: P(0.3, 0.8, -0.5).normalize(), twist: 0.4, lean: -0.3, drop: 0.08, step: -0.15 }, Math.min(1, k * 1.6), this.pose);
    } else if (f.sprint) {
      target = keyPose(st.sprint);
      // the sword arm swings with the stride
      target.hand.add(P(0, Math.cos(this.phase * 2) * 0.02, Math.sin(this.phase) * 0.12));
      shield = SHIELD.sprint;
    } else {
      target = keyPose(st.guard);
      // breathing (heavier when out of breath)
      const breath = f.exhausted ? 0.03 : 0.012;
      target.hand.y += Math.sin(performance.now() * (f.exhausted ? 0.006 : 0.0021)) * breath;
      if (f.exhausted) target.lean += 0.12;
    }

    // ---------------- follow it (attacks are exact; everything else blends in)
    const follow = f.state === "attack" ? 1 : 1 - Math.exp(-dt * (f.state === "block" || f.state === "blockstun" ? 26 : f.state === "switch" ? 30 : 14));
    lerpPose(this.shown, target, follow, this.shown);
    const pose = this.shown;

    // shield placement, with a jolt when a blow lands on it
    const k = 1 - Math.exp(-dt * (shield === SHIELD.block ? 24 : 10));
    this.shieldPos.lerp(shield.pos, k);
    this.shieldNormal.lerp(shield.normal, k).normalize();
    this.shieldKick = Math.max(0, this.shieldKick - dt * 5);
    const kick = this.shieldKick * this.shieldKick;

    // ---------------- body: hips height, lean and twist; hit reactions; jumping; slides; knock-outs
    if (f.state !== this.lastState) {
      if (f.state === "stagger") {
        this.hitKick = 1;
        this.hitSide = Math.random() < 0.5 ? -1 : 1;
      }
      if (f.state === "ko") this.koFall = 0;
      this.lastState = f.state;
    }
    this.hitKick = Math.max(0, this.hitKick - dt * 2.6);
    let drop = pose.drop + 0.09;
    let lean = pose.lean + 0.04 - kick * 0.08;
    let twist = pose.twist;
    if (f.state === "stagger") {
      const kk = Math.sin(clamp01(t / Math.max(1, f.stun)) * Math.PI);
      lean -= 0.35 * kk;
      twist += 0.35 * this.hitSide * kk;
      drop += 0.06 * kk;
    }
    let slide = false;
    if (f.state === "dodge") {
      slide = true;
      const kk = Math.sin(clamp01(t / 12) * Math.PI);
      drop += 0.42 * kk;
      lean -= 0.25 * kk;
    }
    if (f.state === "jump") {
      const p = clamp01(t / 20);
      drop += p < 0.15 ? 0.15 * (p / 0.15) : p > 0.85 ? 0.15 * ((p - 0.85) / 0.15) : -0.05;
    }

    this.root.position.set(f.x, 0, f.z);
    this.root.rotation.y = f.yaw;
    this.body.position.set(0, f.y, 0);
    this.body.rotation.set(0, 0, 0);

    if (f.state === "ko") {
      // buckle at the knees, then fall back
      this.koFall = Math.min(1, this.koFall + dt * 1.1);
      const kn = smooth(clamp01(this.koFall / 0.4));
      const fall = smooth(clamp01((this.koFall - 0.3) / 0.6));
      drop += 0.35 * kn;
      lean += 0.25 * kn;
      this.body.rotation.x = -1.45 * fall;
      this.body.position.y = 0.12 * fall;
      this.body.position.z = -0.25 * fall;
    }

    this.hips.position.set(0, HIP_H - drop, -0.02 + pose.step * 0.35);
    this.hips.rotation.set(0, -twist * 0.35, 0);
    this.spine.rotation.set(lean * 0.5, -twist * 0.35, 0);
    this.chest.rotation.set(lean * 0.5 + this.hitKick * -0.15, -twist * 0.45, this.hitKick * 0.1 * this.hitSide);
    // head stays on the opponent
    this.root.updateMatrixWorld(true);
    const localOpp = this.root.worldToLocal(_a.copy(toOpp).add(this.root.position).setY(1.6));
    const look = Math.atan2(localOpp.x, localOpp.z);
    this.neck.rotation.set(-lean * 0.6, Math.max(-0.7, Math.min(0.7, look + twist * 0.8)), 0);

    // ---------------- legs: feet planted in a fighting stance, stepping as the fighter moves
    // Stride grows with speed (a walk, a jog, a run, a sprint), and the foot on the ground moves back at exactly
    // the body's speed, so the feet never skate.
    const moving = f.speed > 0.25 && f.state !== "dodge" && f.state !== "jump" && f.state !== "ko";
    const stride = f.lock && !f.sprint ? 0.85 + 0.14 * f.speed : 1.0 + 0.26 * f.speed;
    if (moving) this.phase += (f.speed * dt * Math.PI * 2) / stride;
    const amp = moving ? stride / (Math.PI * 2) : 0;
    const steps = Math.floor(this.phase / Math.PI);
    if (moving && steps !== this.lastStep) this.footfall = true;
    this.lastStep = steps;
    const mvF = f.lock && !f.sprint ? f.fwd : 1;
    const mvS = f.lock && !f.sprint ? f.side : 0;
    const lift = moving ? Math.min(0.2, 0.05 + f.speed * 0.022) : 0;
    const feet = (left: boolean): THREE.Vector3 => {
      const ph = this.phase + (left ? 0 : Math.PI);
      // stance: left foot forward, right foot back and out (for a right-handed fighter); a narrower track when running
      const run = f.sprint || (!f.lock && f.speed > 3);
      const base = left ? P(run ? -0.11 : -0.16, 0, run ? 0.02 : 0.17 + pose.step * 0.6) : P(run ? 0.11 : 0.18, 0, run ? -0.02 : -0.2);
      const swing = Math.sin(ph) * amp;
      base.add(P(mvS * swing, 0, mvF * swing));
      base.y = Math.max(0, Math.cos(ph)) * lift;
      if (slide) {
        if (left) base.copy(P(-0.12, 0.06, 0.55));
        else base.copy(P(0.2, 0, -0.15));
      }
      if (f.state === "jump") {
        const p = clamp01(t / 20);
        const tuck = Math.sin(p * Math.PI);
        base.y += tuck * 0.35;
        base.z += tuck * (left ? 0.12 : -0.05);
      }
      return base;
    };
    for (const left of [true, false]) {
      const leg = left ? this.legL : this.legR;
      const fp = feet(left);
      const world = this.body.localToWorld(_b.copy(fp).setY(fp.y + 0.075));
      const pole = this.body.localToWorld(_c.copy(fp).add(P(left ? -0.1 : 0.12, 0.5, 0.9)));
      solveIK(leg, THIGH, SHIN, world, pole, _d);
      // keep the foot level with the ground (and pointing the way the body faces)
      this.body.getWorldQuaternion(_q);
      _q.multiply(_q2.setFromAxisAngle(_y.set(0, 1, 0), left ? -0.25 : 0.35));
      setWorldQuat(leg.foot, _q);
    }
    // tabard panels follow the thighs a little
    this.tabardFront.rotation.x = Math.min(0, Math.min(this.legL.a.rotation.x, this.legR.a.rotation.x)) * 0.6 - 0.05;

    // ---------------- weapon: grip where the pose says; edge leads the motion
    this.root.updateMatrixWorld(true);
    const gripWorld = this.body.localToWorld(_a.copy(pose.hand));
    const dirWorld = _b.copy(pose.dir).transformDirection(this.body.matrixWorld);
    // right arm reaches for the grip
    const poleR = this.body.localToWorld(_c.copy(P(0.75, -0.1, -0.5)));
    const reached = solveIK(this.armR, UPPER, FORE, gripWorld, poleR, this.reachR);
    // place the weapon at the hand actually reached (never floating)
    const vel = _d.subVectors(reached, this.lastGrip);
    this.lastGrip.copy(reached);
    vel.addScaledVector(dirWorld, -vel.dot(dirWorld));
    const speed = vel.length() / Math.max(1e-3, dt);
    const fallbackEdge = _c.set(-dirWorld.z, 0, dirWorld.x).lengthSq() > 1e-4 ? this.toOppEdge(dirWorld, toOpp) : _c.set(0, 0, 1);
    const edgeTarget = speed > 1.2 ? vel.normalize() : fallbackEdge;
    this.edge.lerp(edgeTarget, 1 - Math.exp(-dt * (speed > 1.2 ? 30 : 8)));
    this.edge.addScaledVector(dirWorld, -this.edge.dot(dirWorld)).normalize();
    _x.crossVectors(dirWorld, this.edge).normalize();
    _m.makeBasis(_x, dirWorld, _z.crossVectors(_x, dirWorld));
    const wq = this.wq.setFromRotationMatrix(_m);
    const invRoot = this.root.getWorldQuaternion(this.invRoot).invert();
    const localQ = this.localQ.copy(invRoot).multiply(wq);
    for (const [id, w] of this.weapons) w.group.visible = id === wid;
    weapon.group.position.copy(this.root.worldToLocal(_e.copy(reached)));
    weapon.group.quaternion.copy(localQ);
    this.handR.position.copy(weapon.group.position);
    this.handR.quaternion.copy(localQ);
    this.grip.copy(reached);
    this.tip.copy(reached).addScaledVector(dirWorld, weapon.tip);

    // left arm: always the shield
    const sp = this.body.localToWorld(_a.copy(this.shieldPos).add(P(0, 0.04 * kick, -0.13 * kick)));
    const poleL = this.body.localToWorld(_c.copy(P(-0.8, 0.2, -0.3)));
    const l = solveIK(this.armL, UPPER, FORE, sp, poleL, this.reachL);
    const lp = this.root.worldToLocal(_e.copy(l));
    this.handL.position.copy(lp);
    // shield faces along its normal, upright (tipped back a little by a blow)
    const nW = _b.copy(this.shieldNormal).add(P(0, 0.35 * kick, 0)).normalize().transformDirection(this.body.matrixWorld);
    _z.copy(nW);
    _x.crossVectors(_y.set(0, 1, 0), _z).normalize();
    _y.crossVectors(_z, _x);
    _m.makeBasis(_x, _y, _z);
    const sq = this.sq.setFromRotationMatrix(_m);
    const sl = this.sl.copy(invRoot).multiply(sq);
    this.shield.quaternion.copy(sl);
    this.shield.position.copy(lp).add(_a.copy(nW).multiplyScalar(0.07).applyQuaternion(invRoot));
    this.handL.quaternion.copy(sl).multiply(_q2.setFromAxisAngle(_x.set(1, 0, 0), Math.PI / 2));
    this.shieldAt.copy(l).addScaledVector(nW, 0.1);

    this.updateTrail(f, weapon);
  }

  private reachR = new THREE.Vector3();
  private reachL = new THREE.Vector3();
  private wq = new THREE.Quaternion();
  private invRoot = new THREE.Quaternion();
  private localQ = new THREE.Quaternion();
  private sq = new THREE.Quaternion();
  private sl = new THREE.Quaternion();

  private toOppEdge(dir: THREE.Vector3, toOpp: THREE.Vector3): THREE.Vector3 {
    // at rest the edge faces the opponent
    return _c.copy(toOpp).setY(0).normalize().addScaledVector(dir, -toOpp.dot(dir)).normalize();
  }

  private updateTrail(f: FighterView, w: WeaponModel) {
    const geo = this.trail.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const alpha = geo.attributes.alpha as THREE.BufferAttribute;
    let striking = false;
    if (f.state === "attack") {
      const a = attackFor(this.current, f.heavy, f.combo);
      striking = f.t >= a.windup - 2 && f.t <= a.windup + a.active + 2;
    }
    if (striking) {
      const near = this.grip.clone().lerp(this.tip, w.tip > 1 ? 0.75 : 0.45);
      this.trailPts.unshift(near, this.tip.clone());
      if (this.trailPts.length > 32) this.trailPts.length = 32;
    } else if (this.trailPts.length) {
      this.trailPts.splice(-2, 2);
    }
    const n = this.trailPts.length / 2;
    for (let i = 0; i < 16; i++) {
      const a = this.trailPts[Math.min(i, n - 1) * 2];
      const b = this.trailPts[Math.min(i, n - 1) * 2 + 1];
      if (!a) {
        pos.setXYZ(i * 2, 0, -100, 0);
        pos.setXYZ(i * 2 + 1, 0, -100, 0);
        continue;
      }
      pos.setXYZ(i * 2, a.x, a.y, a.z);
      pos.setXYZ(i * 2 + 1, b.x, b.y, b.z);
      const k = i < n ? (1 - i / Math.max(1, n)) * 0.35 : 0;
      alpha.setX(i * 2, k * 0.3);
      alpha.setX(i * 2 + 1, k);
    }
    pos.needsUpdate = true;
    alpha.needsUpdate = true;
  }

  dispose() {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.trail.geometry.dispose();
    (this.trail.material as THREE.Material).dispose();
  }
}
