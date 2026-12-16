// Soldier visuals. Stand-in figures until the Mixamo character models are added (see public/models/README.md):
// realistically proportioned, articulated humans (mail, tabards in house colours, helmets, shields with the crest,
// weapons), mounted knights and catapults, animated procedurally (walk, run, attack, hit, death, victory).
// The view picks Mixamo models automatically when they are present (src/three/mixamo.ts).

import * as THREE from "three";
import { Unit } from "../game/rules";
import { box, cylinder, MAT, plain } from "./kit";

export interface TeamLook {
  cloth: string;
  crest: string | null;
}

export interface UnitAnimState {
  moving: boolean;
  /** m/s */
  speed: number;
  /** seconds since its last attack (large if never) */
  attackT: number;
  /** seconds since it was last hit */
  hitT: number;
  dead: boolean;
  deadT: number;
  victory: boolean;
}

export interface UnitVisual {
  root: THREE.Group;
  update(dt: number, s: UnitAnimState): void;
  dispose?(): void;
}

const SKIN = ["#c99a7c", "#a77657", "#7b5136", "#e0b598", "#5a3a26", "#b58363"];
const HORSE = ["#4a3423", "#2b2420", "#6d5841", "#8a8580", "#5b3f2a"];

// ------------------------------------------------------------------ cached geometry & materials

const G = {
  thigh: new THREE.CylinderGeometry(0.078, 0.062, 0.46, 9).translate(0, -0.23, 0),
  shin: new THREE.CylinderGeometry(0.062, 0.046, 0.44, 9).translate(0, -0.22, 0),
  boot: new THREE.BoxGeometry(0.11, 0.1, 0.25).translate(0, -0.45, 0.04),
  pelvis: new THREE.BoxGeometry(0.33, 0.17, 0.21),
  chest: new THREE.CylinderGeometry(0.19, 0.155, 0.52, 12).translate(0, 0.26, 0),
  tabard: new THREE.CylinderGeometry(0.205, 0.245, 0.66, 12, 1, true).translate(0, 0.14, 0),
  belt: new THREE.CylinderGeometry(0.2, 0.2, 0.055, 12),
  pauldron: new THREE.SphereGeometry(0.095, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.6),
  neck: new THREE.CylinderGeometry(0.05, 0.055, 0.1, 8),
  head: new THREE.SphereGeometry(0.105, 14, 12),
  nose: new THREE.BoxGeometry(0.03, 0.045, 0.04),
  kettle: new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
  brim: new THREE.CylinderGeometry(0.2, 0.2, 0.016, 18),
  hood: new THREE.SphereGeometry(0.135, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
  greathelm: new THREE.CylinderGeometry(0.122, 0.118, 0.27, 14),
  visor: new THREE.BoxGeometry(0.16, 0.018, 0.02),
  upperArm: new THREE.CylinderGeometry(0.056, 0.048, 0.3, 8).translate(0, -0.15, 0),
  forearm: new THREE.CylinderGeometry(0.048, 0.04, 0.27, 8).translate(0, -0.135, 0),
  hand: new THREE.SphereGeometry(0.046, 8, 6),
  shaft: new THREE.CylinderGeometry(0.017, 0.017, 2.5, 6),
  spearHead: new THREE.ConeGeometry(0.035, 0.24, 6),
  blade: new THREE.BoxGeometry(0.05, 0.85, 0.012),
  guard: new THREE.BoxGeometry(0.2, 0.03, 0.04),
  bow: new THREE.TorusGeometry(0.58, 0.014, 6, 22, Math.PI * 0.78),
  quiver: new THREE.CylinderGeometry(0.06, 0.05, 0.55, 8),
  fletch: new THREE.ConeGeometry(0.06, 0.12, 5),
};

function kiteShield(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.23, 0.26);
  s.quadraticCurveTo(0, 0.33, 0.23, 0.26);
  s.quadraticCurveTo(0.24, -0.1, 0, -0.42);
  s.quadraticCurveTo(-0.24, -0.1, -0.23, 0.26);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.035, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1, curveSegments: 10 });
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + 0.25) / 0.5, (uv.getY(i) + 0.43) / 0.78);
  return g;
}
const SHIELD = kiteShield();

