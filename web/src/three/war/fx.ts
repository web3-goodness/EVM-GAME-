// Battle effects for the Modern Warfare view: smoke and fire particles, bullet tracers, rockets and shells in
// flight, muzzle flashes, explosions and craters. All pooled, a handful of draw calls however busy the battle.

import * as THREE from "three";

function softTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.65)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function craterTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, "rgba(20,16,12,0.95)");
  grad.addColorStop(0.45, "rgba(45,36,28,0.75)");
  grad.addColorStop(0.75, "rgba(70,58,44,0.35)");
  grad.addColorStop(1, "rgba(70,58,44,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  // a few scattered clods
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 30 + Math.random() * 30;
    g.fillStyle = `rgba(40,32,24,${0.2 + Math.random() * 0.4})`;
    g.beginPath();
    g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 1 + Math.random() * 3, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface P {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  grow: number;
  r: number;
  g: number;
  b: number;
  a: number;
  drag: number;
  lift: number;
}

/** a pool of camera-facing soft particles, one draw call */
class Particles {
  readonly points: THREE.Points;
  private list: P[] = [];
  private pos: Float32Array;
  private col: Float32Array;
  private siz: Float32Array;
  private geo = new THREE.BufferGeometry();
  readonly mat: THREE.ShaderMaterial;

  constructor(
    private max: number,
    additive: boolean,
    tex: THREE.Texture,
  ) {
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.siz = new Float32Array(max);
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("color", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("size", new THREE.BufferAttribute(this.siz, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, scale: { value: 500 } },
      vertexShader: `
        attribute float size; attribute vec4 color; varying vec4 vColor; uniform float scale;
        void main() { vColor = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `
        uniform sampler2D map; varying vec4 vColor;
        void main() { vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vColor.rgb, vColor.a * t.a); if (gl_FragColor.a < 0.01) discard; }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  emit(p: Partial<P> & { x: number; y: number; z: number }) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, grow: 0, r: 1, g: 1, b: 1, a: 1, drag: 0.6, lift: 0, ...p });
  }

  update(dt: number) {
    const L = this.list;
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vz *= k;
      p.vy = p.vy * k + p.lift * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.05) {
        p.y = 0.05;
        p.vy = Math.abs(p.vy) * 0.2;
      }
      L[n++] = p;
      const t = p.age / p.life;
      const j = n - 1;
      this.pos[j * 3] = p.x;
      this.pos[j * 3 + 1] = p.y;
      this.pos[j * 3 + 2] = p.z;
      this.col[j * 4] = p.r;
      this.col[j * 4 + 1] = p.g;
      this.col[j * 4 + 2] = p.b;
      this.col[j * 4 + 3] = p.a * (t < 0.1 ? t / 0.1 : 1 - (t - 0.1) / 0.9);
      this.siz[j] = p.size + p.grow * p.age;
    }
    L.length = n;
    this.geo.setDrawRange(0, n);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }
  get count() {
    return this.list.length;
  }
}

interface Streak {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  age: number;
  life: number;
  len: number;
  r: number;
  g: number;
  b: number;
}

interface Flight {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  z1: number;
  t: number;
  dur: number;
  arc: number;
  kind: "rocket" | "shell";
}

export class WarFx {
  readonly group = new THREE.Group();
  private smoke: Particles;
  private glow: Particles;
  private lines: THREE.LineSegments;
  private lpos: Float32Array;
  private lcol: Float32Array;
  private streaks: Streak[] = [];
  private flights: Flight[] = [];
  private craters: THREE.InstancedMesh;
  private nextCrater = 0;
  private flash: THREE.PointLight;
  private flashT = 0;
  private dummy = new THREE.Object3D();
  private q: number;

