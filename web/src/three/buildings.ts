// 3D building models, built from real stone/wood/thatch/tile textures. Every building's look depends on its level:
// tier 0 (low levels) is timber and thatch, tier 1 adds stone foundations and tiled roofs, tier 2 is full castle
// stonework with towers, banners and gold trim. Also: the wall ring (palisade -> stone curtain wall) and rubble.

import * as THREE from "three";
import { Building } from "../game/rules";
import { box, cone, cragGeo, cylinder, flag, gable, Kit, MAT, pbr, plain, rand, rockGeo, type Place } from "./kit";

export interface HouseStyle {
  /** banner colour */
  color: string;
  /** SVG path of the house crest for banners */
  crest: string | null;
}

export interface BuildingModel {
  group: THREE.Group;
  /** chimney tops etc., local coordinates */
  smoke: THREE.Vector3[];
  /** where a health bar sits */
  height: number;
  spin?: THREE.Object3D;
}

export function tierOf(b: Building, level: number): 0 | 1 | 2 {
  if (b === Building.TownHall) return level <= 1 ? 0 : level <= 4 ? 1 : 2;
  return level <= 2 ? 0 : level <= 5 ? 1 : 2;
}

// ------------------------------------------------------------------ reusable pieces

interface HallOpts {
  w: number;
  d: number;
  wallH: number;
  roofH: number;
  walls: THREE.Material;
  roof: THREE.Material;
  base?: { h: number; mat: THREE.Material };
  timber?: boolean;
  door?: boolean;
  windows?: number;
}

/** A gabled hall, ridge along z, front door facing +x... and built around `at`. */
function hall(kit: Kit, o: HallOpts, at: Place = {}): THREE.Matrix4 {
  const root = new THREE.Matrix4().makeRotationY(at.ry ?? 0).setPosition(at.x ?? 0, at.y ?? 0, at.z ?? 0);
  let y = 0;
  if (o.base) {
    kit.add(box(o.w + 0.5, o.base.h, o.d + 0.5, 2), o.base.mat, { y: o.base.h / 2 }, root);
    y = o.base.h;
  }
  kit.add(box(o.w, o.wallH, o.d, 2.4), o.walls, { y: y + o.wallH / 2 }, root);
  // gable ends + roof planes
  kit.add(gable(o.w, o.roofH, o.d - 0.02, 2.4), o.walls, { y: y + o.wallH, rx: 0 }, root);
  const over = 0.45;
  const half = o.w / 2 + over;
  const slope = Math.hypot(half, o.roofH + over * (o.roofH / (o.w / 2)));
  const ang = Math.atan2(o.roofH, o.w / 2);
  for (const s of [-1, 1]) {
    kit.add(box(slope, 0.22, o.d + over * 2, 2), o.roof, {
      x: (s * half) / 2 - s * 0.05,
      y: y + o.wallH + o.roofH / 2 - 0.05,
      rz: -s * ang,
    }, root);
  }
  kit.add(box(0.26, 0.26, o.d + over * 2 + 0.1, 2), MAT.darkWood(), { y: y + o.wallH + o.roofH + 0.06 }, root);

  const beam = MAT.darkWood();
  if (o.timber) {
    // timber framing on the long walls and corners
    for (const sx of [-1, 1]) {
      const fx = (sx * o.w) / 2 + sx * 0.03;
      const n = Math.max(2, Math.round(o.d / 1.8));
      for (let i = 0; i <= n; i++) {
        const z = -o.d / 2 + (o.d * i) / n;
        kit.add(box(0.08, o.wallH, 0.2, 2), beam, { x: fx, y: y + o.wallH / 2, z }, root);
      }
      kit.add(box(0.1, 0.2, o.d + 0.1, 2), beam, { x: fx, y: y + o.wallH * 0.52, z: 0 }, root);
      kit.add(box(0.1, 0.22, o.d + 0.1, 2), beam, { x: fx, y: y + o.wallH - 0.1, z: 0 }, root);
      for (let i = 0; i < n; i++) {
        const z0 = -o.d / 2 + (o.d * i) / n;
        const len = Math.hypot(o.d / n, o.wallH * 0.5);
        kit.add(box(0.07, len, 0.14, 2), beam, {
          x: fx, y: y + o.wallH * 0.26, z: z0 + o.d / n / 2, rx: (i % 2 ? 1 : -1) * Math.atan2(o.d / n, o.wallH * 0.5),
        }, root);
      }
    }
    for (const sz of [-1, 1]) {
      kit.add(box(o.w + 0.1, 0.22, 0.1, 2), beam, { y: y + o.wallH - 0.1, z: (sz * o.d) / 2 + sz * 0.03 }, root);
      for (const sx of [-1, 1]) kit.add(box(0.22, o.wallH, 0.1, 2), beam, { x: (sx * o.w) / 2, y: y + o.wallH / 2, z: (sz * o.d) / 2 + sz * 0.03 }, root);
    }
  }
  if (o.door !== false) {
    kit.add(box(0.12, 2.0, 1.3, 1.5), MAT.darkWood(), { x: o.w / 2 + 0.04, y: y + 1.0 }, root);
    kit.add(box(0.16, 0.2, 1.6, 1.5), beam, { x: o.w / 2 + 0.06, y: y + 2.05 }, root);
  }
  const wn = o.windows ?? 2;
  for (let i = 0; i < wn; i++) {
    const z = -o.d / 2 + (o.d * (i + 0.5)) / wn;
    for (const sx of [-1, 1]) {
      if (sx === 1 && Math.abs(z) < 1) continue; // the door
      kit.add(box(0.06, 0.7, 0.55, 1), MAT.darkness(), { x: (sx * o.w) / 2 + sx * 0.03, y: y + o.wallH * 0.62, z }, root);
      kit.add(box(0.1, 0.1, 0.75, 1), beam, { x: (sx * o.w) / 2 + sx * 0.05, y: y + o.wallH * 0.62 - 0.4, z }, root);
    }
  }
  return root;
}