const shieldMats = new Map<string, THREE.Material>();
function shieldMat(look: TeamLook): THREE.Material {
  const key = look.cloth + (look.crest?.slice(0, 30) ?? "");
  let m = shieldMats.get(key);
  if (!m) {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d")!;
    const grad = g.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, look.cloth);
    grad.addColorStop(1, "#140c0a");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "#b8923f";
    g.lineWidth = 14;
    g.strokeRect(6, 6, 244, 244);
    if (look.crest) {
      g.save();
      g.translate(128 - 72, 110 - 72);
      g.scale(144 / 512, 144 / 512);
      g.fillStyle = "#d7b25e";
      g.fill(new Path2D(look.crest));
      g.restore();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, metalness: 0.15 });
    shieldMats.set(key, m);
  }
  return m;
}

const M = {
  mail: () => plain("#5c6168", 0.55, 0.75),
  steel: () => MAT.steel(),
  leather: () => plain("#5b3a22", 0.85),
  darkLeather: () => plain("#3a2618", 0.9),
  trousers: () => plain("#3b3530", 0.95),
  wood: () => plain("#6b4a2e", 0.8),
  cloth: (c: string) => plain(c, 0.92),
  clothDark: (c: string) => {
    const k = new THREE.Color(c).multiplyScalar(0.55);
    return plain(`#${k.getHexString()}`, 0.95);
  },
  skin: (i: number) => plain(SKIN[i % SKIN.length], 0.7),
  hoof: () => plain("#1d1a17", 0.6),
};

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

// ------------------------------------------------------------------ the human rig

interface HumanRig {
  root: THREE.Group;
  body: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  thighs: [THREE.Group, THREE.Group];
  knees: [THREE.Group, THREE.Group];
  shoulders: [THREE.Group, THREE.Group];
  elbows: [THREE.Group, THREE.Group];
  hands: [THREE.Group, THREE.Group];
}

