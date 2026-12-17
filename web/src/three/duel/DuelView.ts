// The 1v1 duel scene: the Royal Castle Arena, two full-size warriors and a third-person camera behind your
// champion (locked on to the rival by default). Reads a DuelSession every frame, plays effects and sounds for what
// happened, and turns keyboard/mouse (and the on-screen controls, via `controls`) into duel input.
//
// Performance: the arena is lit by the sun and the sky alone (torch glow is drawn, not computed per pixel), only
// the two warriors cast shadows (into a shadow map that follows them), and the resolution adapts to keep the
// frame rate up on modest graphics chips.

import * as THREE from "three";
import { ARENA_R, HOLD_ATTACK, HOLD_HEAVY, HOLD_SPRINT, WEAPONS, type DuelAct, type DuelEvent, type FighterView, type WeaponId } from "../../game/duel";
import type { DuelFrame, DuelSession, HeldInput } from "../../game/duelSession";
import { Effects } from "../effects";
import { Environment } from "../environment";
import { setMaxAnisotropy, WORLD_TIME } from "../kit";
import type { Quality } from "../quality";
import { duelSettings } from "../../game/duelSettings";
import { Arena } from "./arena";
import { Sfx, type SfxKind } from "./sfx";
import { Warrior, type WarriorLook } from "./warrior";

export interface DuelViewOptions {
  quality: Quality;
  /** one per fighter (a practice group fight has up to five) */
  looks: WarriorLook[];
  /** each fighter's arsenal (the first weapon is drawn at the start) */
  arsenals: WeaponId[][];
  you: 0 | 1;
  onFrame?: (f: DuelFrame) => void;
  /** loading progress, 0..1, with what is being done */
  onProgress?: (p: number, what: string) => void;
}

/**
 * What the on-screen buttons and joystick feed in (touch and mouse), merged with the keyboard. Held buttons are
 * flags that stay on while a finger or key is down; one-off presses are queued.
 */
export class DuelControls {
  stick = { x: 0, y: 0 };
  keys = new Set<string>();
  blockTouch = false;
  blockMouse = false;
  attackTouch = false;
  attackMouse = false;
  heavyTouch = false;
  sprintTouch = false;
  /** lock-on is optional and starts off: it only aims you and the camera at the rival, never holds you near them */
  lock = false;
  pressed: { a: DuelAct; pick: number }[] = [];
  private heavyDownAt = 0;

  press(a: DuelAct, pick = -1) {
    this.pressed.push({ a, pick });
  }
  toggleLock() {
    this.lock = !this.lock;
  }
  /** heavy button / key down: start charging */
  heavyDown() {
    this.heavyDownAt = performance.now();
  }
  /** heavy released: a quick tap is a normal heavy (in case it was too quick to be seen as held) */
  heavyUp() {
    if (performance.now() - this.heavyDownAt < 70) this.press("heavy");
  }
  /** Let go of everything (focus lost, tab hidden, a touch cancelled). Nothing stays stuck down. */
  releaseAll() {
    this.keys.clear();
    this.blockTouch = this.blockMouse = this.attackTouch = this.attackMouse = this.heavyTouch = this.sprintTouch = false;
    this.stick = { x: 0, y: 0 };
  }
  get hold(): number {
    const k = this.keys;
    let h = 0;
    if (this.attackTouch || this.attackMouse || k.has("KeyJ")) h |= HOLD_ATTACK;
    if (this.heavyTouch || k.has("KeyF") || k.has("KeyK")) h |= HOLD_HEAVY;
    if (this.sprintTouch || k.has("ShiftLeft") || k.has("ShiftRight")) h |= HOLD_SPRINT;
    return h;
  }
}

const KEY_ACT: Record<string, DuelAct> = { KeyC: "dodge", ControlLeft: "dodge", AltLeft: "dodge", Space: "jump", KeyE: "switch" };
const DIGITS = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5"];