function crenels(kit: Kit, w: number, d: number, y: number, mat: THREE.Material, at: Place = {}) {
  const root = new THREE.Matrix4().makeRotationY(at.ry ?? 0).setPosition(at.x ?? 0, at.y ?? 0, at.z ?? 0);
  const step = 0.9;
  for (let x = -w / 2 + 0.3; x <= w / 2 - 0.2; x += step) {
    for (const sz of [-1, 1]) kit.add(box(0.5, 0.6, 0.45, 1.5), mat, { x, y: y + 0.3, z: (sz * d) / 2 - sz * 0.22 }, root);
  }
  for (let z = -d / 2 + 0.3 + step; z <= d / 2 - 0.2 - step; z += step) {
    for (const sx of [-1, 1]) kit.add(box(0.45, 0.6, 0.5, 1.5), mat, { x: (sx * w) / 2 - sx * 0.22, y: y + 0.3, z }, root);
  }
}

function roundTower(kit: Kit, r: number, h: number, wall: THREE.Material, roof: THREE.Material | null, at: Place) {
  kit.add(cylinder(r, r * 1.08, h, 18, 2.4), wall, { x: at.x, y: (at.y ?? 0) + h / 2, z: at.z });
  if (roof) {
    kit.add(cylinder(r + 0.25, r + 0.25, 0.35, 18, 2), MAT.darkWood(), { x: at.x, y: (at.y ?? 0) + h + 0.15, z: at.z });
    kit.add(cone(r + 0.45, r * 2.2, 18, 2), roof, { x: at.x, y: (at.y ?? 0) + h + 0.3 + r * 1.1, z: at.z });
  } else {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      kit.add(box(0.5, 0.6, 0.4, 1.5), wall, { x: (at.x ?? 0) + Math.cos(a) * (r - 0.15), y: (at.y ?? 0) + h + 0.3, z: (at.z ?? 0) + Math.sin(a) * (r - 0.15), ry: -a });
    }
  }
}

function barrel(kit: Kit, at: Place) {
  kit.add(cylinder(0.32, 0.28, 0.8, 12, 1.2), MAT.wood(), { ...at, y: (at.y ?? 0) + 0.4 });
  for (const y of [0.15, 0.65]) kit.add(cylinder(0.335, 0.335, 0.05, 12, 1), MAT.iron(), { ...at, y: (at.y ?? 0) + y });
}

function crate(kit: Kit, at: Place, s = 0.8) {
  kit.add(box(s, s, s, 1.2), MAT.wood(), { ...at, y: (at.y ?? 0) + s / 2 });
}

function fence(kit: Kit, pts: [number, number][], h = 1.1) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 1.6));
    const ry = -Math.atan2(z1 - z0, x1 - x0);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      kit.add(box(0.14, h, 0.14, 1), MAT.darkWood(), { x: x0 + (x1 - x0) * t, y: h / 2, z: z0 + (z1 - z0) * t });
    }
    for (const y of [h * 0.45, h * 0.85]) kit.add(box(len, 0.09, 0.07, 2), MAT.wood(), { x: (x0 + x1) / 2, y, z: (z0 + z1) / 2, ry });
  }
}

function addFlag(group: THREE.Group, style: HouseStyle, x: number, y: number, z: number, pole = 3.2, scale = 1) {
  const kit = new Kit();
  kit.add(cylinder(0.05, 0.06, pole, 8, 1), MAT.darkWood(), { x, y: y + pole / 2, z });
  kit.add(new THREE.SphereGeometry(0.1, 10, 8), MAT.gold(), { x, y: y + pole + 0.05, z });
  group.add(kit.build());
  const f = flag(style.color, style.crest, 1.1 * scale, 1.6 * scale);
  f.position.set(x, y + pole - 0.85 * scale, z);
  group.add(f);
}

// ------------------------------------------------------------------ buildings

