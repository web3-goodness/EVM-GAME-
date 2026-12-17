// Modern Warfare: procedural 3D models, built in metres, facing +z. Each model is merged into one geometry with
// vertex colours, so a whole army of one kind draws as a single instanced mesh. (Placeholder art: the final
// soldiers and vehicles will be proper modelled assets; these are true 3D, to scale, and animate.)

import * as THREE from "three";

export type SideLook = {
  uniform: string;
  uniformDark: string;
  vest: string;
  helmet: string;
  skin: string[];
  mark: string;
  hull: string;
  hullDark: string;
  hullLight: string;
};

export const LOOKS: [SideLook, SideLook] = [
  // yours: woodland
  { uniform: "#56633f", uniformDark: "#3e4a2e", vest: "#3b4530", helmet: "#4d5a3a", skin: ["#c99a78", "#8d5d3e", "#e2b796"], mark: "#3d7be0", hull: "#4f5a3b", hullDark: "#384029", hullLight: "#66714c" },
  // theirs: desert
  { uniform: "#b49d74", uniformDark: "#8f7b57", vest: "#7f6b4c", helmet: "#a38d65", skin: ["#b6835f", "#e0b08f", "#7a5136"], mark: "#e0453a", hull: "#b29b70", hullDark: "#8e7a55", hullLight: "#c9b58c" },
];

const BLACK = "#1d1d1b";
const GUNMETAL = "#2b2c2a";
const TRACK = "#262422";
const WHEEL = "#3a3934";
const BOOT = "#2a241d";

/** Collects coloured parts and merges them into one geometry (position, normal, colour). */
export class Builder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private c = new THREE.Color();

  add(g: THREE.BufferGeometry, color: string, at: [number, number, number] = [0, 0, 0], rot: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1], parent?: THREE.Matrix4) {
    const geo = g.index ? g.toNonIndexed() : g.clone();
    this.e.set(rot[0], rot[1], rot[2]);
    this.q.setFromEuler(this.e);
    this.m.compose(new THREE.Vector3(...at), this.q, new THREE.Vector3(...scale));
    if (parent) this.m.premultiply(parent);
    geo.applyMatrix4(this.m);
    geo.computeVertexNormals();
    const P = geo.attributes.position as THREE.BufferAttribute;
    const N = geo.attributes.normal as THREE.BufferAttribute;
    // three's colour management already turns "#rrggbb" into linear colour: converting again made everything near-black
    this.c.set(color);
    for (let i = 0; i < P.count; i++) {
      this.pos.push(P.getX(i), P.getY(i), P.getZ(i));
      this.nor.push(N.getX(i), N.getY(i), N.getZ(i));
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
    geo.dispose();
    return this;
  }
  box(w: number, h: number, d: number, color: string, at: [number, number, number], rot?: [number, number, number], parent?: THREE.Matrix4) {
    return this.add(new THREE.BoxGeometry(w, h, d), color, at, rot, undefined, parent);
  }
  cyl(r0: number, r1: number, h: number, color: string, at: [number, number, number], rot?: [number, number, number], seg = 10, parent?: THREE.Matrix4) {
    return this.add(new THREE.CylinderGeometry(r1, r0, h, seg), color, at, rot, undefined, parent);
  }
  ball(r: number, color: string, at: [number, number, number], scale: [number, number, number] = [1, 1, 1], seg = 10, parent?: THREE.Matrix4) {
    return this.add(new THREE.SphereGeometry(r, seg, Math.max(6, seg - 3)), color, at, undefined, scale, parent);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** a limb hanging from a joint: a box of length `len` rotated about the joint */
function limb(b: Builder, w: number, len: number, d: number, color: string, joint: [number, number, number], rx: number, rz = 0) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...joint), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(1, 1, 1));
  b.box(w, len, d, color, [0, -len / 2, 0], undefined, m);
  return m;
}

export type Pose = "aim" | "walkA" | "walkB";
export type Trooper = "rifle" | "at";

/**
 * A soldier, about 1.8 m tall. Rifle squads: helmet, plate carrier, assault rifle. Anti-armour teams: soft cap,
 * rocket launcher on the shoulder and a bigger pack of rockets.
 */