  constructor(quality = 1) {
    this.q = quality;
    const soft = softTexture();
    this.smoke = new Particles(Math.round(2600 * quality), false, soft);
    this.glow = new Particles(Math.round(1400 * quality), true, soft);
    this.group.add(this.smoke.points, this.glow.points);
    const MAXL = 600;
    this.lpos = new Float32Array(MAXL * 6);
    this.lcol = new Float32Array(MAXL * 6);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(this.lpos, 3).setUsage(THREE.DynamicDrawUsage));
    lg.setAttribute("color", new THREE.BufferAttribute(this.lcol, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.lines.frustumCulled = false;
    this.group.add(this.lines);
    const cm = new THREE.MeshBasicMaterial({ map: craterTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.craters = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), cm, 160);
    this.craters.count = 0;
    this.craters.renderOrder = 1;
    this.group.add(this.craters);
    this.flash = new THREE.PointLight("#ffb070", 0, 60, 1.6);
    this.group.add(this.flash);
  }

  setScale(px: number) {
    this.smoke.mat.uniforms.scale.value = px;
    this.glow.mat.uniforms.scale.value = px;
  }

  /** a bullet or shell streak from a to b */
  tracer(ax: number, ay: number, az: number, bx: number, by: number, bz: number, kind: string) {
    const d = Math.hypot(bx - ax, bz - az);
    const fast = kind === "rifle" || kind === "mg";
    const col = kind === "rocket" ? [1, 0.6, 0.25] : kind === "cannon" ? [1, 0.85, 0.5] : kind === "autocannon" ? [1, 0.7, 0.35] : [1, 0.85, 0.55];
    this.streaks.push({ ax, ay, az, bx, by, bz, age: 0, life: Math.max(0.06, d / (fast ? 900 : 700)), len: fast ? 3 : 6, r: col[0], g: col[1], b: col[2] });
    if (this.streaks.length > 600) this.streaks.shift();
  }

  muzzle(x: number, y: number, z: number, dx: number, dz: number, big: boolean) {
    this.glow.emit({ x: x + dx * 0.3, y, z: z + dz * 0.3, life: big ? 0.12 : 0.06, size: big ? 2.6 : 0.6, r: 1, g: 0.8, b: 0.45, a: 1, drag: 0 });
    if (big) {
      for (let i = 0; i < 5 * this.q; i++)
        this.smoke.emit({ x, y, z, vx: dx * (3 + Math.random() * 4) + (Math.random() - 0.5) * 2, vy: Math.random() * 1.2, vz: dz * (3 + Math.random() * 4) + (Math.random() - 0.5) * 2, life: 1.6 + Math.random(), size: 1.4, grow: 1.6, r: 0.75, g: 0.72, b: 0.66, a: 0.55, drag: 1.6, lift: 0.4 });
      this.light(x, y, z, 4);
    }
  }

  rocket(x0: number, y0: number, z0: number, x1: number, z1: number) {
    this.flights.push({ x0, y0, z0, x1, z1, t: 0, dur: Math.max(0.2, Math.hypot(x1 - x0, z1 - z0) / 120), arc: 0.6, kind: "rocket" });
  }

  shell(x0: number, y0: number, z0: number, x1: number, z1: number, dur: number) {
    this.flights.push({ x0, y0, z0, x1, z1, t: 0, dur, arc: Math.min(90, Math.hypot(x1 - x0, z1 - z0) * 0.32), kind: "shell" });
  }

  /** an explosion: r in metres */
  boom(x: number, z: number, r: number, big: boolean) {
    const q = this.q;
    const n = Math.round((big ? 26 : r > 2.5 ? 14 : 6) * q);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = Math.random() * r * 1.8;
      this.glow.emit({ x, y: 0.4 + Math.random() * r * 0.4, z, vx: Math.cos(a) * s, vy: 2 + Math.random() * r * 1.4, vz: Math.sin(a) * s, life: 0.25 + Math.random() * 0.35, size: r * 0.9 + Math.random() * r * 0.6, grow: r * 1.5, r: 1, g: 0.55 + Math.random() * 0.25, b: 0.2, a: 0.95, drag: 3 });
    }
    for (let i = 0; i < n * 1.4; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = Math.random() * r * 1.2;
      const dark = 0.18 + Math.random() * 0.2;
      this.smoke.emit({ x, y: 0.5 + Math.random() * r * 0.5, z, vx: Math.cos(a) * s, vy: 1 + Math.random() * r * 0.9, vz: Math.sin(a) * s, life: 2.5 + Math.random() * 3, size: r * 0.8, grow: r * 0.55, r: dark + 0.12, g: dark + 0.09, b: dark + 0.06, a: 0.75, drag: 1.4, lift: 0.5 });
    }
    // dirt thrown up
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.emit({ x, y: 0.3, z, vx: Math.cos(a) * r * 2.2, vy: 4 + Math.random() * r * 2.5, vz: Math.sin(a) * r * 2.2, life: 0.9 + Math.random() * 0.6, size: 0.5 + Math.random() * 0.6, grow: 0.4, r: 0.32, g: 0.26, b: 0.19, a: 0.9, drag: 0.4, lift: -14 });
    }
    if (r >= 2) this.crater(x, z, r * (big ? 1.5 : 1.1));
    this.light(x, 2, z, big ? 9 : r > 2.5 ? 5 : 2);
  }

  /** a small puff where a bullet hits the ground */
  impact(x: number, z: number) {
    if (Math.random() > 0.5 * this.q + 0.2) return;
    this.smoke.emit({ x, y: 0.2, z, vy: 1.2, life: 0.6, size: 0.35, grow: 0.9, r: 0.55, g: 0.48, b: 0.38, a: 0.7, drag: 2 });
  }

  /** a column of smoke and fire from a wreck or a burning building, called every frame while it burns */
  burn(x: number, y: number, z: number, strength: number, dt: number) {
    if (Math.random() < dt * 9 * strength * this.q)
      this.smoke.emit({ x: x + (Math.random() - 0.5), y, z: z + (Math.random() - 0.5), vx: 0.6, vy: 1.5, vz: 0.3, life: 4 + Math.random() * 3, size: 1.4, grow: 1.3, r: 0.13, g: 0.12, b: 0.11, a: 0.7, drag: 0.3, lift: 0.8 });
    if (strength > 0.6 && Math.random() < dt * 14 * this.q)
      this.glow.emit({ x: x + (Math.random() - 0.5) * 0.8, y: y + 0.1, z: z + (Math.random() - 0.5) * 0.8, vy: 1.6, life: 0.45, size: 1.1, grow: -0.6, r: 1, g: 0.5, b: 0.15, a: 0.8, drag: 1 });
  }

  /** dust behind a moving vehicle */
  dust(x: number, z: number, speed: number, dt: number) {
    if (Math.random() < dt * speed * 0.35 * this.q)
      this.smoke.emit({ x: x + (Math.random() - 0.5) * 2, y: 0.3, z: z + (Math.random() - 0.5) * 2, vy: 0.5, life: 2 + Math.random(), size: 1.2, grow: 1.4, r: 0.55, g: 0.5, b: 0.42, a: 0.35, drag: 1, lift: 0.2 });
  }

  private crater(x: number, z: number, s: number) {
    const i = this.nextCrater++ % 160;
    this.dummy.position.set(x, 0.03 + (i % 7) * 0.002, z);
    this.dummy.rotation.set(0, Math.random() * Math.PI, 0);
    this.dummy.scale.set(s, 1, s);
    this.dummy.updateMatrix();
    this.craters.setMatrixAt(i, this.dummy.matrix);
    this.craters.count = Math.min(160, Math.max(this.craters.count, i + 1));
    this.craters.instanceMatrix.needsUpdate = true;
  }

  private light(x: number, y: number, z: number, power: number) {
    if (power < this.flash.intensity * 0.3 && this.flashT > 0) return;
    this.flash.position.set(x, y + 2, z);
    this.flash.intensity = power * 40;
    this.flashT = 0.12;
  }

  update(dt: number) {
    // flights
    const keep: Flight[] = [];
    for (const f of this.flights) {
      f.t += dt;
      const k = Math.min(1, f.t / f.dur);
      const x = f.x0 + (f.x1 - f.x0) * k;
      const z = f.z0 + (f.z1 - f.z0) * k;
      const y = f.y0 * (1 - k) + 4 * f.arc * k * (1 - k);
      if (f.kind === "rocket") {
        this.glow.emit({ x, y, z, life: 0.08, size: 0.7, r: 1, g: 0.7, b: 0.3, a: 1, drag: 0 });
        if (Math.random() < 0.8) this.smoke.emit({ x, y, z, vy: 0.3, life: 1.2, size: 0.5, grow: 0.9, r: 0.8, g: 0.78, b: 0.74, a: 0.5, drag: 1 });
      } else {
        this.glow.emit({ x, y, z, life: 0.05, size: 0.5, r: 1, g: 0.9, b: 0.7, a: 0.8, drag: 0 });
        if (Math.random() < 0.4) this.smoke.emit({ x, y, z, life: 0.8, size: 0.3, grow: 0.6, r: 0.7, g: 0.7, b: 0.7, a: 0.25, drag: 1 });
      }
      if (k < 1) keep.push(f);
    }
    this.flights = keep;
    // tracers: a short bright streak travelling along the path
    let n = 0;
    const out: Streak[] = [];
    for (const s of this.streaks) {
      s.age += dt;
      if (s.age >= s.life) continue;
      out.push(s);
      const t = s.age / s.life;
      const d = Math.hypot(s.bx - s.ax, s.by - s.ay, s.bz - s.az) || 1;
      const t0 = Math.max(0, t - s.len / d);
      const i = n * 6;
      this.lpos[i] = s.ax + (s.bx - s.ax) * t0;
      this.lpos[i + 1] = s.ay + (s.by - s.ay) * t0;
      this.lpos[i + 2] = s.az + (s.bz - s.az) * t0;
      this.lpos[i + 3] = s.ax + (s.bx - s.ax) * t;
      this.lpos[i + 4] = s.ay + (s.by - s.ay) * t;
      this.lpos[i + 5] = s.az + (s.bz - s.az) * t;
      this.lcol[i] = s.r * 0.3;
      this.lcol[i + 1] = s.g * 0.3;
      this.lcol[i + 2] = s.b * 0.3;
      this.lcol[i + 3] = s.r;
      this.lcol[i + 4] = s.g;
      this.lcol[i + 5] = s.b;
      if (++n >= 600) break;
    }
    this.streaks = out;
    this.lines.geometry.setDrawRange(0, n * 2);
    (this.lines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.lines.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    this.smoke.update(dt);
    this.glow.update(dt);
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.intensity *= Math.exp(-dt * 18);
      if (this.flashT <= 0) this.flash.intensity = 0;
    }
  }

  get particles() {
    return this.smoke.count + this.glow.count;
  }
}