export function buildingModel(b: Building, level: number, style: HouseStyle, seed = 1): BuildingModel {
  const tier = tierOf(b, level);
  const group = new THREE.Group();
  const kit = new Kit();
  const smoke: THREE.Vector3[] = [];
  let height = 6;
  let spin: THREE.Object3D | undefined;
  const r = rand(seed * 31 + b * 7 + level);

  switch (b) {
    case Building.TownHall: {
      if (tier === 0) {
        // Timber great hall on a stone plinth, with an annex and a palisade-yard feel.
        hall(kit, { w: 6.2, d: 9, wallH: 3.3, roofH: 3.4, walls: MAT.plasterStone(), roof: MAT.thatch(), base: { h: 0.6, mat: MAT.stone() }, timber: true, windows: 3 });
        hall(kit, { w: 3.4, d: 4, wallH: 2.4, roofH: 2, walls: MAT.plasterStone(), roof: MAT.thatch(), base: { h: 0.4, mat: MAT.stone() }, timber: true, windows: 1, door: false }, { x: -1.2, z: 5.6, ry: Math.PI / 2 });
        kit.add(box(0.7, 1.6, 0.7, 1.5), MAT.stone(), { x: -1.5, y: 7.6, z: -2.5 });
        smoke.push(new THREE.Vector3(-1.5, 8.5, -2.5));
        for (const z of [-2.2, 2.2]) kit.add(cylinder(0.14, 0.16, 2.6, 8, 1), MAT.darkWood(), { x: 4.1, y: 1.3, z });
        kit.add(box(1.4, 0.18, 5.2, 2), MAT.thatch(), { x: 3.75, y: 2.75, z: 0, rz: -0.35 });
        barrel(kit, { x: 4.2, z: -3.6 });
        barrel(kit, { x: 4.6, z: -3.0 });
        crate(kit, { x: 4.4, z: 3.6, ry: 0.4 });
        height = 8;
        addFlag(group, style, 3.4, 0.6, -4.8, 5.5);
      } else if (tier === 1) {
        // Stone hall with tiled roof and a square watch tower.
        hall(kit, { w: 7, d: 10, wallH: 4.6, roofH: 3.6, walls: MAT.stone(), roof: MAT.tiles(), base: { h: 0.7, mat: MAT.rock() }, windows: 3 });
        kit.add(box(3.4, 10.5, 3.4, 2.4), MAT.stone(), { x: -2.6, y: 5.25, z: -4.6 });
        crenels(kit, 3.6, 3.6, 10.5, MAT.stone(), { x: -2.6, z: -4.6 });
        kit.add(box(3.7, 0.3, 3.7, 2), MAT.stone(), { x: -2.6, y: 10.4, z: -4.6 });
        kit.add(box(0.8, 1.8, 0.8, 1.5), MAT.stone(), { x: 1.6, y: 9.4, z: 2.6 });
        smoke.push(new THREE.Vector3(1.6, 10.4, 2.6));
        for (const z of [-3, 0, 3]) kit.add(box(0.5, 0.4, 0.9, 1), MAT.gold(), { x: 3.55, y: 4.9, z });
        barrel(kit, { x: 4.4, z: -4.2 });
        crate(kit, { x: 4.6, z: 4.4 });
        crate(kit, { x: 4.2, z: 5.1, ry: 0.6, }, 0.6);
        height = 12;
        addFlag(group, style, -2.6, 11.1, -4.6, 3.6, 1.2);
      } else {
        // The keep: square donjon with four round corner towers, crenellations and banners.
        kit.add(box(8.4, 11, 8.4, 2.4), MAT.stone(), { y: 5.5 });
        kit.add(box(9, 0.6, 9, 2), MAT.rock(), { y: 0.3 });
        crenels(kit, 8.6, 8.6, 11, MAT.stone());
        for (const [x, z] of [[-4.3, -4.3], [4.3, -4.3], [-4.3, 4.3], [4.3, 4.3]]) roundTower(kit, 1.7, 13, MAT.stone(), MAT.tiles(), { x, z });
        kit.add(box(0.2, 3.4, 2.4, 2), MAT.darkWood(), { x: 4.25, y: 1.7 });
        kit.add(box(0.3, 0.5, 2.9, 2), MAT.gold(), { x: 4.3, y: 3.6 });
        for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) kit.add(box(0.06, 1.2, 0.5, 1), MAT.darkness(), { x: sx * 4.22, y: 6 + i * 1.8, z: -2 + i * 2 });
        height = 16;
        addFlag(group, style, 0, 11, 0, 5, 1.6);
        addFlag(group, style, 4.3, 16.2, 4.3, 2.2, 0.8);
        addFlag(group, style, -4.3, 16.2, -4.3, 2.2, 0.8);
      }
      break;
    }

    case Building.Barracks: {
      const t0 = tier === 0;
      hall(kit, {
        w: 4.4, d: 8.4, wallH: t0 ? 2.8 : 3.4, roofH: 2.4,
        walls: t0 ? MAT.wood() : MAT.stone(), roof: t0 ? MAT.thatch() : MAT.tiles(), base: { h: 0.5, mat: MAT.stone() }, timber: t0, windows: 3,
      }, { x: -1.4, z: 0 });
      // training yard: fence, straw dummies, weapon rack
      fence(kit, [[1.2, -4.4], [4.6, -4.4], [4.6, 4.4], [1.2, 4.4]]);
      for (const z of [-2, 1.5]) {
        kit.add(cylinder(0.07, 0.07, 1.9, 6, 1), MAT.darkWood(), { x: 3.1, y: 0.95, z });
        kit.add(box(0.9, 0.08, 0.08, 1), MAT.darkWood(), { x: 3.1, y: 1.45, z });
        kit.add(cylinder(0.26, 0.3, 0.8, 10, 1), MAT.thatch(), { x: 3.1, y: 1.25, z });
        kit.add(new THREE.SphereGeometry(0.2, 10, 8), MAT.thatch(), { x: 3.1, y: 1.85, z });
      }
      kit.add(box(0.1, 1.2, 2.2, 1), MAT.darkWood(), { x: 1.4, y: 0.9, z: -0.2 });
      for (let i = 0; i < 5; i++) {
        kit.add(cylinder(0.025, 0.025, 2.4, 5, 1), MAT.wood(), { x: 1.55, y: 1.2, z: -1.1 + i * 0.45, rz: 0.12 });
        kit.add(cone(0.05, 0.25, 5, 1), MAT.steel(), { x: 1.7, y: 2.5, z: -1.1 + i * 0.45 });
      }
      if (!t0) kit.add(box(0.8, 1.6, 0.8, 1.5), MAT.stone(), { x: -1.4, y: 6.6, z: 2.6 });
      if (!t0) smoke.push(new THREE.Vector3(-1.4, 7.5, 2.6));
      height = 7;
      addFlag(group, style, 0.9, 0.5, -4.2, 4.2);
      break;
    }

    case Building.Farm: {
      // ploughed field with crop rows, a barn and hay; a windmill from tier 1
      kit.add(box(7.4, 0.12, 5.2, 3), MAT.dirt(), { x: 0.8, y: 0.06, z: 0.8 });
      const crop = plain(tier === 0 ? "#b39a4a" : "#c2a64e", 0.9);
      for (let row = 0; row < 8; row++) {
        for (let k = 0; k < 11; k++) {
          kit.add(new THREE.ConeGeometry(0.16, 0.75 + r() * 0.25, 5), crop, { x: -2.6 + k * 0.66 + r() * 0.1, y: 0.45, z: -1.4 + row * 0.6 });
        }
      }
      fence(kit, [[-3.2, -2.1], [4.6, -2.1], [4.6, 3.6], [-3.2, 3.6], [-3.2, -2.1]], 0.9);
      hall(kit, { w: 3.6, d: 4.4, wallH: 2.6, roofH: 2.2, walls: MAT.wood(), roof: MAT.thatch(), base: { h: 0.3, mat: MAT.stone() }, timber: false, windows: 1 }, { x: -1.2, z: -4.3, ry: Math.PI / 2 });
      for (const [x, z] of [[2.6, -4.2], [3.6, -4.6], [3.1, -3.4]]) kit.add(cylinder(0.55, 0.55, 0.9, 14, 1.5), MAT.thatch(), { x, y: 0.45, z, rz: Math.PI / 2, ry: r() * 2 });
      if (tier >= 1) {
        kit.add(cylinder(0.9, 1.3, 5.4, 12, 2.4), MAT.plasterStone(), { x: -3.6, y: 2.7, z: 3.4 });
        kit.add(cone(1.25, 1.6, 12, 2), MAT.thatch(), { x: -3.6, y: 6.2, z: 3.4 });
        const sails = new THREE.Group();
        const sk = new Kit();
        for (let i = 0; i < 4; i++) {
          sk.add(box(0.12, 3.6, 0.08, 2), MAT.darkWood(), { y: 1.8, rz: 0 }, new THREE.Matrix4().makeRotationZ((i * Math.PI) / 2));
          sk.add(box(0.7, 2.8, 0.03, 2), plain("#d8cdb5", 0.95), { x: 0.42, y: 2.1 }, new THREE.Matrix4().makeRotationZ((i * Math.PI) / 2));
        }
        sails.add(sk.build());
        sails.position.set(-3.6 + 1.05, 5.0, 3.4);
        sails.rotation.y = Math.PI / 2;
        group.add(sails);
        spin = sails;
      }
      height = tier >= 1 ? 7.5 : 5;
      break;
    }

    case Building.GoldMine:
    case Building.IronMine: {
      const gold = b === Building.GoldMine;
      // a rocky outcrop: a big crag and broken boulders round the adit
      const grey = pbr("rock_face", { tint: gold ? "#a59a88" : "#8f8e8a" });
      kit.add(cragGeo(gold ? 2 : 5, 3.2, 3.0, 3.0), grey, { x: -1.6, y: 0.3, z: 0, ry: 0.7 });
      kit.add(cragGeo(gold ? 12 : 15, 1.9, 1.7, 1.7), grey, { x: -0.7, y: 0.1, z: -2.2, ry: 2.1 });
      kit.add(cragGeo(gold ? 22 : 25, 1.7, 1.4, 1.6), grey, { x: -0.5, y: 0.05, z: 2.2, ry: 4.0 });
      for (let i = 0; i < 6; i++) kit.add(cragGeo(40 + i + (gold ? 0 : 9), 0.35 + r() * 0.4, 0.25 + r() * 0.3, 0.35 + r() * 0.4), grey, { x: -3.2 + r() * 2.4, y: 0, z: -3 + r() * 6, ry: r() * 6 });
      kit.add(box(1.4, 2.0, 1.6, 1), MAT.darkness(), { x: 1.4, y: 1.0, z: 0 });
      for (const z of [-0.95, 0.95]) kit.add(box(0.26, 2.4, 0.26, 1), MAT.darkWood(), { x: 2.1, y: 1.2, z });
      kit.add(box(0.32, 0.3, 2.4, 1.5), MAT.darkWood(), { x: 2.1, y: 2.45, z: 0 });
      if (tier >= 1) kit.add(box(0.4, 0.5, 2.8, 2), MAT.stone(), { x: 2.15, y: 2.8, z: 0 });
      for (const z of [-0.45, 0.45]) kit.add(box(4.2, 0.07, 0.08, 1), MAT.iron(), { x: 4.0, y: 0.05, z });
      for (let i = 0; i < 6; i++) kit.add(box(0.15, 0.06, 1.2, 1), MAT.darkWood(), { x: 2.3 + i * 0.7, y: 0.03, z: 0 });
      // ore cart
      kit.add(box(1.1, 0.6, 0.85, 1), MAT.wood(), { x: 4.4, y: 0.6, z: 0 });
      for (const [x, z] of [[4.05, -0.45], [4.75, -0.45], [4.05, 0.45], [4.75, 0.45]]) kit.add(cylinder(0.2, 0.2, 0.08, 10, 1), MAT.iron(), { x, y: 0.22, z, rx: Math.PI / 2 });
      const ore = gold ? MAT.gold() : MAT.iron();
      for (let i = 0; i < 7; i++) kit.add(new THREE.IcosahedronGeometry(0.17, 0), ore, { x: 4.2 + r() * 0.5, y: 0.95 + r() * 0.12, z: -0.25 + r() * 0.5 });
      if (gold) {
        for (let i = 0; i < 4; i++) kit.add(new THREE.IcosahedronGeometry(0.22, 0), ore, { x: 1.9 + r(), y: 0.15, z: -2.3 + r() });
        hall(kit, { w: 2.4, d: 3, wallH: 2.1, roofH: 1.5, walls: MAT.wood(), roof: tier ? MAT.tiles() : MAT.thatch(), timber: false, windows: 1 }, { x: -1.3, z: -3.6, ry: 0.3 });
      } else {
        // smelting furnace with a glowing mouth and smoke
        kit.add(cylinder(0.9, 1.3, 3.2, 12, 2), MAT.stone(), { x: -0.6, y: 1.6, z: -3.6 });
        kit.add(cylinder(0.45, 0.55, 2.2, 10, 2), MAT.stone(), { x: -0.6, y: 4.3, z: -3.6 });
        kit.add(box(0.6, 0.6, 0.2, 1), MAT.glow(), { x: -0.6, y: 0.7, z: -2.4 });
        smoke.push(new THREE.Vector3(-0.6, 5.6, -3.6));
        for (let i = 0; i < 6; i++) kit.add(box(0.6, 0.18, 0.28, 1), MAT.iron(), { x: 1.2 + (i % 3) * 0.32, y: 0.09 + Math.floor(i / 3) * 0.18, z: -3.2 });
      }
      height = 5;
      break;
    }

    case Building.Storage: {
      const t0 = tier === 0;
      hall(kit, { w: 4.6, d: 5.6, wallH: t0 ? 2.8 : 3.6, roofH: 2.2, walls: t0 ? MAT.wood() : MAT.stone(), roof: t0 ? MAT.thatch() : MAT.tiles(), base: { h: 0.4, mat: MAT.stone() }, timber: t0, windows: 1 });
      for (let i = 0; i < 5; i++) crate(kit, { x: 3.2 + (i % 2) * 0.85, z: -2.2 + i * 0.95, ry: r() * 0.5 }, 0.75);
      crate(kit, { x: 3.4, y: 0.75, z: -1.7, ry: 0.3 }, 0.7);
      for (let i = 0; i < 4; i++) barrel(kit, { x: -3.1, z: -1.6 + i * 0.75 });
      kit.add(cylinder(0.04, 0.04, 2.2, 6, 1), MAT.darkWood(), { x: 2.6, y: 2.3, z: 2.6, rz: 0.9 });
      height = 6;
      break;
    }

    case Building.Tower: {
      if (tier === 0) {
        // wooden watchtower on four log legs, braced, with a thatched cap
        for (const [x, z] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) kit.add(cylinder(0.14, 0.18, 7, 8, 1.5), MAT.darkWood(), { x, y: 3.5, z });
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 2;
          for (const y of [2.2, 4.6]) {
            const brace = new THREE.Matrix4().makeRotationY(a);
            kit.add(box(2.4, 0.12, 0.12, 1), MAT.wood(), { z: 1.1, y, rz: 0.75 }, brace);
          }
        }
        kit.add(box(3, 0.22, 3, 1.5), MAT.wood(), { y: 7 });
        for (const [x, z, ry] of [[0, 1.45, 0], [0, -1.45, 0], [1.45, 0, Math.PI / 2], [-1.45, 0, Math.PI / 2]]) kit.add(box(3, 0.9, 0.1, 1.5), MAT.wood(), { x, y: 7.55, z, ry });
        for (const [x, z] of [[-1.35, -1.35], [1.35, -1.35], [-1.35, 1.35], [1.35, 1.35]]) kit.add(cylinder(0.08, 0.08, 2.2, 6, 1), MAT.darkWood(), { x, y: 8.1, z });
        kit.add(cone(2.3, 1.8, 4, 2), MAT.thatch(), { y: 10.0, ry: Math.PI / 4 });
        height = 11;
      } else {
        roundTower(kit, 1.9, tier === 1 ? 9 : 11.5, MAT.stone(), null, {});
        kit.add(cylinder(2.15, 2.15, 0.35, 18, 2), MAT.stone(), { y: (tier === 1 ? 9 : 11.5) - 0.2 });
        for (let i = 0; i < 4; i++) kit.add(box(0.06, 1, 0.3, 1), MAT.darkness(), { x: Math.cos(i * 1.6) * 1.95, y: 4 + i * 1.3, z: Math.sin(i * 1.6) * 1.95, ry: -i * 1.6 });
        if (tier === 2) addFlag(group, style, 0, 12.1, 0, 2.6, 0.8);
        height = tier === 1 ? 11 : 14;
      }
      break;
    }

    default:
      break;
  }

  group.add(kit.build());
  return { group, smoke, height, spin };
}