export function soldierGeometry(look: SideLook, kind: Trooper, pose: Pose, skin: string): THREE.BufferGeometry {
  const b = new Builder();
  const walk = pose === "walkA" ? 1 : pose === "walkB" ? -1 : 0;
  // legs (from the hip) and boots
  for (const s of [-1, 1]) {
    const swing = walk * s * 0.42;
    const hip = limb(b, 0.16, 0.44, 0.18, look.uniform, [s * 0.1, 0.92, 0], swing);
    // the shin, hanging from the knee
    const knee = new THREE.Matrix4().makeTranslation(0, -0.44, 0).premultiply(hip);
    const kb = new THREE.Matrix4().makeRotationX(walk ? Math.max(0, -swing) * 0.9 : 0).premultiply(knee);
    b.box(0.14, 0.42, 0.16, look.uniformDark, [0, -0.21, 0], undefined, kb);
    b.box(0.13, 0.1, 0.27, BOOT, [0, -0.44, 0.04], undefined, kb);
    b.box(0.16, 0.13, 0.17, look.uniformDark, [0, -0.02, 0.02], undefined, knee); // knee pad
  }
  // hips, torso, plate carrier with pouches
  b.box(0.36, 0.16, 0.22, look.uniformDark, [0, 0.95, 0]);
  b.box(0.42, 0.52, 0.24, look.uniform, [0, 1.25, 0]);
  b.box(0.45, 0.36, 0.3, look.vest, [0, 1.3, 0.01]);
  for (const x of [-0.13, 0, 0.13]) b.box(0.1, 0.12, 0.06, look.uniformDark, [x, 1.17, 0.18]);
  b.box(0.08, 0.08, 0.04, "#1f1f1f", [0.14, 1.42, 0.17]); // radio
  // pack
  if (kind === "at") {
    b.box(0.36, 0.5, 0.22, look.uniformDark, [0, 1.25, -0.24]);
    for (const x of [-0.1, 0.1]) b.cyl(0.055, 0.055, 0.62, "#4a4a3e", [x, 1.42, -0.27], undefined, 6);
  } else b.box(0.32, 0.36, 0.16, look.uniformDark, [0, 1.28, -0.2]);
  // head, face shadow, helmet / cap
  b.ball(0.105, skin, [0, 1.64, 0.01], [0.92, 1.05, 1], 7);
  if (kind === "rifle") {
    b.ball(0.135, look.helmet, [0, 1.69, 0], [1, 0.72, 1.06], 9);
    b.box(0.2, 0.05, 0.05, "#20201c", [0, 1.71, 0.12]); // goggles strap
    b.box(0.05, 0.05, 0.02, "#7a8a6a", [0, 1.73, 0.135]);
  } else {
    b.cyl(0.13, 0.12, 0.08, look.uniformDark, [0, 1.73, 0]);
    b.cyl(0.2, 0.2, 0.015, look.uniformDark, [0, 1.7, 0.01]); // boonie brim
  }
  b.box(0.07, 0.07, 0.02, look.mark, [-0.24, 1.38, 0]); // side patch on the left arm
  // arms and weapon
  if (kind === "rifle") {
    const aim = pose === "aim";
    // right arm to the grip, left arm to the handguard
    limb(b, 0.11, 0.5, 0.12, look.uniform, [0.24, 1.45, 0], aim ? -1.25 : -0.7 + walk * 0.1, -0.25);
    limb(b, 0.11, 0.55, 0.12, look.uniform, [-0.24, 1.45, 0], aim ? -1.45 : -0.95, 0.45);
    const gun = new THREE.Matrix4().compose(
      new THREE.Vector3(0.06, aim ? 1.43 : 1.2, aim ? 0.32 : 0.28),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(aim ? 0 : -0.55, 0, aim ? 0 : 0.7)),
      new THREE.Vector3(1, 1, 1),
    );
    b.box(0.05, 0.08, 0.72, GUNMETAL, [0, 0, 0], undefined, gun);
    b.box(0.04, 0.16, 0.06, BLACK, [0, -0.1, 0.06], [0.2, 0, 0], gun); // magazine
    b.box(0.05, 0.06, 0.18, BLACK, [0, -0.02, -0.38], undefined, gun); // stock
    b.box(0.04, 0.05, 0.14, "#111", [0, 0.07, 0.02], undefined, gun); // optic
  } else {
    // the launcher sits on the right shoulder
    limb(b, 0.11, 0.5, 0.12, look.uniform, [0.24, 1.45, 0], -1.3, -0.2);
    limb(b, 0.11, 0.5, 0.12, look.uniform, [-0.24, 1.45, 0], -1.35, 0.55);
    b.cyl(0.065, 0.065, 1.15, "#4c5440", [0.17, 1.56, 0.12], [Math.PI / 2, 0, 0], 7);
    b.cyl(0.09, 0.065, 0.2, "#3a4032", [0.17, 1.56, 0.72], [Math.PI / 2, 0, 0], 7); // warhead
    b.box(0.06, 0.1, 0.12, BLACK, [0.17, 1.47, 0.25]); // grip and sight
    b.box(0.05, 0.06, 0.1, "#111", [0.08, 1.63, 0.2]);
  }
  return b.geometry();
}

