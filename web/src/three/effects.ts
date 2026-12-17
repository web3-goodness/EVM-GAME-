// Battle effects: smoke, fire, sparks and dust (GPU point sprites), arrows and catapult boulders in flight.

import * as THREE from "three";
import { MAT } from "./kit";

function spriteTexture(kind: "puff" | "glow"): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  if (kind === "glow") {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.35, "rgba(255,255,255,0.55)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  } else {
    // soft, lumpy smoke puff
    for (let i = 0; i < 14; i++) {
      const x = 18 + Math.random() * 28;
      const y = 18 + Math.random() * 28;
      const r = 10 + Math.random() * 14;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, "rgba(255,255,255,0.32)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface P {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number; life: number;
  s0: number; s1: number;
  r: number; g: number; b: number;
  a0: number; a1: number;
  drag: number; grav: number;
}

class Particles {
  readonly points: THREE.Points;
  private list: P[] = [];
  private pos: Float32Array;
  private size: Float32Array;
  private col: Float32Array;
  readonly mat: THREE.ShaderMaterial;

  constructor(private cap: number, additive: boolean) {
    this.pos = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    this.col = new Float32Array(cap * 4);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aColor", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: spriteTexture(additive ? "glow" : "puff") }, uScale: { value: 800 } },
      vertexShader: `
        attribute float aSize; attribute vec4 aColor; varying vec4 vColor; uniform float uScale;
        void main() {
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map; varying vec4 vColor;
        void main() {
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vColor.rgb * t.rgb, vColor.a * t.a);
          if (gl_FragColor.a < 0.004) discard;
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  emit(p: Omit<P, "age">) {
    if (this.list.length >= this.cap) this.list.shift();
    this.list.push({ ...p, age: 0 });
  }

  update(dt: number) {
    const alive: P[] = [];
    for (const p of this.list) {
      p.age += dt;
      if (p.age >= p.life) continue;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d;
      p.vz *= d;
      p.vy = p.vy * d - p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      alive.push(p);
    }
    this.list = alive;
    const n = alive.length;
    for (let i = 0; i < n; i++) {
      const p = alive[i];
      const k = p.age / p.life;
      this.pos[i * 3] = p.x;
      this.pos[i * 3 + 1] = p.y;
      this.pos[i * 3 + 2] = p.z;
      this.size[i] = p.s0 + (p.s1 - p.s0) * k;
      this.col[i * 4] = p.r;
      this.col[i * 4 + 1] = p.g;
      this.col[i * 4 + 2] = p.b;
      const fadeIn = Math.min(1, p.age / 0.15);
      this.col[i * 4 + 3] = (p.a0 + (p.a1 - p.a0) * k) * fadeIn;
    }
    const geo = this.points.geometry;
    geo.setDrawRange(0, n);
    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Effects {
  readonly group = new THREE.Group();
  private smoke: Particles;
  private glow: Particles;

  constructor(private density = 1) {
    this.smoke = new Particles(Math.round(1600 * density) + 200, false);
    this.glow = new Particles(Math.round(1200 * density) + 200, true);
    this.group.add(this.smoke.points, this.glow.points);
  }

  setViewport(heightPx: number, fovDeg: number) {
    const s = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
    this.smoke.mat.uniforms.uScale.value = s;
    this.glow.mat.uniforms.uScale.value = s;
  }

  update(dt: number) {
    this.smoke.update(dt);
    this.glow.update(dt);
  }

  /** chimney or damage smoke */
  smokePuff(v: THREE.Vector3, dark = 0, scale = 1) {
    if (Math.random() > this.density) return;
    const c = 0.55 - dark * 0.4;
    this.smoke.emit({
      x: v.x + rnd(-0.2, 0.2), y: v.y, z: v.z + rnd(-0.2, 0.2), vx: rnd(-0.2, 0.2) + 0.35, vy: rnd(0.8, 1.4), vz: rnd(-0.2, 0.2) + 0.2,
      life: rnd(3, 5.5), s0: 0.8 * scale, s1: 4.2 * scale, r: c, g: c * 0.97, b: c * 0.95, a0: 0.42, a1: 0, drag: 0.4, grav: -0.05,
    });
  }

  fire(v: THREE.Vector3, scale = 1) {
    if (Math.random() > this.density) return;
    this.glow.emit({
      x: v.x + rnd(-0.6, 0.6) * scale, y: v.y + rnd(0, 0.4), z: v.z + rnd(-0.6, 0.6) * scale, vx: rnd(-0.2, 0.2), vy: rnd(1.2, 2.4), vz: rnd(-0.2, 0.2),
      life: rnd(0.5, 1.0), s0: 1.3 * scale, s1: 0.3 * scale, r: 1.0, g: rnd(0.35, 0.55), b: 0.08, a0: 0.9, a1: 0, drag: 1, grav: -0.5,
    });
  }

  sparks(v: THREE.Vector3, n = 6) {
    for (let i = 0; i < n; i++) {
      this.glow.emit({
        x: v.x, y: v.y, z: v.z, vx: rnd(-2.5, 2.5), vy: rnd(1, 3.5), vz: rnd(-2.5, 2.5),
        life: rnd(0.2, 0.45), s0: 0.18, s1: 0.05, r: 1, g: 0.8, b: 0.45, a0: 1, a1: 0, drag: 2, grav: 9,
      });
    }
  }

  /** a few dark drops from a cut, thrown along `dir` and falling (kept restrained) */
  blood(v: THREE.Vector3, dir: THREE.Vector3, n = 6) {
    for (let i = 0; i < n; i++) {
      const sp = rnd(1.2, 3.2);
      const dark = rnd(0.42, 0.62);
      this.smoke.emit({
        x: v.x, y: v.y, z: v.z, vx: dir.x * sp + rnd(-0.7, 0.7), vy: rnd(0.4, 2.2), vz: dir.z * sp + rnd(-0.7, 0.7),
        life: rnd(0.45, 0.85), s0: rnd(0.07, 0.13), s1: 0.04, r: dark, g: 0.015, b: 0.02, a0: 1, a1: 0.7, drag: 1.2, grav: 9.5,
      });
    }
  }

  /** sweat flicked off a hard-working fighter */
  sweat(v: THREE.Vector3, n = 4) {
    for (let i = 0; i < n; i++) {
      this.glow.emit({
        x: v.x + rnd(-0.06, 0.06), y: v.y, z: v.z + rnd(-0.06, 0.06), vx: rnd(-1.2, 1.2), vy: rnd(0.6, 1.8), vz: rnd(-1.2, 1.2),
        life: rnd(0.3, 0.55), s0: 0.04, s1: 0.015, r: 0.55, g: 0.6, b: 0.65, a0: 0.55, a1: 0, drag: 1, grav: 9,
      });
    }
  }

  /** a body hitting the floor: a low, short puff */
  fallDust(v: THREE.Vector3) {
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      this.smoke.emit({
        x: v.x + Math.cos(a) * 0.3, y: v.y + 0.05, z: v.z + Math.sin(a) * 0.3, vx: Math.cos(a) * rnd(0.6, 1.4), vy: rnd(0.1, 0.45), vz: Math.sin(a) * rnd(0.6, 1.4),
        life: rnd(0.8, 1.4), s0: 0.35, s1: rnd(1.1, 1.6), r: 0.6, g: 0.53, b: 0.43, a0: 0.32, a1: 0, drag: 2.2, grav: -0.02,
      });
    }
  }

  dust(v: THREE.Vector3, big = false) {
    const n = big ? 14 : 2;
    for (let i = 0; i < n; i++) {
      this.smoke.emit({
        x: v.x + rnd(-0.4, 0.4), y: v.y + 0.1, z: v.z + rnd(-0.4, 0.4), vx: rnd(-1, 1) * (big ? 2.5 : 0.6), vy: rnd(0.2, big ? 2.2 : 0.6), vz: rnd(-1, 1) * (big ? 2.5 : 0.6),
        life: rnd(1, big ? 2.6 : 1.4), s0: big ? 1.4 : 0.5, s1: big ? 5 : 1.6, r: 0.62, g: 0.55, b: 0.45, a0: big ? 0.55 : 0.3, a1: 0, drag: 1.5, grav: -0.02,
      });
    }
  }

  /** a building collapsing: a burst of dust, smoke and embers */
  collapse(v: THREE.Vector3, r: number) {
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * r;
      this.dust(new THREE.Vector3(v.x + Math.cos(a) * d, v.y, v.z + Math.sin(a) * d), i % 4 === 0);
    }
    for (let i = 0; i < 20; i++) this.fire(new THREE.Vector3(v.x + rnd(-r, r) * 0.6, v.y + 0.5, v.z + rnd(-r, r) * 0.6), 1.4);
    this.sparks(new THREE.Vector3(v.x, v.y + 2, v.z), 24);
  }
}

// ------------------------------------------------------------------ projectiles

const ARROW_GEO = (() => {
  const shaft = new THREE.CylinderGeometry(0.012, 0.012, 0.8, 5).rotateX(Math.PI / 2);
  return shaft;
})();
const ARROW_MAT = new THREE.MeshStandardMaterial({ color: "#6d5a40", roughness: 0.8 });
const BOULDER_GEO = new THREE.IcosahedronGeometry(0.32, 1);

export interface FlyingThing {
  id: number;
  kind: "arrow" | "boulder";
  from: THREE.Vector3;
  to: THREE.Vector3;
  t0: number;
  t1: number;
}

export class ProjectileLayer {
  readonly group = new THREE.Group();
  private live = new Map<number, THREE.Mesh>();
  private pool: Record<"arrow" | "boulder", THREE.Mesh[]> = { arrow: [], boulder: [] };

  private take(kind: "arrow" | "boulder"): THREE.Mesh {
    const m = this.pool[kind].pop() ?? new THREE.Mesh(kind === "arrow" ? ARROW_GEO : BOULDER_GEO, kind === "arrow" ? ARROW_MAT : MAT.rock());
    m.castShadow = kind === "boulder";
    m.userData.kind = kind;
    this.group.add(m);
    return m;
  }

  /** Place every projectile at time `now` (in ticks, fractional). */
  sync(things: FlyingThing[], now: number) {
    const seen = new Set<number>();
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    for (const f of things) {
      seen.add(f.id);
      let m = this.live.get(f.id);
      if (!m) {
        m = this.take(f.kind);
        this.live.set(f.id, m);
      }
      const k = Math.min(1, Math.max(0, (now - f.t0) / Math.max(0.001, f.t1 - f.t0)));
      const dist = f.from.distanceTo(f.to);
      const arc = (f.kind === "boulder" ? 0.35 : 0.14) * dist;
      const at = (t: number, out: THREE.Vector3) => out.lerpVectors(f.from, f.to, t).setY(f.from.y + (f.to.y - f.from.y) * t + Math.sin(Math.PI * t) * arc);
      at(k, p);
      at(Math.min(1, k + 0.02), q);
      m.position.copy(p);
      if (f.kind === "arrow") m.lookAt(q);
      else m.rotation.x += 0.1;
    }
    for (const [id, m] of this.live) {
      if (seen.has(id)) continue;
      this.live.delete(id);
      this.group.remove(m);
      this.pool[m.userData.kind as "arrow" | "boulder"].push(m);
    }
  }
}