// ------------------------------------------------------------------ the wall ring

export class WallRing {
  readonly group = new THREE.Group();
  readonly segments: THREE.Group[] = [];
  private rubble: THREE.Group[] = [];

  constructor(radius: number, level: number, segments: number, seed = 1) {
    const stone = level >= 3;
    const r = rand(seed * 13 + level);
    for (let s = 0; s < segments; s++) {
      const a0 = (s / segments) * Math.PI * 2;
      const a1 = ((s + 1) / segments) * Math.PI * 2;
      const kit = new Kit();
      if (!stone) {
        // palisade: sharpened logs, a walkway and a gate on the southern and eastern roads
        const n = Math.round(((a1 - a0) * radius) / 0.36);
        for (let i = 0; i < n; i++) {
          const a = a0 + ((i + 0.5) / n) * (a1 - a0);
          const h = 3.0 + r() * 0.5;
          const x = Math.cos(a) * radius;
          const z = Math.sin(a) * radius;
          kit.add(cylinder(0.17, 0.19, h, 7, 1.2), MAT.logs(), { x, y: h / 2 - 0.2, z, rx: (r() - 0.5) * 0.06, rz: (r() - 0.5) * 0.06, ry: r() * 6 });
          kit.add(cone(0.17, 0.45, 7, 1), MAT.logs(), { x, y: h + 0.02, z });
        }
        const mid = (a0 + a1) / 2;
        for (const y of [0.9, 2.1]) {
          const len = (a1 - a0) * radius;
          kit.add(box(len, 0.12, 0.1, 2), MAT.wood(), { x: Math.cos(mid) * (radius - 0.25), y, z: Math.sin(mid) * (radius - 0.25), ry: -mid + Math.PI / 2 });
        }
      } else {
        // stone curtain wall: straight courses along the arc, with merlons
        const pieces = 4;
        for (let i = 0; i < pieces; i++) {
          const a = a0 + ((i + 0.5) / pieces) * (a1 - a0);
          const len = ((a1 - a0) / pieces) * radius + 0.1;
          const at = { x: Math.cos(a) * radius, z: Math.sin(a) * radius, ry: -a + Math.PI / 2 };
          kit.add(box(len, 3.4, 1.3, 2.4), MAT.stone(), { ...at, y: 1.7 });
          for (let m = 0; m < 3; m++) {
            const off = (m - 1) * (len / 3);
            kit.add(box(0.55, 0.6, 0.45, 1.5), MAT.stone(), {
              x: at.x + Math.cos(a + Math.PI / 2) * off + Math.cos(a) * 0.45, y: 3.7,
              z: at.z + Math.sin(a + Math.PI / 2) * off + Math.sin(a) * 0.45, ry: at.ry,
            });
          }
        }
      }
      // posts/towers at the joints
      const jx = Math.cos(a0) * radius;
      const jz = Math.sin(a0) * radius;
      if (stone) roundTower(kit, 1.3, 4.6, MAT.stone(), level >= 6 ? MAT.tiles() : null, { x: jx, z: jz });
      else {
        kit.add(box(1.6, 0.18, 1.6, 1.5), MAT.wood(), { x: jx, y: 3.4, z: jz, ry: -a0 });
        for (const [dx, dz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
          kit.add(cylinder(0.12, 0.12, 4.6, 6, 1), MAT.darkWood(), { x: jx + dx, y: 2.3, z: jz + dz });
        }
        kit.add(cone(1.4, 1.2, 4, 2), MAT.thatch(), { x: jx, y: 5.2, z: jz, ry: Math.PI / 4 - a0 });
      }
      const g = kit.build();
      this.segments.push(g);
      this.group.add(g);

      const rg = rubbleModel(2.6, s * 17 + seed, stone ? "stone" : "wood");
      rg.position.set(Math.cos((a0 + a1) / 2) * radius, 0, Math.sin((a0 + a1) / 2) * radius);
      rg.visible = false;
      this.rubble.push(rg);
      this.group.add(rg);
    }
  }

  breach(seg: number) {
    if (this.segments[seg]) this.segments[seg].visible = false;
    if (this.rubble[seg]) this.rubble[seg].visible = true;
  }
}

// ------------------------------------------------------------------ rubble

export function rubbleModel(radius: number, seed: number, kind: "stone" | "wood" = "stone"): THREE.Group {
  const r = rand(seed * 97 + 5);
  const kit = new Kit();
  const stone = kind === "stone" ? MAT.stone() : MAT.plasterStone();
  kit.add(rockGeo(seed, 1), MAT.rock(), { y: -0.2, sx: radius * 0.9, sy: 0.7, sz: radius * 0.8 });
  const n = Math.round(radius * 9);
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * radius;
    const s = 0.25 + r() * 0.6;
    kit.add(box(s * 1.4, s * 0.8, s, 1.5), stone, { x: Math.cos(a) * d, y: 0.2 + r() * 0.5, z: Math.sin(a) * d, rx: r() * 3, ry: r() * 3, rz: r() * 3 });
  }
  for (let i = 0; i < Math.round(radius * 2.5); i++) {
    const a = r() * Math.PI * 2;
    const d = r() * radius * 0.8;
    kit.add(box(0.2, 0.2, 1.5 + r() * 2.5, 1.5), MAT.charred(), { x: Math.cos(a) * d, y: 0.45, z: Math.sin(a) * d, ry: r() * 3, rx: (r() - 0.5) * 0.8 });
  }
  return kit.build();
}