export type VehicleKind = "light" | "mbt" | "arty";

export interface VehicleGeometry {
  hull: THREE.BufferGeometry;
  turret: THREE.BufferGeometry;
  barrel: THREE.BufferGeometry;
  /** turret ring position on the hull */
  turretAt: [number, number, number];
  /** barrel trunnion on the turret */
  barrelAt: [number, number, number];
}

function tracks(b: Builder, look: SideLook, halfW: number, length: number, wheels: number, r: number, h: number, skirts: boolean) {
  for (const s of [-1, 1]) {
    const x = s * halfW;
    b.box(0.62, 0.16, length, TRACK, [x, h * 2 - 0.08, 0]); // top run
    b.box(0.62, 0.16, length - 0.6, TRACK, [x, 0.08, 0]); // ground run
    b.cyl(h * 0.92, h * 0.92, 0.6, TRACK, [x, h, length / 2 - h * 0.6], [0, 0, Math.PI / 2], 14); // sprocket ends
    b.cyl(h * 0.92, h * 0.92, 0.6, TRACK, [x, h, -length / 2 + h * 0.6], [0, 0, Math.PI / 2], 14);
    for (let i = 0; i < wheels; i++) {
      const z = -length / 2 + h + ((length - 2 * h) * i) / (wheels - 1);
      b.cyl(r, r, 0.5, WHEEL, [x, r + 0.04, z], [0, 0, Math.PI / 2], 14);
      b.cyl(r * 0.45, r * 0.45, 0.54, "#55534b", [x, r + 0.04, z], [0, 0, Math.PI / 2], 8);
    }
    if (skirts) {
      b.box(0.07, 0.55, length * 0.86, look.hull, [x + s * 0.34, h * 1.55, 0.1]);
      for (let i = 0; i < 6; i++) b.box(0.075, 0.5, 0.04, look.hullDark, [x + s * 0.345, h * 1.55, -length * 0.38 + i * length * 0.15]);
    }
  }
}