export class DuelView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls = new DuelControls();
  readonly sfx = new Sfx();
  /** resolves when the arena, sky, textures and shaders are ready to draw without hitches */
  readonly ready: Promise<void>;
  /** measured performance, for the graphics menu and tests */
  readonly perf = { fps: 0, frameMs: 0, scale: 1, calls: 0, triangles: 0 };
  /** where the rival is on screen (0..1), or the edge direction when they are out of view: for the HUD marker */
  readonly rivalMarker = { onScreen: true, x: 0.5, y: 0.5, angle: 0 };
  /** how hurt you are, for the screen effects: recent pain (fades as you recover), low health, a hit flash */
  readonly injury = { pain: 0, low: 0, flash: 0 };
  /** every rival on screen (over-head health bars), and which you're targeting */
  readonly tags: { i: number; x: number; y: number; on: boolean; hp: number; max: number; target: boolean; down: boolean }[] = [];
  private nextBeat = 0;
  private nextBreath = 0;
  private placedFree = false;
  private env: Environment;
  private arena: Arena;
  private effects: Effects;
  private warriors: Warrior[];
  private session: DuelSession | null = null;
  private raf = 0;
  private last = performance.now();
  private camPos = new THREE.Vector3(0, 6, -16);
  private camLook = new THREE.Vector3(0, 1.4, 0);
  /** free-camera angles, used when lock-on is off */
  private orbitYaw = 0;
  private orbitPitch = 0.22;
  /** a drag while locked on swings the camera around a little; it eases back */
  private lockOffset = 0;
  private dragging = false;
  private middleDrag: { x: number; y: number } | null = null;
  private shake = 0;
  private koTime = 0;
  private resize = new ResizeObserver(() => this.fit());
  private lastFrame: DuelFrame | null = null;
  private basePixelRatio: number;
  private frameTimes: number[] = [];
  private perfAt = performance.now();
  private goodSeconds = 0;
  private sunTarget = new THREE.Vector3();
  private ended = false;

  constructor(
    private host: HTMLElement,
    private opts: DuelViewOptions,
  ) {
    const q = opts.quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: "high-performance" });
    this.basePixelRatio = q.pixelRatio;
    this.renderer.setPixelRatio(q.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = q.shadows > 0;
    this.renderer.shadowMap.type = q.level === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    setMaxAnisotropy(Math.min(q.level === "high" ? 8 : 4, this.renderer.capabilities.getMaxAnisotropy()));
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = "duel-canvas";

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);

    // countryside and sky beyond the walls. The walls hide the woods, so no trees are grown at all.
    this.env = new Environment("grassland", 3, { ...q, vegetation: 0, grass: 0, terrainSegments: Math.min(q.terrainSegments, 90) });
    this.scene.add(this.env.group);
    this.env.group.traverse((o) => (o.castShadow = false));
    if (q.shadows > 0) {
      // A tight shadow box that follows the two fighters: sharp shadows from a small map.
      const sc = this.env.sun.shadow.camera as THREE.OrthographicCamera;
      sc.left = sc.bottom = -8;
      sc.right = sc.top = 8;
      sc.near = 1;
      sc.far = 80;
      sc.updateProjectionMatrix();
      this.env.sun.shadow.mapSize.set(q.shadows, q.shadows);
      this.env.sun.shadow.normalBias = 0.02;
      this.env.sun.shadow.bias = -0.0004;
    }
    const colors: [string, string] = [opts.looks[0].cloth, opts.looks[1].cloth];
    this.arena = new Arena(colors, [opts.looks[0].crest, opts.looks[1].crest]);
    this.scene.add(this.arena.group);
    this.effects = new Effects(q.particles);
    this.scene.add(this.effects.group);

    this.warriors = opts.looks.map((l, i) => new Warrior(l, opts.arsenals[i]?.[0] ?? "sword"));
    for (const w of this.warriors) this.scene.add(w.root, w.trail, w.dropGroup);

    this.ready = this.load();

    // input
    const el = this.renderer.domElement;
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.onKey);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibility);
    el.addEventListener("wheel", (e) => e.preventDefault(), { passive: false });

    this.resize.observe(host);
    this.fit();
    this.raf = requestAnimationFrame(this.loop);
  }

  /** Load in stages: sky and lighting, textures, every weapon either side might draw, then compile the shaders. */
  private async load() {
    const step = (p: number, what: string) => this.opts.onProgress?.(p, what);
    step(0.1, "Raising the sky");
    await this.env.applySky(this.scene, this.renderer).catch(() => undefined);
    // a sharp (unblurred) sky is drawn far more cheaply
    this.scene.backgroundBlurriness = 0;
    step(0.4, "Laying the flagstones");
    await waitForTextures(this.scene, 15000);
    step(0.65, "Forging the weapons");
    this.warriors.forEach((w, i) => w.prepare((this.opts.arsenals[i] ?? []).filter((x) => WEAPONS.includes(x))));
    step(0.8, "Lighting the torches");
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    // compile every material now, so the first swing doesn't stutter while a shader builds
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      /* older browsers: compiled on first draw instead */
    }
    this.renderer.render(this.scene, this.camera);
    step(1, "Ready");
  }

  setSession(s: DuelSession | null) {
    this.session = s;
    this.koTime = 0;
    this.ended = false;
  }

  // ------------------------------------------------------------ input

  private onPointerDown = (e: PointerEvent) => {
    this.sfx.unlock();
    if (e.pointerType !== "mouse") return; // touch uses the on-screen controls
    if (e.button === 0) {
      this.controls.attackMouse = true;
      this.controls.press("light");
      if (document.pointerLockElement !== this.renderer.domElement && !this.controls.lock) this.renderer.domElement.requestPointerLock?.();
    } else if (e.button === 2) this.controls.blockMouse = true;
    else if (e.button === 1) {
      e.preventDefault();
      this.middleDrag = { x: e.clientX, y: e.clientY };
    }
  };
  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    if (e.button === 0) this.controls.attackMouse = false;
    if (e.button === 2) this.controls.blockMouse = false;
    if (e.button === 1) {
      this.middleDrag = null;
      this.dragEnd();
    }
  };
  private onPointerMove = (e: PointerEvent) => {
    if (document.pointerLockElement === this.renderer.domElement) {
      this.rotateCamera(e.movementX * 0.0035, e.movementY * 0.0025);
    } else if (this.middleDrag) {
      this.rotateCamera((e.clientX - this.middleDrag.x) * 0.006, (e.clientY - this.middleDrag.y) * 0.004);
      this.middleDrag = { x: e.clientX, y: e.clientY };
    }
  };
  /**
   * Turn the camera: the mouse, or a swipe anywhere on the free right-hand side of the screen (touch). The look
   * speed, vertical speed, inverted Y and smoothing come from the player's settings. Locked on, a small swipe looks
   * around and springs back; a longer one turns the camera right round (and lets go of the lock), so you can always
   * look the other way.
   */
  rotateCamera(dx: number, dy: number) {
    const s = duelSettings();
    dx *= s.lookX;
    dy *= s.lookY * (s.invertY ? -1 : 1);
    if (this.controls.lock) {
      this.dragging = true;
      this.lockOffset -= dx;
      if (Math.abs(this.lockOffset) > 0.6) {
        // a real turn: carry on as the free camera from exactly where it is now
        this.toggleLock();
        this.lockOffset = 0;
      }
      return;
    }
    this.pendYaw -= dx;
    this.pendPitch += dy;
  }
  dragEnd() {
    this.dragging = false;
  }
  /** swipe / mouse turns not yet applied (smoothing eases them in over a few frames) */
  private pendYaw = 0;
  private pendPitch = 0;
  private applyLook(dt: number) {
    const sm = duelSettings().smoothing;
    const k = sm <= 0.01 ? 1 : 1 - Math.pow(sm, dt * 30);
    const y = this.pendYaw * k;
    const p = this.pendPitch * k;
    this.pendYaw -= y;
    this.pendPitch -= p;
    this.orbitYaw += y;
    this.orbitPitch = Math.max(-0.25, Math.min(1.0, this.orbitPitch + p));
  }
  /** Lock-on on or off; the free camera carries on from wherever the locked one was (no jump). */
  toggleLock() {
    this.controls.toggleLock();
    if (!this.controls.lock) this.syncOrbitToCamera();
    else this.lockOffset = 0;
  }
  /** Put the camera back behind your champion. */
  resetCamera() {
    this.lockOffset = 0;
    const me = this.lastFrame?.views[this.opts.you];
    if (me) this.orbitYaw = me.yaw + Math.PI;
    this.orbitPitch = 0.22;
  }
  private onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    const down = e.type === "keydown";
    if (["Space", "ShiftLeft", "ShiftRight", "ControlLeft", "AltLeft", "KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(e.code)) e.preventDefault();
    if (down) {
      this.sfx.unlock();
      if (e.repeat) return;
      this.controls.keys.add(e.code);
      const act = KEY_ACT[e.code];
      if (act) this.controls.press(act);
      const slot = DIGITS.indexOf(e.code);
      if (slot >= 0) this.controls.press("switch", slot);
      if (e.code === "KeyJ") this.controls.press("light");
      if (e.code === "KeyF" || e.code === "KeyK") this.controls.heavyDown();
      if (e.code === "KeyR") this.resetCamera();
      if (e.code === "KeyQ") this.toggleLock();
      if (e.code === "Tab" || e.code === "KeyT") this.controls.press("target");
    } else {
      this.controls.keys.delete(e.code);
      if (e.code === "KeyF" || e.code === "KeyK") this.controls.heavyUp();
    }
  };
  private onBlur = () => this.controls.releaseAll();
  private onVisibility = () => {
    if (document.hidden) this.controls.releaseAll();
  };

  private syncOrbitToCamera() {
    const me = this.warriors[this.opts.you].root.position;
    const d = this.camPos.clone().sub(me);
    this.orbitYaw = Math.atan2(d.x, d.z);
    this.pendYaw = this.pendPitch = 0;
  }

  private fwd = new THREE.Vector3();
  /** Stick (and WASD) relative to where the camera looks, turned into a world direction. */
  private gather(): HeldInput {
    const c = this.controls;
    let x = c.stick.x;
    let y = c.stick.y;
    if (c.keys.has("KeyW") || c.keys.has("ArrowUp")) y += 1;
    if (c.keys.has("KeyS") || c.keys.has("ArrowDown")) y -= 1;
    if (c.keys.has("KeyD") || c.keys.has("ArrowRight")) x += 1;
    if (c.keys.has("KeyA") || c.keys.has("ArrowLeft")) x -= 1;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    const fwd = this.fwd;
    this.camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    const mx = fwd.x * y - fwd.z * x;
    const mz = fwd.z * y + fwd.x * x;
    return { mx, mz, block: c.blockTouch || c.blockMouse || c.keys.has("KeyL"), lock: c.lock, hold: c.hold };
  }

  // ------------------------------------------------------------ frame

  private fit() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the fighters big on tall phone screens too
    this.camera.fov = w / h < 0.9 ? 62 : 50;
    this.camera.updateProjectionMatrix();
    this.effects.setViewport(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  /**
   * Adaptive resolution: if frames take too long for a couple of seconds, draw fewer pixels (down to 55%); when
   * there's headroom again, step back up. The picture stays sharp on capable machines and smooth on modest ones.
   */
  private adapt(dtMs: number) {
    this.frameTimes.push(dtMs);
    const now = performance.now();
    if (now - this.perfAt < 1000) return;
    const n = this.frameTimes.length;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const med = sorted[Math.floor(n / 2)] ?? 16;
    this.frameTimes.length = 0;
    this.perfAt = now;
    this.perf.fps = Math.round((n * 1000) / 1000);
    this.perf.frameMs = Math.round(med * 10) / 10;
    this.perf.calls = this.renderer.info.render.calls;
    this.perf.triangles = this.renderer.info.render.triangles;
    let s = this.perf.scale;
    if (med > 21 && s > 0.55) {
      s = Math.max(0.55, s * (med > 40 ? 0.75 : 0.88));
      this.goodSeconds = 0;
    } else if (med < 17.8) {
      if (++this.goodSeconds >= 3 && s < 1) {
        s = Math.min(1, s * 1.08);
        this.goodSeconds = 0;
      }
    } else this.goodSeconds = 0;
    if (s !== this.perf.scale) {
      this.perf.scale = s;
      this.renderer.setPixelRatio(this.basePixelRatio * s);
      this.fit();
    }
  }

  private toB = new THREE.Vector3();
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dtMs = Math.min(100, now - this.last);
    this.last = now;
    const dt = dtMs / 1000;
    WORLD_TIME.value += dt;
    this.adapt(dtMs);

    let frame = this.lastFrame;
    if (this.session) {
      this.session.setInput(this.gather());
      for (const p of this.controls.pressed.splice(0)) this.session.press(p.a, p.pick);
      frame = this.session.frame(dtMs);
      this.lastFrame = frame;
      this.handleEvents(frame.events, frame.views);
      this.opts.onFrame?.(frame);
    } else this.controls.pressed.length = 0;

    if (frame) {
      const views = frame.views;
      views.forEach((v, i) => {
        const o = views[v.target] && v.target !== i ? views[v.target] : views[i === 0 ? 1 : 0];
        this.toB.set(o.x - v.x, 0, o.z - v.z);
        if (this.toB.lengthSq() < 1e-6) this.toB.set(Math.sin(v.yaw), 0, Math.cos(v.yaw));
        this.warriors[i]?.update(v, dt, this.toB);
      });
      this.warriors.forEach((w, i) => {
        if (w.footfall) this.sfx.play("step", this.near(frame!.views[i]) * (frame!.views[i].sprint ? 1 : 0.7));
      });
      this.updateCamera(frame, dt);
      this.updateInjury(frame, dt);
      this.updateTags(frame);
      const a = views[this.opts.you];
      const b = views[a.target] ?? views[1 - this.opts.you];
      // the shadow box follows the fighters
      if (this.renderer.shadowMap.enabled) {
        this.sunTarget.set((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
        const sun = this.env.sun;
        const dir = sun.position.clone().sub(sun.target.position).normalize();
        sun.target.position.copy(this.sunTarget);
        sun.position.copy(this.sunTarget).addScaledVector(dir, 40);
        sun.target.updateMatrixWorld();
        const cam = sun.shadow.camera as THREE.OrthographicCamera;
        let far = 0;
        for (const v of views) far = Math.max(far, Math.hypot(v.x - this.sunTarget.x, v.z - this.sunTarget.z));
        const half = Math.min(14, Math.max(6, far + 3.5));
        if (Math.abs(cam.right - half) > 0.5) {
          cam.left = cam.bottom = -half;
          cam.right = cam.top = half;
          cam.updateProjectionMatrix();
        }
      }
    } else {
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
    }

    // torches
    this.arena.update(WORLD_TIME.value);
    for (const t of this.arena.torches) if (Math.random() < 0.45) this.effects.fire(t.at, 0.32);
    if (Math.random() < 0.04) for (const t of this.arena.torches) if (Math.random() < 0.3) this.effects.smokePuff(t.at.clone().setY(t.at.y + 0.4), 0.5, 0.25);
    this.effects.update(dt);
    this.env.update(dt, this.camera.position);
    this.renderer.render(this.scene, this.camera);
  };

  private mp = new THREE.Vector3();
  private opp = new THREE.Vector3();
  private updateCamera(f: DuelFrame, dt: number) {
    const me = f.views[this.opts.you];
    const op = f.views[me.target] && me.target !== this.opts.you ? f.views[me.target] : f.views[1 - this.opts.you];
    const mp = this.mp.set(me.x, 0, me.z);
    const opp = this.opp.set(op.x, 0, op.z);
    let goalPos: THREE.Vector3;
    let goalLook: THREE.Vector3;
    let rate = 7;
    this.applyLook(dt);

    if (f.phase === "countdown" && f.tick < 70) {
      // opening shot: a slow sweep around the arena with both champions in view
      const k = f.tick / 70;
      const ang = (this.opts.you === 0 ? Math.PI : 0) + 1.9 - k * 1.9;
      const r = 13 - k * 4;
      goalPos = new THREE.Vector3(Math.sin(ang) * r, 4.2 - k * 1.8, Math.cos(ang) * r);
      goalLook = new THREE.Vector3(0, 1.3, 0);
      rate = f.tick < 3 ? 1000 : 3;
    } else if (f.phase === "over") {
      // a slow orbit around the winner
      this.koTime += dt;
      const w = f.result && f.result.winner >= 0 ? (f.views.find((v) => v.team === f.result!.winner && v.hp > 0) ?? me) : me;
      const ang = this.koTime * 0.25 + (w === me ? Math.PI : 0) + Math.atan2(w.x - (w === me ? op : me).x, w.z - (w === me ? op : me).z);
      goalPos = new THREE.Vector3(w.x + Math.sin(ang) * 4.2, 1.9, w.z + Math.cos(ang) * 4.2);
      goalLook = new THREE.Vector3(w.x, 1.25, w.z);
      rate = 2;
    } else if (this.controls.lock || !this.placedFree) {
      // the free camera starts where the locked one is: behind you, looking at the rival
      if (!this.controls.lock) {
        this.placedFree = true;
        const back = mp.clone().sub(opp);
        this.orbitYaw = Math.atan2(back.x, back.z);
        this.orbitPitch = 0.22;
      }
      // behind and over the right shoulder, looking past you at the rival (a drag swings it around a little)
      if (!this.dragging) this.lockOffset *= Math.exp(-dt * 2.5);
      const back = mp.clone().sub(opp).setY(0);
      if (back.lengthSq() < 1e-4) back.set(0, 0, -1);
      back.normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.lockOffset);
      const right = new THREE.Vector3(-back.z, 0, back.x).negate();
      const dist = 4.3;
      goalPos = mp.clone().addScaledVector(back, dist).addScaledVector(right, 0.65).setY(2.15);
      goalLook = mp.clone().lerp(opp, 0.42 * Math.max(0, 1 - Math.abs(this.lockOffset))).setY(1.3).addScaledVector(right, 0.2);
      if (Math.abs(this.lockOffset) > 0.05) goalLook.addScaledVector(back, -1.2 * Math.abs(this.lockOffset));
      // sprinting: pull back a little for the sense of speed
      if (me.sprint) goalPos.addScaledVector(back, 0.6).setY(2.25);
    } else {
      const dir = new THREE.Vector3(Math.sin(this.orbitYaw), 0, Math.cos(this.orbitYaw));
      const dist = me.sprint ? 5.2 : 4.6;
      goalPos = mp.clone().addScaledVector(dir, dist * Math.cos(this.orbitPitch)).setY(1.5 + dist * Math.sin(this.orbitPitch) + 0.4);
      const right = new THREE.Vector3(-dir.z, 0, dir.x).negate();
      goalPos.addScaledVector(right, 0.7);
      goalLook = mp.clone().setY(1.35).addScaledVector(right, 0.5).addScaledVector(dir, -2);
    }
    // camera collision: stay inside the parapet and above the floor
    const r = Math.hypot(goalPos.x, goalPos.z);
    const camR = ARENA_R + 3.6;
    if (r > camR) {
      goalPos.x *= camR / r;
      goalPos.z *= camR / r;
      goalPos.y = Math.max(goalPos.y, 2.4);
    }
    goalPos.y = Math.max(0.6, goalPos.y);
    const k = 1 - Math.exp(-dt * rate);
    this.camPos.lerp(goalPos, k);
    this.camLook.lerp(goalLook, 1 - Math.exp(-dt * rate * 1.4));
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      // a short, small jolt on heavy impacts (never a long rattle)
      this.shake = Math.max(0, this.shake - dt * 4);
      const s = duelSettings().noShake ? 0 : this.shake * this.shake * 0.06;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(this.camLook);
    this.markRival(op);
  }

  private _m = new THREE.Vector3();
  /** Project the rival onto the screen; off screen (or behind the camera), give the direction to turn. */
  private markRival(op: FighterView) {
    const p = this._m.set(op.x, 1.3, op.z);
    this.camera.updateMatrixWorld();
    const behind = p.clone().sub(this.camera.position).dot(this.camera.getWorldDirection(new THREE.Vector3())) < 0;
    p.project(this.camera);
    let x = p.x;
    let y = p.y;
    if (behind) {
      x = -x;
      y = -y;
    }
    const on = !behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.92;
    const m = this.rivalMarker;
    m.onScreen = on;
    if (!on) {
      // push to the edge of the screen along the direction from the centre
      const k = 0.9 / Math.max(Math.abs(x), Math.abs(y), 1e-3);
      x *= k;
      y *= k;
    }
    m.x = (x + 1) / 2;
    m.y = (1 - y) / 2;
    // off screen it rides the edge, but stays clear of the health bars (top) and the buttons and stick (bottom)
    if (!on) m.y = Math.max(0.16, Math.min(0.62, m.y));
    m.angle = Math.atan2(-y, x);
  }

  // ------------------------------------------------------------ what happened

  private near(v: FighterView) {
    const dx = v.x - this.camera.position.x;
    const dz = v.z - this.camera.position.z;
    return 1 - Math.min(1, Math.hypot(dx, dz) / 25);
  }

  /** pain fades as you recover; low health keeps a little; a heartbeat and heavy breathing go with them */
  private updateInjury(f: DuelFrame, dt: number) {
    const me = f.views[this.opts.you];
    const inj = this.injury;
    const share = me.hp / me.maxHp;
    inj.low = me.hp <= 0 ? 1 : Math.max(0, Math.min(1, (0.45 - share) / 0.4));
    // the pain holds while you're on the ground, then ebbs away; still weak from a fall, it doesn't quite go
    if (me.state !== "down" && me.state !== "rise") inj.pain *= Math.exp(-dt / 3.2);
    if (me.weak) inj.pain = Math.max(inj.pain, 0.28);
    inj.flash = Math.max(0, inj.flash - dt * 2.6);
    const s = duelSettings();
    this.sfx.setBodyVolume(s.bodyVolume);
    if (f.phase !== "fight" || me.hp <= 0) return;
    const now = performance.now();
    const hurt = Math.max(inj.low, inj.pain * 0.85);
    if (hurt > 0.22 && now > this.nextBeat) {
      this.sfx.heartbeat(Math.min(1, hurt));
      this.nextBeat = now + 60000 / (72 + 80 * hurt);
    }
    if ((me.exhausted || hurt > 0.4 || me.state === "down" || me.state === "rise") && now > this.nextBreath) {
      this.sfx.breath(Math.min(1, 0.5 + hurt * 0.6), this.warriors[this.opts.you].who.sex === "f");
      this.nextBreath = now + 1450 - hurt * 350;
    }
    // a champion who's out of breath drips with sweat
    f.views.forEach((v, i) => {
      if ((v.exhausted || v.st < v.maxSt * 0.15) && v.hp > 0 && Math.random() < 0.025) this.effects.sweat(new THREE.Vector3(v.x, 1.72 + v.y, v.z), 2);
      void i;
    });
  }

  private _t = new THREE.Vector3();
  private updateTags(f: DuelFrame) {
    const me = f.views[this.opts.you];
    this.tags.length = 0;
    f.views.forEach((v, i) => {
      if (v.team === me.team) return;
      const p = this._t.set(v.x, 1.98 + v.y, v.z);
      const toCam = p.clone().sub(this.camera.position);
      const ahead = toCam.dot(this.camera.getWorldDirection(new THREE.Vector3())) > 0;
      p.project(this.camera);
      const on = ahead && Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
      this.tags.push({ i, x: (p.x + 1) / 2, y: (1 - p.y) / 2, on, hp: v.hp, max: v.maxHp, target: i === me.target, down: v.state === "ko" });
    });
  }

  private handleEvents(events: DuelEvent[], views: FighterView[]) {
    const you = this.opts.you;
    const near = (i: number) => this.near(views[i]);
    const play = (k: SfxKind, v = 1) => this.sfx.play(k, v);
    for (const e of events) {
      switch (e.type) {
        case "swing":
          play(e.heavy ? "heavySwing" : "swing", near(e.who));
          break;
        case "charge":
          play("charge", near(e.who));
          break;
        case "hit": {
          const tv = views[e.target];
          const zoneY = [1.3, 1.62, 1.28, 1.3, 0.55][e.zone] ?? 1.3;
          const p = new THREE.Vector3(tv.x, zoneY + tv.y, tv.z).lerp(this.warriors[e.who].tip, 0.3);
          const dir = new THREE.Vector3(tv.x - views[e.who].x, 0, tv.z - views[e.who].z).normalize();
          // restrained: a few drops on a clean cut, more for a heavy blow; sparks where steel meets steel
          if (!duelSettings().noBlood) this.effects.blood(p, dir, [0, 4, 6, 10, 14][e.sev] ?? 5);
          else this.effects.dust(p, false);
          this.effects.sparks(p, e.heavy ? 10 : 4);
          if (tv.exhausted || tv.st < tv.maxSt * 0.3) this.effects.sweat(new THREE.Vector3(tv.x, 1.72 + tv.y, tv.z), 5);
          this.warriors[e.target].react("hit", e.zone, e.sev);
          play(e.heavy || e.counter ? "heavyHit" : "hit", near(e.target));
          play("armor", near(e.target));
          // a pain grunt (not on every scratch)
          if (e.sev >= 2 || Math.random() < 0.5) this.sfx.voice(e.sev >= 3 ? "grunt" : "gasp", this.warriors[e.target].who.sex === "f", near(e.target));
          if (e.target === you) {
            this.shake = e.heavy ? 0.8 : 0.4;
            this.injury.pain = Math.min(1, this.injury.pain + 0.2 + e.sev * 0.18);
            if (e.sev >= 3 || e.zone === 1) this.injury.flash = Math.min(1, 0.55 + e.sev * 0.12);
          } else if (e.heavy) this.shake = 0.3;
          break;
        }
        case "down":
          setTimeout(() => this.effects.fallDust(new THREE.Vector3(views[e.who].x, 0.05, views[e.who].z)), 280);
          setTimeout(() => play("fall", near(e.who)), 300);
          if (e.who === you) this.shake = 0.6;
          break;
        case "rise":
          // groaning, pushing up off the ground
          this.sfx.voice("groan", this.warriors[e.who].who.sex === "f", near(e.who));
          break;
        case "disarm":
          setTimeout(() => play("drop", near(e.who)), 380);
          break;
        case "pickup":
          play("pickup", near(e.who));
          break;
        case "blocked": {
          const p = this.warriors[e.target].shieldAt.clone().lerp(this.warriors[e.who].tip, 0.25);
          this.effects.sparks(p, 12);
          this.warriors[e.target].react("blocked");
          play("block", near(e.target));
          if (e.target === you) this.shake = 0.2;
          break;
        }
        case "parry": {
          const p = this.warriors[e.who].shieldAt.clone().lerp(this.warriors[e.target].tip, 0.3);
          this.effects.sparks(p, 28);
          this.warriors[e.who].react("blocked");
          play("parry", 1);
          this.shake = 0.25;
          break;
        }
        case "guardbreak":
          this.effects.sparks(this.warriors[e.target].shieldAt.clone(), 20);
          this.warriors[e.target].react("blocked");
          play("guardbreak", near(e.target));
          this.shake = e.target === you ? 0.7 : 0.35;
          break;
        case "dodge":
          setTimeout(() => this.effects.fallDust(new THREE.Vector3(views[e.who].x, 0.05, views[e.who].z)), 280);
          play("dodge", near(e.who));
          play("armor", near(e.who) * 0.7);
          break;
        case "land":
          this.effects.dust(new THREE.Vector3(views[e.who].x, 0.1, views[e.who].z), false);
          play("land", near(e.who));
          play("armor", near(e.who) * 0.6);
          break;
        case "draw":
          play("draw", near(e.who));
          break;
        case "switch":
          play("switch", near(e.who));
          break;
        case "ko":
          setTimeout(() => this.effects.fallDust(new THREE.Vector3(views[e.who].x, 0.05, views[e.who].z)), 280);
          play("ko");
          this.shake = 0.5;
          break;
        case "fight":
          play("fight");
          break;
        case "end":
          if (!this.ended) {
            this.ended = true;
            const r = this.lastFrame?.result;
            setTimeout(() => play(r && r.winner === you ? "victory" : r && r.winner === -1 ? "armor" : "defeat"), 700);
          }
          break;
      }
    }
  }

  /** Fraction of the viewport height your warrior fills (for checks and tuning). */
  playerScreenHeight(): number {
    const w = this.warriors[this.opts.you].root.position;
    const top = new THREE.Vector3(w.x, 1.9, w.z).project(this.camera);
    const bottom = new THREE.Vector3(w.x, 0, w.z).project(this.camera);
    return Math.abs(top.y - bottom.y) / 2;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resize.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.onKey);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (document.pointerLockElement === el) document.exitPointerLock();
    for (const w of this.warriors) w.dispose();
    this.sfx.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    el.remove();
  }
}

/** Wait until the images behind every texture in the scene have arrived (or give up after `ms`). */
function waitForTextures(scene: THREE.Scene, ms: number): Promise<void> {
  const texs = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
      for (const v of Object.values(mat as unknown as Record<string, unknown>)) if (v instanceof THREE.Texture) texs.add(v);
    }
  });
  const loaded = (t: THREE.Texture) => {
    const img = t.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
    if (!img) return false;
    if (img instanceof HTMLImageElement) return img.complete && img.naturalWidth > 0;
    return true;
  };
  return new Promise((resolve) => {
    const t0 = performance.now();
    const check = () => {
      if ([...texs].every(loaded) || performance.now() - t0 > ms) resolve();
      else setTimeout(check, 50);
    };
    check();
  });
}