// ------------------------------------------------------------------ the village (scenery around the player's buildings)

/** A villager's cottage: timber and thatch in a young colony, stone and tiles once the town hall grows. */
export function cottageModel(seed: number, tier: 0 | 1 | 2): THREE.Group {
  const r = rand(seed * 53 + 11);
  const kit = new Kit();
  const w = 3.2 + r() * 1.2;
  const d = 4.2 + r() * 1.8;
  const stone = tier >= 1 && r() > 0.25;
  hall(kit, {
    w, d, wallH: 2.3 + r() * 0.5, roofH: 1.9 + r() * 0.6,
    walls: stone ? MAT.stone() : MAT.plasterStone(), roof: tier >= 1 && r() > 0.4 ? MAT.tiles() : MAT.thatch(),
    base: { h: 0.35, mat: MAT.stone() }, timber: !stone, windows: 1 + Math.round(r()),
  });
  // chimney, woodpile, a lean-to or garden fence
  kit.add(box(0.55, 1.4, 0.55, 1.5), MAT.stone(), { x: -w * 0.25, y: 3.6 + r() * 0.4, z: -d * 0.3 });
  for (let i = 0; i < 6; i++) kit.add(cylinder(0.09, 0.09, 1.1, 6, 1), MAT.logs(), { x: w / 2 + 0.45, y: 0.12 + (i % 3) * 0.18, z: -d * 0.3 + Math.floor(i / 3) * 0.2, rx: Math.PI / 2 });
  if (r() > 0.5) fence(kit, [[w / 2 + 0.4, d * 0.1], [w / 2 + 2.6, d * 0.1], [w / 2 + 2.6, d / 2 + 1.4], [-w / 2, d / 2 + 1.4]], 0.8);
  else barrel(kit, { x: w / 2 + 0.5, z: d * 0.35 });
  const g = kit.build();
  g.userData.smoke = new THREE.Vector3(-w * 0.25, 4.5, -d * 0.3);
  return g;
}