/** A light tank (autocannon), a main battle tank and a self-propelled howitzer. Hull, turret and gun are separate. */
export function vehicleGeometry(look: SideLook, kind: VehicleKind): VehicleGeometry {
  const hull = new Builder();
  const tur = new Builder();
  const gun = new Builder();
  if (kind === "mbt") {
    tracks(hull, look, 1.55, 7.2, 7, 0.36, 0.42, true);
    hull.box(3.0, 0.9, 6.6, look.hull, [0, 1.12, -0.1]);
    hull.box(3.0, 0.5, 1.4, look.hullLight, [0, 1.08, 3.55], [-0.55, 0, 0]); // glacis
    hull.box(3.5, 0.12, 6.8, look.hullDark, [0, 1.6, -0.1]); // fenders
    hull.box(2.4, 0.18, 2.0, look.hullDark, [0, 1.72, -2.4]); // engine deck
    for (let i = 0; i < 5; i++) hull.box(2.2, 0.05, 0.12, "#222", [0, 1.82, -3.1 + i * 0.35]);
    hull.box(0.7, 0.3, 0.3, "#3a3a32", [1.1, 1.75, -3.25]);
    hull.box(0.42, 0.18, 0.12, "#e8e0b0", [-1.2, 1.35, 3.45]); // lights
    hull.box(0.42, 0.18, 0.12, "#e8e0b0", [1.2, 1.35, 3.45]);
    // turret: a wedge-fronted slab with a bustle
    tur.box(2.7, 0.78, 2.6, look.hull, [0, 0.39, 0.15]);
    tur.box(2.3, 0.7, 1.4, look.hullDark, [0, 0.36, -1.7]);
    tur.box(1.25, 0.72, 1.3, look.hullLight, [-0.75, 0.38, 1.6], [0, 0.55, 0]);
    tur.box(1.25, 0.72, 1.3, look.hullLight, [0.75, 0.38, 1.6], [0, -0.55, 0]);
    tur.cyl(0.36, 0.36, 0.3, look.hullDark, [-0.62, 0.92, -0.35], undefined, 12); // commander's cupola
    tur.box(0.12, 0.12, 0.7, GUNMETAL, [-0.62, 1.12, 0.05]); // roof MG
    tur.box(0.3, 0.24, 0.4, "#20201c", [0.55, 0.9, 0.35]); // gunner's sight
    tur.cyl(0.012, 0.012, 2.6, "#1a1a1a", [-0.95, 2.05, -1.9], undefined, 4); // antenna
    tur.box(0.5, 0.3, 0.02, look.mark, [-0.95, 3.2, -1.65]); // pennant
    for (const s of [-1, 1]) {
      tur.box(0.02, 0.32, 0.5, look.mark, [s * 1.36, 0.45, -0.3]); // side markings
      for (let i = 0; i < 3; i++) tur.cyl(0.06, 0.06, 0.28, "#2e2e28", [s * 1.15, 0.7, 0.9 - i * 0.16], [0.4, 0, s * 0.5], 6);
    }
    gun.box(0.55, 0.5, 0.5, look.hullDark, [0, 0, 0.2]); // mantlet
    gun.cyl(0.1, 0.09, 5.2, GUNMETAL, [0, 0, 2.9], [Math.PI / 2, 0, 0], 12);
    gun.cyl(0.15, 0.15, 0.55, look.hullDark, [0, 0, 2.6], [Math.PI / 2, 0, 0], 12); // fume extractor
    return { hull: hull.geometry(), turret: tur.geometry(), barrel: gun.geometry(), turretAt: [0, 1.66, 0.45], barrelAt: [0, 0.42, 1.9] };
  }
  if (kind === "light") {
    tracks(hull, look, 1.25, 5.6, 5, 0.32, 0.36, false);
    hull.box(2.4, 0.85, 5.1, look.hull, [0, 1.0, -0.05]);
    hull.box(2.4, 0.45, 1.1, look.hullLight, [0, 1.0, 2.75], [-0.65, 0, 0]);
    hull.box(2.9, 0.1, 5.3, look.hullDark, [0, 1.45, -0.05]);
    hull.box(1.8, 0.14, 1.5, look.hullDark, [0, 1.52, -1.8]);
    for (const s of [-1, 1]) hull.box(0.36, 0.16, 0.1, "#e8e0b0", [s * 0.85, 1.22, 2.62]);
    tur.box(1.8, 0.6, 1.9, look.hull, [0, 0.3, 0]);
    tur.box(1.2, 0.5, 0.9, look.hullDark, [0, 0.27, -1.25]);
    tur.box(0.9, 0.55, 0.9, look.hullLight, [0, 0.3, 1.05], [0.25, 0, 0]);
    tur.cyl(0.26, 0.26, 0.22, look.hullDark, [0.45, 0.7, -0.3], undefined, 10);
    tur.cyl(0.01, 0.01, 2.2, "#1a1a1a", [-0.7, 1.6, -1.2], undefined, 4);
    tur.box(0.4, 0.26, 0.02, look.mark, [-0.7, 2.6, -1.0]);
    for (const s of [-1, 1]) tur.box(0.02, 0.26, 0.4, look.mark, [s * 0.91, 0.35, -0.2]);
    gun.box(0.3, 0.3, 0.3, look.hullDark, [0, 0, 0.1]);
    gun.cyl(0.055, 0.05, 2.6, GUNMETAL, [0, 0, 1.45], [Math.PI / 2, 0, 0], 10);
    gun.cyl(0.08, 0.08, 0.3, BLACK, [0, 0, 2.65], [Math.PI / 2, 0, 0], 10); // muzzle brake
    return { hull: hull.geometry(), turret: tur.geometry(), barrel: gun.geometry(), turretAt: [0, 1.5, 0.35], barrelAt: [0, 0.34, 1.35] };
  }
  // self-propelled howitzer: a big turret at the back, a long gun that elevates to fire
  tracks(hull, look, 1.45, 6.6, 6, 0.34, 0.4, true);
  hull.box(2.8, 0.85, 6.2, look.hull, [0, 1.05, 0]);
  hull.box(2.8, 0.45, 1.2, look.hullLight, [0, 1.0, 3.3], [-0.6, 0, 0]);
  hull.box(3.3, 0.1, 6.4, look.hullDark, [0, 1.52, 0]);
  hull.box(0.9, 0.5, 1.0, look.hullDark, [-0.8, 1.8, 2.2]); // driver's cab
  for (const s of [-1, 1]) hull.box(0.38, 0.16, 0.1, "#e8e0b0", [s * 1.0, 1.25, 3.2]);
  hull.box(0.6, 0.6, 0.12, "#2a2a26", [-1.0, 1.0, -3.15]); // spade
  hull.box(0.6, 0.6, 0.12, "#2a2a26", [1.0, 1.0, -3.15]);
  tur.box(2.7, 1.35, 3.4, look.hull, [0, 0.68, -0.2]);
  tur.box(2.5, 0.2, 3.2, look.hullDark, [0, 1.45, -0.2]);
  tur.box(1.2, 0.9, 0.6, look.hullLight, [0, 0.6, 1.6]);
  tur.cyl(0.3, 0.3, 0.25, look.hullDark, [0.8, 1.65, -0.6], undefined, 10);
  tur.box(0.12, 0.12, 0.6, GUNMETAL, [0.8, 1.85, -0.3]);
  for (const s of [-1, 1]) tur.box(0.02, 0.4, 0.7, look.mark, [s * 1.36, 0.85, -0.6]);
  tur.cyl(0.012, 0.012, 2.4, "#1a1a1a", [-1.0, 2.6, -1.6], undefined, 4);
  tur.box(0.45, 0.28, 0.02, look.mark, [-1.0, 3.7, -1.38]);
  gun.box(0.6, 0.6, 0.7, look.hullDark, [0, 0, 0.2]);
  gun.cyl(0.11, 0.1, 6.2, GUNMETAL, [0, 0, 3.4], [Math.PI / 2, 0, 0], 12);
  gun.cyl(0.18, 0.18, 0.45, BLACK, [0, 0, 6.4], [Math.PI / 2, 0, 0], 12); // muzzle brake
  gun.cyl(0.16, 0.16, 0.5, look.hullDark, [0, 0, 2.2], [Math.PI / 2, 0, 0], 12);
  return { hull: hull.geometry(), turret: tur.geometry(), barrel: gun.geometry(), turretAt: [0, 1.55, -0.9], barrelAt: [0, 0.8, 1.5] };
}