function human(kind: Unit, look: TeamLook, id: number, rider = false): HumanRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const hips = new THREE.Group();
  hips.position.y = 0.95;
  body.add(hips);

  const mailOrLeather = kind === Unit.Archer ? M.leather() : M.mail();
  hips.add(mesh(G.pelvis, M.trousers()));

  const thighs: THREE.Group[] = [];
  const knees: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const t = new THREE.Group();
    t.position.set(sx * 0.095, -0.02, 0);
    t.add(mesh(G.thigh, kind === Unit.Cavalry ? M.mail() : M.trousers()));
    const k = new THREE.Group();
    k.position.y = -0.46;
    k.add(mesh(G.shin, M.trousers()));
    k.add(mesh(G.boot, M.darkLeather()));
    t.add(k);
    hips.add(t);
    thighs.push(t);
    knees.push(k);
  }

  const torso = new THREE.Group();
  hips.add(torso);
  torso.add(mesh(G.chest, mailOrLeather));
  const tab = mesh(G.tabard, M.cloth(look.cloth));
  tab.scale.set(1, 1, 0.72);
  torso.add(tab);
  const belt = mesh(G.belt, M.darkLeather(), 0, 0.02, 0);
  belt.scale.set(1.04, 1, 0.76);
  torso.add(belt);
  if (kind !== Unit.Archer) {
    for (const sx of [-1, 1]) torso.add(mesh(G.pauldron, M.steel(), sx * 0.2, 0.47, 0));
  }

  const head = new THREE.Group();
  head.position.y = 0.6;
  torso.add(head);
  head.add(mesh(G.neck, M.skin(id), 0, -0.06, 0));
  const skull = mesh(G.head, M.skin(id), 0, 0.06, 0);
  skull.scale.set(0.95, 1.1, 1);
  head.add(skull);
  head.add(mesh(G.nose, M.skin(id), 0, 0.05, 0.1));
  if (kind === Unit.Spearman) {
    head.add(mesh(G.kettle, M.steel(), 0, 0.09, 0));
    head.add(mesh(G.brim, M.steel(), 0, 0.09, 0));
  } else if (kind === Unit.Archer) {
    const h = mesh(G.hood, M.clothDark(look.cloth), 0, 0.05, -0.01);
    h.rotation.x = -0.25;
    head.add(h);
  } else {
    head.add(mesh(G.greathelm, M.steel(), 0, 0.07, 0));
    head.add(mesh(G.visor, M.darkLeather(), 0, 0.09, 0.12));
    const crest = mesh(new THREE.BoxGeometry(0.025, 0.08, 0.2), M.cloth(look.cloth), 0, 0.24, 0);
    head.add(crest);
  }

  const shoulders: THREE.Group[] = [];
  const elbows: THREE.Group[] = [];
  const hands: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const s = new THREE.Group();
    s.position.set(sx * 0.235, 0.45, 0);
    s.add(mesh(G.upperArm, mailOrLeather));
    const e = new THREE.Group();
    e.position.y = -0.3;
    e.add(mesh(G.forearm, kind === Unit.Archer ? M.cloth(look.cloth) : M.mail()));
    const h = new THREE.Group();
    h.position.y = -0.29;
    h.add(mesh(G.hand, kind === Unit.Archer ? M.skin(id) : M.darkLeather()));
    e.add(h);
    s.add(e);
    torso.add(s);
    shoulders.push(s);
    elbows.push(e);
    hands.push(h);
  }

  // equipment
  if (kind === Unit.Spearman || kind === Unit.Cavalry) {
    const sh = mesh(SHIELD, shieldMat(look));
    sh.position.set(-0.06, -0.05, 0.08);
    sh.rotation.set(0, -Math.PI / 2 + 0.25, 0);
    elbows[0].add(sh);
  }
  if (kind === Unit.Spearman) {
    const spear = new THREE.Group();
    spear.add(mesh(G.shaft, M.wood(), 0, 0.5, 0));
    spear.add(mesh(G.spearHead, M.steel(), 0, 1.86, 0));
    spear.rotation.x = Math.PI / 2 - 0.25;
    hands[1].add(spear);
  } else if (kind === Unit.Cavalry) {
    const sword = new THREE.Group();
    sword.add(mesh(G.blade, M.steel(), 0, 0.5, 0));
    sword.add(mesh(G.guard, MAT.gold(), 0, 0.07, 0));
    sword.add(mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 6), M.darkLeather(), 0, -0.02, 0));
    sword.rotation.x = Math.PI / 2;
    hands[1].add(sword);
  } else if (kind === Unit.Archer) {
    // Centre the arc on the grip, then turn it so it bows forward with the tips up and down.
    const bow = mesh(G.bow, M.wood());
    bow.rotation.z = -Math.PI * 0.39;
    bow.position.x = -0.58;
    const holder = new THREE.Group();
    holder.add(bow);
    holder.setRotationFromMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)));
    hands[0].add(holder);
    const q = mesh(G.quiver, M.darkLeather(), 0.1, 0.32, -0.18);
    q.rotation.z = 0.35;
    torso.add(q);
    for (let i = 0; i < 3; i++) torso.add(mesh(G.fletch, plain("#d9d2c0", 0.9), 0.17 + i * 0.02, 0.62, -0.18 + i * 0.015));
  }

  if (rider) {
    // sitting astride: thighs forward and apart, knees bent
    for (let i = 0; i < 2; i++) {
      thighs[i].rotation.set(-1.25, 0, (i === 0 ? 1 : -1) * 0.3);
      knees[i].rotation.x = 1.35;
    }
  }

  return { root, body, torso, head, thighs: thighs as [THREE.Group, THREE.Group], knees: knees as [THREE.Group, THREE.Group], shoulders: shoulders as [THREE.Group, THREE.Group], elbows: elbows as [THREE.Group, THREE.Group], hands: hands as [THREE.Group, THREE.Group] };
}

// ------------------------------------------------------------------ animation helpers

