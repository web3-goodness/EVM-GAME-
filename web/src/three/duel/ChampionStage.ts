// A small lit stage for looking at champions up close: the character preview (drag to turn, wheel or pinch to
// zoom, a button to frame the face) and a line-up of several side by side.

import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { FighterView, WeaponId } from "../../game/duel";
import { Warrior, type WarriorLook } from "./warrior";

function idle(x: number, z: number, yaw: number, weapon: WeaponId): FighterView {
  return {
    x, z, y: 0, yaw, hp: 1, maxHp: 1, st: 1, maxSt: 1, state: "idle", t: 0, weapon, next: weapon, heavy: false, combo: 0, stun: 0,
    speed: 0, fwd: 0, side: 0, exhausted: false, sprint: false, lock: true, counter: false, bonus: 0,
  } as FighterView;
}

export class ChampionStage {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
  private warriors: { w: Warrior; view: FighterView }[] = [];
  private raf = 0;
  private last = performance.now();
  private resize: ResizeObserver;
  /** orbit: angle around, height angle, distance, and the height looked at */
  yaw = 0;
  pitch = 0.08;
  dist = 4.2;
  lookY = 1.05;
  private goal = { dist: 4.2, lookY: 1.05 };
  private drag: { id: number; x: number; y: number } | null = null;
  private pinch = new Map<number, { x: number; y: number }>();
  private pinchD = 0;
  autoTurn = false;

  constructor(
    private host: HTMLElement,
    looks: { look: WarriorLook; weapon: WeaponId }[],
    spacing = 1.25,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = "stage-canvas";
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.scene.background = new THREE.Color("#171b22");
    const key = new THREE.DirectionalLight("#fff1dc", 2.6);
    key.position.set(2.5, 4, 3.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const sc = key.shadow.camera as THREE.OrthographicCamera;
    sc.left = sc.bottom = -4;
    sc.right = sc.top = 4;
    key.shadow.normalBias = 0.02;
    const rim = new THREE.DirectionalLight("#9fb8ff", 1.2);
    rim.position.set(-3, 2.5, -3);
    this.scene.add(key, rim, new THREE.HemisphereLight("#c9d4e8", "#3a3026", 0.7));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 48), new THREE.MeshStandardMaterial({ color: "#2a2723", roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    looks.forEach((l, i) => {
      const w = new Warrior(l.look, l.weapon);
      const x = (i - (looks.length - 1) / 2) * spacing;
      this.warriors.push({ w, view: idle(x, 0, 0, l.weapon) });
      this.scene.add(w.root);
    });
    if (looks.length > 1) this.goal.dist = this.dist = 2.6 + looks.length * 1.05;
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.down);
    el.addEventListener("pointermove", this.move);
    el.addEventListener("pointerup", this.up);
    el.addEventListener("pointercancel", this.up);
    el.addEventListener("wheel", this.wheel, { passive: false });
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    this.raf = requestAnimationFrame(this.loop);
  }

  /** frame the face (true) or the whole champion */
  focusFace(face: boolean) {
    this.goal.dist = face ? 0.95 : 4.2;
    this.goal.lookY = face ? 1.66 : 1.05;
  }
  zoom(k: number) {
    this.goal.dist = Math.max(0.6, Math.min(12, this.goal.dist * k));
    // nearer, look up toward the head
    const t = Math.max(0, Math.min(1, (4.2 - this.goal.dist) / 3.2));
    this.goal.lookY = 1.05 + t * 0.62;
  }
  setView(yaw: number, pitch: number, dist: number, lookY: number) {
    this.yaw = yaw;
    this.pitch = pitch;
    this.dist = this.goal.dist = dist;
    this.lookY = this.goal.lookY = lookY;
  }

  private down = (e: PointerEvent) => {
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch.size === 2) {
      const [a, b] = [...this.pinch.values()];
      this.pinchD = Math.hypot(a.x - b.x, a.y - b.y);
      this.drag = null;
    } else this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  private move = (e: PointerEvent) => {
    if (this.pinch.has(e.pointerId)) this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch.size === 2) {
      const [a, b] = [...this.pinch.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchD > 0) this.zoom(this.pinchD / d);
      this.pinchD = d;
      return;
    }
    if (!this.drag || this.drag.id !== e.pointerId) return;
    this.yaw -= (e.clientX - this.drag.x) * 0.01;
    this.pitch = Math.max(-0.3, Math.min(0.9, this.pitch + (e.clientY - this.drag.y) * 0.005));
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  private up = (e: PointerEvent) => {
    this.pinch.delete(e.pointerId);
    if (this.pinch.size < 2) this.pinchD = 0;
    if (this.drag?.id === e.pointerId) this.drag = null;
  };
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12);
  };

  private fit() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private fwd = new THREE.Vector3(0, 0, 1);
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.autoTurn && !this.drag) this.yaw += dt * 0.35;
    const k = 1 - Math.exp(-dt * 8);
    this.dist += (this.goal.dist - this.dist) * k;
    this.lookY += (this.goal.lookY - this.lookY) * k;
    for (const { w, view } of this.warriors) w.update(view, dt, this.fwd);
    const look = new THREE.Vector3(0, this.lookY, 0);
    this.camera.position.set(Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist, this.lookY + Math.sin(this.pitch) * this.dist, Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist);
    this.camera.lookAt(look);
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resize.disconnect();
    for (const { w } of this.warriors) w.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