// ------------------------------------------------------------------ the bases

const CONCRETE = "#9a968c";
const CONCRETE_DARK = "#77736a";
const SAND = "#b8a47c";
const SANDBAG = "#a8956c";
const METAL = "#6d7069";
const GLASS = "#1c2328";

function sandbagWall(b: Builder, x0: number, z0: number, x1: number, z1: number, rows = 3) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const yaw = Math.atan2(dx, dz);
  const n = Math.max(1, Math.round(len / 0.62));
  for (let r = 0; r < rows; r++)
    for (let i = 0; i < n; i++) {
      const t = (i + (r % 2) * 0.5) / n;
      if (t > 1) continue;
      b.add(new THREE.CapsuleGeometry(0.15, 0.32, 2, 6), r % 2 ? SANDBAG : "#9e8b63", [x0 + dx * t, 0.16 + r * 0.26, z0 + dz * t], [0, yaw, Math.PI / 2], [1, 1, 0.75]);
    }
}

function hesco(b: Builder, x0: number, z0: number, x1: number, z1: number) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const yaw = Math.atan2(dx, dz);
  const n = Math.max(1, Math.round(len / 1.1));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    b.box(1.05, 1.35, 1.05, i % 2 ? SAND : "#ad9a72", [x0 + dx * t, 0.67, z0 + dz * t], [0, yaw, 0]);
    b.box(1.07, 0.05, 1.07, "#6c6b62", [x0 + dx * t, 1.36, z0 + dz * t], [0, yaw, 0]);
  }
}