function animateHuman(r: HumanRig, kind: Unit, s: UnitAnimState, phase: number, t: number, rider: boolean) {
  const [tl, tr] = r.thighs;
  const [kl, kr] = r.knees;
  const [sl, sr] = r.shoulders;
  const [el, er] = r.elbows;
  const run = s.speed > 4;
  const amp = run ? 0.75 : 0.55;
  if (!rider) {
    if (s.moving) {
      const sw = Math.sin(phase);
      tl.rotation.x = sw * amp;
      tr.rotation.x = -sw * amp;
      kl.rotation.x = Math.max(0, -Math.cos(phase)) * (run ? 1.2 : 0.8);
      kr.rotation.x = Math.max(0, Math.cos(phase)) * (run ? 1.2 : 0.8);
      r.body.position.y = Math.abs(Math.cos(phase)) * (run ? 0.07 : 0.035);
      r.torso.rotation.x = run ? 0.18 : 0.06;
    } else {
      tl.rotation.x = tr.rotation.x = 0;
      kl.rotation.x = kr.rotation.x = 0;
      r.body.position.y = 0;
      r.torso.rotation.x = 0.02;
    }
  }
  const breathe = Math.sin(t * 1.8) * 0.02;
  // default arm poses per kind
  if (kind === Unit.Spearman) {
    sl.rotation.set(-0.5 + breathe, 0, 0.12);
    el.rotation.set(-0.9, 0, 0);
    sr.rotation.set(-0.35 + (s.moving ? Math.sin(phase) * 0.12 : breathe), 0, -0.08);
    er.rotation.set(-0.7, 0, 0);
  } else if (kind === Unit.Archer) {
    sl.rotation.set(-1.2 + breathe, 0.3, 0.1);
    el.rotation.set(-0.2, 0, 0);
    sr.rotation.set(s.moving ? -Math.sin(phase) * 0.4 : -0.2 + breathe, 0, -0.06);
    er.rotation.set(-0.4, 0, 0);
  } else {
    sl.rotation.set(-0.6 + breathe, 0, 0.15);
    el.rotation.set(-1.0, 0, 0);
    sr.rotation.set(-0.5 + breathe, 0, -0.1);
    er.rotation.set(-0.9, 0, 0);
  }
  // attacks
  const a = s.attackT;
  if (a < 0.5) {
    if (kind === Unit.Spearman) {
      const k = a < 0.15 ? a / 0.15 : Math.max(0, 1 - (a - 0.15) / 0.35);
      sr.rotation.x = -0.35 - k * 1.05;
      er.rotation.x = -0.7 + k * 0.65;
      r.torso.rotation.y = -k * 0.25;
    } else if (kind === Unit.Archer) {
      // draw, hold, loose
      const k = a < 0.3 ? a / 0.3 : Math.max(0, 1 - (a - 0.3) / 0.15);
      sl.rotation.set(-1.55, 0, 0.05);
      el.rotation.x = 0;
      sr.rotation.set(-1.5, 0, -0.1);
      er.rotation.x = -1.8 * k - 0.2;
      r.torso.rotation.y = 0.5;
    } else {
      // overhead sword cut
      const k = a < 0.12 ? a / 0.12 : Math.max(0, 1 - (a - 0.12) / 0.3);
      sr.rotation.x = -0.5 - (a < 0.12 ? k * 2.2 : 2.2 - (1 - k) * 2.9);
      er.rotation.x = -0.3;
    }
  } else if (kind === Unit.Archer) {
    r.torso.rotation.y = 0;
  } else {
    r.torso.rotation.y = 0;
  }
  // flinch when hit
  if (s.hitT < 0.2) r.torso.rotation.x -= (0.2 - s.hitT) * 1.2;
  if (s.victory && !s.dead) {
    sr.rotation.set(-2.9 + Math.sin(t * 6) * 0.15, 0, -0.2);
    er.rotation.x = 0;
  }
}

function applyDeath(root: THREE.Group, body: THREE.Group, s: UnitAnimState, fallDir: number) {
  if (!s.dead) {
    body.rotation.x = 0;
    body.rotation.z = 0;
    root.visible = true;
    return;
  }
  const k = Math.min(1, s.deadT / 0.55);
  const e = 1 - (1 - k) * (1 - k);
  body.rotation.x = -e * 1.45 * fallDir;
  body.position.y = 0.1 * e;
  if (s.deadT > 9) root.position.y -= Math.min(1, (s.deadT - 9) / 3) * 0.5;
  root.visible = s.deadT < 12;
}

// ------------------------------------------------------------------ unit visuals

export function createProceduralUnit(kind: Unit, look: TeamLook, id: number): UnitVisual {
  if (kind === Unit.Cavalry) return cavalry(look, id);
  if (kind === Unit.Catapult) return catapult(look, id);
  const r = human(kind, look, id);
  let phase = (id % 7) * 0.9;
  let t = id * 0.37;
  const fallDir = id % 2 ? 1 : -1;
  const scale = 0.94 + ((id * 37) % 13) / 100;
  r.root.scale.setScalar(scale);
  return {
    root: r.root,
    update(dt, s) {
      t += dt;
      if (s.moving) phase += dt * s.speed * 2.6;
      if (!s.dead) animateHuman(r, kind, s, phase, t, false);
      applyDeath(r.root, r.body, s, fallDir);
    },
  };
}