/** The village well: a round stone wall, a little roof and a bucket. */
export function wellModel(): THREE.Group {
  const kit = new Kit();
  kit.add(cylinder(0.9, 0.95, 0.85, 16, 1.5), MAT.stone(), { y: 0.42 });
  kit.add(cylinder(0.72, 0.72, 0.05, 16, 1), MAT.darkness(), { y: 0.84 });
  for (const x of [-0.8, 0.8]) kit.add(box(0.14, 1.7, 0.14, 1), MAT.darkWood(), { x, y: 1.6 });
  kit.add(cylinder(0.08, 0.08, 1.7, 8, 1), MAT.wood(), { y: 2.05, rz: Math.PI / 2 });
  kit.add(gable(1.9, 0.7, 1.3, 2), MAT.darkWood(), { y: 2.45 });
  for (const s of [-1, 1]) kit.add(box(1.1, 0.08, 1.5, 1.5), MAT.thatch(), { x: s * 0.47, y: 2.8, rz: -s * 0.64 });
  kit.add(cylinder(0.16, 0.13, 0.25, 10, 1), MAT.wood(), { x: 0.3, y: 1.25 });
  return kit.build();
}

/** A market stall with a striped awning in the house colour and goods on the counter. */
export function stallModel(seed: number, color: string): THREE.Group {
  const r = rand(seed * 29 + 3);
  const kit = new Kit();
  for (const [x, z] of [[-1, -0.7], [1, -0.7], [-1, 0.7], [1, 0.7]]) kit.add(box(0.1, 2.2, 0.1, 1), MAT.darkWood(), { x, y: 1.1, z });
  kit.add(box(2.2, 0.08, 1.4, 1), MAT.wood(), { y: 0.9 });
  kit.add(box(2.2, 0.85, 0.06, 1), MAT.wood(), { y: 0.45, z: 0.68 });
  const cloth = plain(color, 0.9);
  const pale = plain("#e8dfc8", 0.9);
  for (let i = 0; i < 5; i++) kit.add(box(0.46, 0.04, 1.7, 1), i % 2 ? pale : cloth, { x: -0.92 + i * 0.46, y: 2.25, z: 0.05, rx: -0.22 });
  const goods = [plain("#b8452f", 0.7), plain("#d9a640", 0.7), plain("#6e8a3a", 0.8), MAT.wood()];
  for (let i = 0; i < 9; i++) kit.add(new THREE.SphereGeometry(0.11, 8, 6), goods[Math.floor(r() * goods.length)], { x: -0.8 + (i % 5) * 0.38, y: 1.02, z: -0.35 + Math.floor(i / 5) * 0.4 });
  crate(kit, { x: 1.4, z: 0.3, ry: 0.3 }, 0.6);
  barrel(kit, { x: -1.45, z: -0.2 });
  return kit.build();
}