/** The headquarters: a two-storey command post with a radio mast, a satellite dish and sandbagged entrances. */
export function hqGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  b.box(15, 6.2, 11, CONCRETE, [0, 3.1, 0]);
  b.box(15.6, 0.4, 11.6, CONCRETE_DARK, [0, 6.4, 0]);
  b.box(15.6, 0.5, 0.3, CONCRETE_DARK, [0, 6.8, 5.65]);
  b.box(15.6, 0.5, 0.3, CONCRETE_DARK, [0, 6.8, -5.65]);
  b.box(0.3, 0.5, 11.6, CONCRETE_DARK, [7.65, 6.8, 0]);
  b.box(0.3, 0.5, 11.6, CONCRETE_DARK, [-7.65, 6.8, 0]);
  for (const z of [-5.52, 5.52])
    for (let i = 0; i < 6; i++) {
      b.box(1.3, 0.9, 0.08, GLASS, [-6 + i * 2.4, 4.4, z]);
      b.box(1.3, 0.9, 0.08, GLASS, [-6 + i * 2.4, 1.9, z]);
    }
  for (const x of [-7.52, 7.52]) for (let i = 0; i < 4; i++) b.box(0.08, 0.9, 1.3, GLASS, [x, 4.4, -3.6 + i * 2.4]);
  b.box(2.4, 2.6, 0.3, "#3b3a35", [0, 1.3, 5.6]); // doors
  b.box(2.4, 2.6, 0.3, "#3b3a35", [7.6, 1.3, 0], [0, Math.PI / 2, 0]);
  // roof kit: mast, dish, generator, aircon
  b.cyl(0.12, 0.08, 14, METAL, [5.5, 13.6, -3.5], undefined, 6);
  for (let i = 0; i < 5; i++) b.box(1.6 - i * 0.25, 0.05, 0.05, METAL, [5.5, 8.5 + i * 2.4, -3.5]);
  b.add(new THREE.SphereGeometry(1.4, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2.6), "#d8d8d2", [-4.5, 7.6, -2.5], [-0.9, 0.6, 0]);
  b.box(2.2, 1.2, 1.4, "#55594f", [-1, 7.2, 3]);
  b.box(1.0, 0.8, 1.0, "#c8c6be", [2.5, 7.0, 2.8]);
  // sandbagged entrances and a perimeter of barriers
  sandbagWall(b, -2.5, 7.6, 2.5, 7.6, 3);
  sandbagWall(b, 9.8, -2.4, 9.8, 2.4, 3);
  for (let i = 0; i < 4; i++) b.box(1.2, 1.0, 1.2, "#6d6a58", [-6 + i * 1.4, 0.5, -7.3]); // crates
  return b.geometry();
}

/** The barracks: two arched huts with sandbags. */
export function barracksGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  for (const x of [-3.4, 3.4]) {
    b.add(new THREE.CylinderGeometry(2.9, 2.9, 12, 18, 1, false, -Math.PI / 2, Math.PI), "#6f7462", [x, 0.1, 0], [-Math.PI / 2, 0, 0]); // arch up
    b.box(5.8, 2.8, 0.2, "#5c6150", [x, 1.4, 6]);
    b.box(5.8, 2.8, 0.2, "#5c6150", [x, 1.4, -6]);
    b.box(1.3, 2.0, 0.25, "#3a3a32", [x, 1.0, 6.05]);
    for (const z of [-3.5, 0, 3.5]) b.box(0.08, 0.6, 0.9, GLASS, [x + 2.7, 1.6, z]);
  }
  sandbagWall(b, -6, 7.5, 6, 7.5, 2);
  b.cyl(0.05, 0.05, 6, METAL, [0, 3, 7.5], undefined, 6);
  return b.geometry();
}