function cavalry(look: TeamLook, id: number): UnitVisual {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const coat = plain(HORSE[id % HORSE.length], 0.75);
  const horse = new THREE.Group();
  body.add(horse);
  const barrel = mesh(new THREE.CapsuleGeometry(0.36, 1.0, 6, 14), coat, 0, 1.28, 0);
  barrel.rotation.x = Math.PI / 2;
  barrel.scale.set(0.85, 1, 1);
  horse.add(barrel);
  const neck = mesh(new THREE.CapsuleGeometry(0.17, 0.55, 4, 10), coat, 0, 1.68, 0.72);
  neck.rotation.x = 0.65;
  horse.add(neck);
  const headG = new THREE.Group();
  headG.position.set(0, 1.98, 1.02);
  const hd = mesh(new THREE.CylinderGeometry(0.085, 0.14, 0.56, 10), coat, 0, -0.1, 0.12);
  hd.rotation.x = 1.9;
  headG.add(hd);
  for (const sx of [-1, 1]) headG.add(mesh(new THREE.ConeGeometry(0.035, 0.12, 5), coat, sx * 0.06, 0.12, -0.05));
  horse.add(headG);
  const mane = mesh(box(0.05, 0.12, 0.7, 1), plain("#1b1512", 0.9), 0, 1.86, 0.62);
  mane.rotation.x = 0.65;
  horse.add(mane);
  const tail = mesh(new THREE.ConeGeometry(0.08, 0.7, 6), plain("#1b1512", 0.9), 0, 1.15, -0.85);
  tail.rotation.x = -0.5;
  horse.add(tail);
  // caparison: cloth in house colours over the horse's body
  const cap = mesh(cylinder(0.43, 0.5, 1.45, 16, 2, true), M.cloth(look.cloth), 0, 1.18, 0);
  cap.rotation.x = Math.PI / 2;
  cap.scale.set(1, 1, 0.82);
  horse.add(cap);
  const legs: THREE.Group[] = [];
  const lower: THREE.Group[] = [];
  for (const [x, z] of [[-0.2, 0.55], [0.2, 0.55], [-0.2, -0.55], [0.2, -0.55]]) {
    const l = new THREE.Group();
    l.position.set(x, 1.08, z);
    l.add(mesh(new THREE.CylinderGeometry(0.085, 0.06, 0.5, 8).translate(0, -0.25, 0), coat));
    const lo = new THREE.Group();
    lo.position.y = -0.5;
    lo.add(mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.46, 8).translate(0, -0.23, 0), coat));
    lo.add(mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.1, 8), M.hoof(), 0, -0.5, 0.01));
    l.add(lo);
    horse.add(l);
    legs.push(l);
    lower.push(lo);
  }
  const rider = human(Unit.Cavalry, look, id, true);
  rider.root.position.set(0, 0.62, -0.05);
  body.add(rider.root);

  let phase = id * 0.7;
  let t = id * 0.3;
  const fallDir = id % 2 ? 1 : -1;
  return {
    root,
    update(dt, s) {
      t += dt;
      if (s.moving) phase += dt * (2 + s.speed * 1.4);
      if (!s.dead) {
        const g = s.moving ? 1 : 0;
        const p = phase;
        legs[0].rotation.x = Math.sin(p) * 0.7 * g;
        legs[1].rotation.x = Math.sin(p + 0.5) * 0.7 * g;
        legs[2].rotation.x = Math.sin(p + Math.PI) * 0.7 * g;
        legs[3].rotation.x = Math.sin(p + Math.PI + 0.5) * 0.7 * g;
        lower.forEach((lo, i) => (lo.rotation.x = Math.max(0, Math.sin(p + (i < 2 ? 0 : Math.PI) + 1)) * 0.9 * g));
        horse.position.y = Math.abs(Math.sin(p)) * 0.08 * g;
        horse.rotation.x = Math.sin(p * 2) * 0.03 * g;
        headG.rotation.x = Math.sin(p) * 0.12 * g + Math.sin(t * 0.7) * 0.04;
        tail.rotation.x = -0.5 - Math.sin(t * 3) * 0.1 - g * 0.3;
        rider.root.position.y = 0.62 + horse.position.y;
        animateHuman(rider, Unit.Cavalry, s, phase, t, true);
      }
      applyDeath(root, body, s, fallDir);
      if (s.dead) body.rotation.z = Math.min(1, s.deadT / 0.7) * 1.4 * fallDir;
    },
  };
}

