// The Royal Castle Arena: a round flagstone fighting floor inside a stone parapet, tiered stands hung with the two
// houses' banners, torches and braziers, and a castle curtain wall with towers beyond. The countryside, sky and sun
// come from the shared Environment (grassland).

import * as THREE from "three";
import { ARENA_R } from "../../game/duel";
import { box, cone, cylinder, flag, Kit, MAT, pbr, plain } from "../kit";

const FLOOR_R = ARENA_R + 2; // flagstones run a little past where fighters can go
const PARAPET_R = FLOOR_R + 0.6;

export interface ArenaTorch {
  at: THREE.Vector3;
  glow: THREE.Sprite;
  phase: number;
}

/** A soft radial glow (no real light: a torch's halo and the warm pool it casts cost almost nothing to draw). */
function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,190,120,1)");
  grad.addColorStop(0.35, "rgba(255,140,60,0.45)");
  grad.addColorStop(1, "rgba(255,120,40,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Arena {
  readonly group = new THREE.Group();
  readonly torches: ArenaTorch[] = [];

  private glowMat: THREE.SpriteMaterial;

  constructor(colors: [string, string], crests: [string | null, string | null]) {
    const glowTex = glowTexture();
    this.glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    const poolMat = new THREE.MeshBasicMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.32 });
    const floorMat = pbr("monastery_stone_floor", { tint: "#d8d2c6" });
    const ringMat = pbr("stone_floor", { tint: "#bdb5a6" });
    const stone = MAT.stone();

    // ---------------- the floor
    const floorGeo = new THREE.CircleGeometry(FLOOR_R, 96).rotateX(-Math.PI / 2);
    const uv = floorGeo.attributes.uv as THREE.BufferAttribute;
    const pos = floorGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 3, pos.getZ(i) / 3);
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.receiveShadow = true;
    floor.position.y = 0.01;
    this.group.add(floor);

    // a bronze circle inlaid in the floor, and the two starting marks
    const inlay = plain("#9a7840", 0.35, 1);
    const ring = new THREE.Mesh(new THREE.RingGeometry(5.4, 5.62, 128).rotateX(-Math.PI / 2), inlay);
    ring.position.y = 0.02;
    ring.receiveShadow = true;
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(ARENA_R - 0.15, ARENA_R + 0.05, 160).rotateX(-Math.PI / 2), inlay);
    ring2.position.y = 0.02;
    this.group.add(ring, ring2);
    for (const z of [-4.2, 4.2]) {
      const mark = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.68, 48).rotateX(-Math.PI / 2), inlay);
      mark.position.set(0, 0.022, z);
      this.group.add(mark);
    }
    // the outer paving ring under the parapet and stands
    const outerGeo = new THREE.RingGeometry(FLOOR_R, 34, 96, 2).rotateX(-Math.PI / 2);
    const ouv = outerGeo.attributes.uv as THREE.BufferAttribute;
    const op = outerGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < ouv.count; i++) ouv.setXY(i, op.getX(i) / 2.5, op.getZ(i) / 2.5);
    const outer = new THREE.Mesh(outerGeo, ringMat);
    outer.receiveShadow = true;
    outer.position.y = 0.008;
    this.group.add(outer);

    const kit = new Kit();

    // ---------------- parapet around the floor, with gaps at the two gates
    const segs = 40;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const gate = Math.abs(Math.sin(a)) < 0.09; // gaps facing ±z
      if (gate) continue;
      const len = ((Math.PI * 2 * PARAPET_R) / segs) * 1.02;
      const x = Math.sin(a) * PARAPET_R;
      const z = Math.cos(a) * PARAPET_R;
      kit.add(box(len, 1.05, 0.55, 1.6), stone, { x, y: 0.525, z, ry: a });
      kit.add(box(len + 0.06, 0.12, 0.7, 1.6), stone, { x, y: 1.1, z, ry: a });
    }

    // ---------------- tiered stands
    const tiers = 5;
    for (let t = 0; t < tiers; t++) {
      const r0 = PARAPET_R + 1.6 + t * 1.15;
      const h = 0.9 + t * 0.62;
      const n = 56 + t * 4;
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * Math.PI * 2;
        if (Math.abs(Math.sin(a)) < 0.16) continue; // the gateways
        const len = ((Math.PI * 2 * r0) / n) * 1.04;
        kit.add(box(len, h, 1.2, 1.6), stone, { x: Math.sin(a) * r0, y: h / 2, z: Math.cos(a) * r0, ry: a });
        // wooden benches on top
        kit.add(box(len, 0.08, 0.45, 1.2), MAT.wood(), { x: Math.sin(a) * (r0 + 0.15), y: h + 0.04, z: Math.cos(a) * (r0 + 0.15), ry: a });
      }
    }

    // ---------------- curtain wall and towers
    const WALL_R = PARAPET_R + 1.6 + tiers * 1.15 + 1.2;
    const wallH = 8.5;
    const wn = 48;
    for (let i = 0; i < wn; i++) {
      const a = ((i + 0.5) / wn) * Math.PI * 2;
      const len = ((Math.PI * 2 * WALL_R) / wn) * 1.03;
      const x = Math.sin(a) * WALL_R;
      const z = Math.cos(a) * WALL_R;
      const gate = Math.abs(Math.sin(a)) < 0.07;
      if (gate) {
        // gatehouse arch top
        kit.add(box(len, 3, 2.2, 2), stone, { x, y: wallH - 1.5, z, ry: a });
      } else {
        kit.add(box(len, wallH, 2.2, 2), stone, { x, y: wallH / 2, z, ry: a });
      }
      // crenellations
      for (const off of [-0.3, 0.3]) {
        const ox = Math.cos(a) * off * len;
        const oz = -Math.sin(a) * off * len;
        kit.add(box(len * 0.32, 0.9, 0.5, 1), stone, { x: x + ox + Math.sin(a) * 0.85, y: wallH + 0.45, z: z + oz + Math.cos(a) * 0.85, ry: a });
      }
    }
    // gate towers either side of each gate, and corner towers
    const towerAt = (a: number, r: number, h: number, rad: number) => {
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      kit.add(cylinder(rad, rad * 1.08, h, 20, 2.5), stone, { x, y: h / 2, z });
      for (let k = 0; k < 10; k++) {
        const b = (k / 10) * Math.PI * 2;
        kit.add(box(0.7, 0.9, 0.5, 1), stone, { x: x + Math.sin(b) * (rad - 0.1), y: h + 0.45, z: z + Math.cos(b) * (rad - 0.1), ry: b });
      }
      kit.add(cone(rad + 0.4, rad * 2.2, 20, 2.5), MAT.tiles(), { x, y: h + 0.9 + rad * 1.1, z });
    };
    for (const g of [0, Math.PI]) {
      towerAt(g - 0.2, WALL_R + 0.4, wallH + 3, 2.2);
      towerAt(g + 0.2, WALL_R + 0.4, wallH + 3, 2.2);
    }
    for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, (3 * Math.PI) / 4, (-3 * Math.PI) / 4]) towerAt(a, WALL_R + 0.6, wallH + 4.5, 2.8);
    // portcullis in each gate
    for (const g of [0, Math.PI]) {
      const z = Math.cos(g) * WALL_R;
      for (let k = -3; k <= 3; k++) kit.add(box(0.09, 5.6, 0.09, 1), MAT.iron(), { x: k * 0.5, y: 2.8, z: z - Math.sign(z) * 0.4 });
      for (let k = 0; k < 6; k++) kit.add(box(3.2, 0.09, 0.09, 1), MAT.iron(), { x: 0, y: 0.6 + k * 0.95, z: z - Math.sign(z) * 0.4 });
    }

    this.group.add(kit.build(true));

    // ---------------- banners: the two houses alternate around the stands; royal gold over the gates
    for (let i = 0; i < 16; i++) {
      const a = ((i + 0.5) / 16) * Math.PI * 2;
      if (Math.abs(Math.sin(a)) < 0.2) continue;
      const side = Math.cos(a) < 0 ? 0 : 1;
      const r = WALL_R - 1.25;
      const pole = new THREE.Mesh(cylinder(0.05, 0.05, 3.2, 8), MAT.darkWood());
      pole.position.set(Math.sin(a) * r, wallH + 1.6, Math.cos(a) * r);
      pole.castShadow = true;
      this.group.add(pole);
      const f = flag(colors[side], crests[side], 1.5, 2.2);
      f.position.set(Math.sin(a) * r, wallH + 2.0, Math.cos(a) * r);
      f.rotation.y = a + Math.PI / 2;
      this.group.add(f);
    }
    // long hanging banners on the inner face of the wall behind each fighter's gate
    for (const [g, side] of [[Math.PI, 0], [0, 1]] as const) {
      for (const off of [-0.32, 0.32]) {
        const a = g + off;
        const r = WALL_R - 1.15;
        const geo = new THREE.PlaneGeometry(1.8, 4.6, 6, 10);
        const m = flag(colors[side], crests[side], 1.8, 4.6);
        m.geometry.dispose();
        m.geometry = geo;
        m.position.set(Math.sin(a) * r, wallH - 2.6, Math.cos(a) * r);
        m.lookAt(0, wallH - 2.6, 0);
        this.group.add(m);
      }
    }

    // ---------------- torches on the parapet and braziers at the gates
    const torchMat = MAT.iron();
    const nT = 12;
    for (let i = 0; i < nT; i++) {
      const a = ((i + 0.5) / nT) * Math.PI * 2;
      const x = Math.sin(a) * (PARAPET_R + 0.05);
      const z = Math.cos(a) * (PARAPET_R + 0.05);
      const post = new THREE.Mesh(cylinder(0.05, 0.06, 1.3, 8), torchMat);
      post.position.set(x, 1.8, z);
      const cup = new THREE.Mesh(cylinder(0.16, 0.08, 0.22, 10), torchMat);
      cup.position.set(x, 2.5, z);
      this.group.add(post, cup);
      this.torches.push({ at: new THREE.Vector3(x, 2.65, z), phase: i * 1.7, glow: this.addGlow(x, 2.75, z, 1.5) });
      // warm light on the flagstones below
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(5, 5).rotateX(-Math.PI / 2), poolMat);
      pool.position.set(x * 0.93, 0.03, z * 0.93);
      this.group.add(pool);
    }
    for (const g of [0, Math.PI]) {
      for (const side of [-1, 1]) {
        const x = side * 1.9;
        const z = Math.cos(g) * (PARAPET_R + 0.3);
        const stand = new THREE.Mesh(cylinder(0.08, 0.18, 1.0, 10), torchMat);
        stand.position.set(x, 0.5, z);
        const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), torchMat);
        bowl.position.set(x, 1.15, z);
        this.group.add(stand, bowl);
        this.torches.push({ at: new THREE.Vector3(x, 1.25, z), phase: x + z, glow: this.addGlow(x, 1.45, z, 2.2) });
      }
    }
    // The arena is static: none of it casts a moving shadow, and its matrices never change.
    this.group.traverse((o) => {
      o.castShadow = false;
      o.matrixAutoUpdate = false;
      o.updateMatrix();
    });
  }

  private addGlow(x: number, y: number, z: number, size: number) {
    const s = new THREE.Sprite(this.glowMat.clone());
    s.position.set(x, y, z);
    s.scale.setScalar(size);
    this.group.add(s);
    return s;
  }

  update(time: number) {
    // flicker
    for (const t of this.torches) {
      const f = 0.85 + Math.sin(time * 11 + t.phase) * 0.09 + Math.sin(time * 23 + t.phase * 2) * 0.06;
      t.glow.material.opacity = f;
    }
  }
}