/** The vehicle depot: a big hangar with an open door, fuel tanks and drums. */
export function depotGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  b.add(new THREE.CylinderGeometry(7, 7, 14, 24, 1, true, -Math.PI / 2, Math.PI), "#767a72", [0, 0, -1], [-Math.PI / 2, 0, 0], [1, 1, 0.95]); // arch up
  b.box(14, 6.6, 0.3, "#62665e", [0, 3.3, -8]);
  b.box(4.5, 6.6, 0.3, "#62665e", [-4.8, 3.3, 6]);
  b.box(4.5, 6.6, 0.3, "#62665e", [4.8, 3.3, 6]);
  b.box(5.1, 5.2, 0.1, "#20221f", [0, 2.6, 5.9]); // the dark inside
  b.box(14.4, 0.1, 15, "#4f4c44", [0, 0.05, -1]); // apron
  for (const z of [-4, 0]) b.cyl(1.0, 1.0, 4.2, "#b9b7aa", [9.2, 1.1, z], [Math.PI / 2, 0, 0], 14);
  for (let i = 0; i < 6; i++) b.cyl(0.3, 0.3, 0.9, i % 2 ? "#3c5a7a" : "#7a3c32", [-9 + (i % 3) * 0.7, 0.45, 3 + Math.floor(i / 3) * 0.7]);
  return b.geometry();
}

/** A concrete pillbox with a firing slit, an MG and sandbags in front. */
export function bunkerGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  b.cyl(3.1, 2.8, 1.7, CONCRETE, [0, 0.85, 0], undefined, 8);
  b.cyl(3.5, 3.4, 0.45, CONCRETE_DARK, [0, 1.92, 0], undefined, 8);
  b.box(3.2, 0.32, 0.4, "#141414", [0, 1.35, 2.95]); // slit
  b.box(0.1, 0.1, 0.9, GUNMETAL, [0.3, 1.35, 3.2]);
  sandbagWall(b, -3.5, 3.9, 3.5, 3.9, 2);
  b.box(1.4, 0.06, 1.4, "#55534a", [0, 2.18, -0.6]); // hatch
  return b.geometry();
}