function catapult(look: TeamLook, id: number): UnitVisual {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const wood = MAT.wood();
  const dark = MAT.darkWood();
  for (const sx of [-1, 1]) {
    body.add(mesh(box(0.16, 0.26, 2.6, 1.5), dark, sx * 0.55, 0.6, 0));
    const up = mesh(box(0.14, 1.4, 0.14, 1.5), wood, sx * 0.5, 1.15, -0.1);
    up.rotation.x = 0.25;
    body.add(up);
    const up2 = mesh(box(0.14, 1.4, 0.14, 1.5), wood, sx * 0.5, 1.15, 0.45);
    up2.rotation.x = -0.25;
    body.add(up2);
  }
  for (const z of [-1.1, 0.2, 1.1]) body.add(mesh(box(1.25, 0.16, 0.16, 1.5), dark, 0, 0.62, z));
  body.add(mesh(cylinder(0.07, 0.07, 1.3, 8, 1), MAT.iron(), 0, 1.75, 0.18).rotateZ(Math.PI / 2));
  const wheels: THREE.Mesh[] = [];
  for (const [x, z] of [[-0.72, -0.9], [0.72, -0.9], [-0.72, 0.9], [0.72, 0.9]]) {
    const w = mesh(cylinder(0.42, 0.42, 0.12, 14, 1.5), dark, x, 0.42, z);
    w.rotation.z = Math.PI / 2;
    body.add(w);
    wheels.push(w);
  }
  const arm = new THREE.Group();
  arm.position.set(0, 1.75, 0.18);
  arm.add(mesh(box(0.13, 0.13, 2.4, 1.5), wood, 0, 0, -1.1));
  const bucket = mesh(box(0.42, 0.18, 0.42, 1), dark, 0, 0.08, -2.25);
  arm.add(bucket);
  arm.add(mesh(new THREE.IcosahedronGeometry(0.16, 0), MAT.rock(), 0, 0.25, -2.25));
  body.add(arm);
  // a rope-wound torsion bundle and the team pennant
  body.add(mesh(cylinder(0.16, 0.16, 0.8, 10, 1), MAT.rope(), 0, 1.75, 0.18).rotateZ(Math.PI / 2));
  const pole = mesh(cylinder(0.025, 0.025, 1.6, 6, 1), dark, 0.55, 1.4, -1.2);
  body.add(pole);
  const pen = mesh(new THREE.PlaneGeometry(0.6, 0.35), new THREE.MeshStandardMaterial({ color: look.cloth, side: THREE.DoubleSide, roughness: 0.9 }), 0.85, 2.0, -1.2);
  body.add(pen);
  const crew = human(Unit.Spearman, look, id + 1);
  crew.root.position.set(0.9, 0, -1.4);
  crew.root.scale.setScalar(0.97);
  crew.hands[1].clear();
  root.add(crew.root);

  let t = 0;
  let roll = 0;
  return {
    root,
    update(dt, s) {
      t += dt;
      if (s.moving) roll += dt * s.speed / 0.42;
      for (const w of wheels) w.rotation.x = roll;
      // loaded: arm lies back; on attack it whips forward, then winds back
      const a = s.attackT;
      let ang = 1.25;
      if (a < 0.25) ang = 1.25 - (a / 0.25) * 2.0;
      else if (a < 2.5) ang = -0.75 + ((a - 0.25) / 2.25) * 2.0;
      arm.rotation.x = s.dead ? 0.4 : 1.25 - ang;
      pen.rotation.y = Math.sin(t * 3) * 0.3;
      animateHuman(crew, Unit.Spearman, { ...s, attackT: 9 }, roll * 2, t, false);
      if (s.dead) {
        body.rotation.z = Math.min(1, s.deadT / 0.8) * 0.35;
        body.position.y = -Math.min(1, s.deadT / 0.8) * 0.25;
        crew.root.visible = false;
        root.visible = s.deadT < 14;
      }
    },
  };
}