/** A staked-out plot for a building not yet built: levelled earth, corner stakes and rope, a pile of materials. */
export function plotModel(radius: number): THREE.Group {
  const kit = new Kit();
  const s = radius * 1.25;
  kit.add(box(s * 2, 0.08, s * 2, 3), MAT.dirt(), { y: 0.04 });
  for (const [x, z] of [[-s, -s], [s, -s], [s, s], [-s, s]]) kit.add(cylinder(0.06, 0.07, 0.9, 6, 1), MAT.wood(), { x, y: 0.45, z });
  for (const [x, z, ry] of [[0, -s, 0], [s, 0, Math.PI / 2], [0, s, 0], [-s, 0, Math.PI / 2]]) kit.add(box(s * 2, 0.025, 0.025, 1), MAT.rope(), { x, y: 0.75, z, ry });
  for (let i = 0; i < 5; i++) kit.add(box(2.2, 0.16, 0.24, 2), MAT.wood(), { x: -s * 0.4, y: 0.16 + i * 0.16, z: s * 0.5 + (i % 2) * 0.05 });
  for (let i = 0; i < 6; i++) kit.add(box(0.5, 0.32, 0.36, 1.5), MAT.stone(), { x: s * 0.45 + (i % 3) * 0.52, y: 0.24 + Math.floor(i / 3) * 0.32, z: -s * 0.4 });
  return kit.build();
}