/** Everything else in a base: barriers, watchtowers, tents, a helipad, crates and a fuel truck. Side 0's layout. */
export function baseDressing(): THREE.BufferGeometry {
  const b = new Builder();
  // barrier walls round the back of the base, leaving the front (toward the enemy) open for vehicles
  const ring: [number, number][] = [
    [-116, -46], [-128, -30], [-128, 30], [-116, 46], [-96, 52], [-76, 46],
  ];
  for (let i = 0; i < ring.length - 1; i++) hesco(b, ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
  hesco(b, -116, -46, -96, -52);
  hesco(b, -96, -52, -76, -46);
  // watchtowers
  for (const [x, z] of [[-124, -38], [-124, 38], [-80, -48], [-80, 48]] as [number, number][]) {
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.box(0.18, 6, 0.18, "#5a4a36", [x + dx * 1.1, 3, z + dz * 1.1]);
    b.box(3, 0.2, 3, "#5a4a36", [x, 6, z]);
    b.box(3, 1.0, 0.1, "#6e5c44", [x, 6.6, z + 1.45]);
    b.box(3, 1.0, 0.1, "#6e5c44", [x, 6.6, z - 1.45]);
    b.box(0.1, 1.0, 3, "#6e5c44", [x + 1.45, 6.6, z]);
    b.box(0.1, 1.0, 3, "#6e5c44", [x - 1.45, 6.6, z]);
    b.add(new THREE.ConeGeometry(2.4, 1.4, 4), "#4d5641", [x, 8.0, z], [0, Math.PI / 4, 0]);
  }
  // tents
  for (const [x, z] of [[-121, 24], [-121, 31], [-115, 38]] as [number, number][]) {
    b.add(new THREE.CylinderGeometry(2.2, 2.2, 5, 3, 1), "#5c634b", [x, 0.9, z], [-Math.PI / 2, 0, 0], [1, 1, 0.7]); // ridge up
  }
  // helipad
  b.cyl(6, 6, 0.08, "#5a5850", [-119, 0.04, -26], undefined, 32);
  b.box(0.6, 0.1, 4, "#e8e4d4", [-120.2, 0.1, -26]);
  b.box(0.6, 0.1, 4, "#e8e4d4", [-117.8, 0.1, -26]);
  b.box(2.4, 0.1, 0.6, "#e8e4d4", [-119, 0.1, -26]);
  // crates and drums by the depot, a fuel truck
  for (let i = 0; i < 8; i++) b.box(1.2, 0.9, 1.2, i % 2 ? "#6d6a50" : "#5c5a44", [-94 + (i % 4) * 1.4, 0.45, 38 + Math.floor(i / 4) * 1.4]);
  b.box(2.4, 2.2, 2.4, "#4e5640", [-112, 1.4, 46]);
  b.cyl(1.0, 1.0, 4.4, "#8b8e80", [-112, 1.5, 42.6], [Math.PI / 2, 0, 0], 12);
  for (const z of [46, 43.8, 41.6]) for (const s of [-1, 1]) b.cyl(0.5, 0.5, 0.4, TRACK, [-112 + s * 1.15, 0.5, z], [0, 0, Math.PI / 2], 10);
  return b.geometry();
}

/** A village house: plastered walls, a tiled roof (textured separately), a door and windows. */
export function houseWalls(): THREE.BufferGeometry {
  const b = new Builder();
  b.box(8, 4.6, 7, "#d4c9b2", [0, 2.3, 0]);
  for (const z of [-3.53, 3.53]) for (const x of [-2.4, 2.4]) b.box(1.1, 1.2, 0.08, "#2b2622", [x, 2.6, z]);
  b.box(1.2, 2.2, 0.08, "#4a3626", [0, 1.1, 3.53]);
  b.box(0.6, 1.3, 0.6, "#a89c86", [2.8, 5.0, -1.5]); // chimney
  return b.geometry();
}
export function houseRoof(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, 8.8, 3, 1);
  g.rotateZ(Math.PI / 2);
  g.rotateX(Math.PI / 6 + Math.PI);
  g.scale(1, 1.25, 4.8);
  g.translate(0, 5.7, 0);
  return g;
}

// ------------------------------------------------------------------ cheap trees

/**
 * Low-poly trees for the battlefield: a few hundred of them stand round the field, so each is
 * one merged mesh of 60–90 triangles (the scenery trees used elsewhere are 360–600).
 */
export function lowTree(kind: "broadleaf" | "pine", variant = 0): THREE.BufferGeometry {
  const b = new Builder();
  const v = (variant * 0.37) % 1;
  if (kind === "pine") {
    b.cyl(0.22, 0.16, 2.2, "#4a3626", [0, 1.1, 0], undefined, 5);
    const greens = ["#2f4a2a", "#36532f", "#3d5c34"];
    for (let i = 0; i < 3; i++) {
      const r = 2.3 - i * 0.62 + v * 0.3;
      b.add(new THREE.ConeGeometry(r, 3.1 - i * 0.35, 7), greens[i], [0, 2.6 + i * 1.75, 0], [0, i * 0.5, 0]);
    }
  } else {
    b.cyl(0.3, 0.2, 3.2, "#5a4330", [0, 1.6, 0], undefined, 5);
    const greens = ["#3f6230", "#4b7036", "#56793c", "#45692f"];
    const blobs: [number, number, number, number][] = [
      [0, 4.6, 0, 2.4],
      [1.3, 3.9, 0.5, 1.7],
      [-1.2, 4.0, -0.4, 1.8],
      [0.2, 5.6, -0.3, 1.6],
    ];
    blobs.forEach(([x, y, z, r], i) => b.add(new THREE.IcosahedronGeometry(r * (0.9 + v * 0.2), 0), greens[(i + variant) % 4], [x, y, z], [i, i * 2, 0], [1, 0.85, 1]));
  }
  return b.geometry();
}