/** Scaffolding round a building that is being built or upgraded: poles, ledgers, planks and a hoist. */
export function scaffoldModel(radius: number, height: number): THREE.Group {
  const kit = new Kit();
  const s = radius + 0.6;
  const levels = Math.max(2, Math.round(height / 2.2));
  const posts = Math.max(3, Math.round((s * 2) / 2.4));
  for (let side = 0; side < 4; side++) {
    const m = new THREE.Matrix4().makeRotationY((side * Math.PI) / 2);
    for (let i = 0; i <= posts; i++) {
      const x = -s + (2 * s * i) / posts;
      kit.add(cylinder(0.06, 0.07, height + 1, 6, 1), MAT.logs(), { x, y: (height + 1) / 2, z: s }, m);
    }
    for (let l = 1; l <= levels; l++) {
      const y = (l * height) / levels;
      kit.add(box(2 * s + 0.3, 0.09, 0.09, 2), MAT.logs(), { y, z: s }, m);
      kit.add(box(2 * s, 0.05, 0.5, 2), MAT.wood(), { y: y + 0.07, z: s - 0.28 }, m);
    }
    // a diagonal brace on each face
    kit.add(box(0.07, Math.hypot(2 * s, height) * 0.98, 0.07, 1), MAT.logs(), { y: height / 2, z: s + 0.06, rz: Math.atan2(2 * s, height) }, m);
  }
  // a hoist arm on top
  kit.add(box(0.12, 0.12, 3, 1), MAT.darkWood(), { x: s, y: height + 0.9, z: s - 1.2 });
  kit.add(box(0.02, 2.2, 0.02, 1), MAT.rope(), { x: s, y: height - 0.2, z: s + 0.2 });
  kit.add(box(0.4, 0.3, 0.4, 1), MAT.wood(), { x: s, y: height - 1.4, z: s + 0.2 });
  return kit.build();
}
