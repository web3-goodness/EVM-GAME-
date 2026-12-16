// The 3D battlefield. Draws a TacticalBattle (src/game/tactics.ts) and drives its clock; turns clicks into picks
// for the UI (deploy here, select that squad, focus that building, march there). It never changes the outcome:
// every decision is made by the simulation from the player's commands.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Building, Unit } from "../game/rules";
import { DEPLOY_R, FIELD, KINDS, TICK_HZ, WALL_R, WALL_SEG_POS, WALL_SEGMENTS, type TacticalBattle } from "../game/tactics";
import { buildingModel, rubbleModel, tierOf, WallRing, type BuildingModel, type HouseStyle } from "./buildings";
import { Effects, ProjectileLayer, type FlyingThing } from "./effects";
import { Environment, type Biome } from "./environment";
import { setMaxAnisotropy, WORLD_TIME } from "./kit";
import { MixamoLibrary } from "./mixamo";
import type { Quality } from "./quality";
import { createProceduralUnit, type TeamLook, type UnitVisual } from "./soldiers";

export type CameraMode = "strategic" | "tactical" | "cinematic";

export interface Pick {
  ground?: { x: number; z: number; deployable: boolean };
  building?: number;
  squad?: number;
}

export interface ViewOptions {
  biome: Biome;
  quality: Quality;
  seed: number;
  attacker: TeamLook;
  defender: TeamLook & HouseStyle;
  onPick: (p: Pick) => void;
  onCameraMode?: (m: CameraMode) => void;
}

const S = 0.01; // sim centimetres -> metres

interface UnitSlot {
  vis: UnitVisual;
  yaw: number;
  lastHp: number;
  hitAt: number;
}

interface BuildingSlot {
  model: BuildingModel;
  rubble: THREE.Group;
  bar: THREE.Group;
  fill: THREE.Mesh;
  pos: THREE.Vector3;
  r: number;
  nextSmoke: number;
}

export class BattleView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly ready: Promise<void>;
  speed = 1;
  mode: CameraMode = "strategic";
  victory = false;

  private env: Environment;
  private effects: Effects;
  private projectiles = new ProjectileLayer();
  private units = new Map<number, UnitSlot>();
  private buildings = new Map<number, BuildingSlot>();
  private wall?: WallRing;
  private towerArcher?: UnitVisual;
  private towerArcherShot = -100;
  private mixamo: MixamoLibrary | null = null;
  private raf = 0;
  private last = performance.now();
  private acc = 0;
  private disposed = false;
  private ro: ResizeObserver;

  // overlays
  private deployZone: THREE.Mesh;
  private deployFill: THREE.Mesh;
  private ghost: THREE.Mesh;
  private selRings: THREE.InstancedMesh;
  private focusRing: THREE.Mesh;
  private moveMark: THREE.Mesh;
  private moveMarkT = 9;
  private deploying = false;
  private targeting = false;
  private selected: number | null = null;

  // camera
  private goal: { target: THREE.Vector3; dist: number; polar: number; until: number } | null = null;
  private cine = { focus: new THREE.Vector3(), az: 0, hold: 0 };
  private keys = new Set<string>();
  private down: { x: number; y: number } | null = null;

  constructor(
    private host: HTMLElement,
    readonly sim: TacticalBattle,
    private opts: ViewOptions,
  ) {
    const q = opts.quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(q.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = q.shadows > 0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    setMaxAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = "battle-canvas";

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 600);
    this.camera.position.set(0, 46, -70);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = 1.32;
    this.controls.minPolarAngle = 0.25;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 150;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;

    this.env = new Environment(opts.biome, opts.seed, q);
    this.scene.add(this.env.group);
    this.effects = new Effects(q.particles);
    this.scene.add(this.effects.group, this.projectiles.group);

    this.buildBase();

    // overlays
    const zoneMat = new THREE.MeshBasicMaterial({ color: "#e0b45a", transparent: true, opacity: 0.55, depthWrite: false });
    this.deployZone = new THREE.Mesh(new THREE.RingGeometry(DEPLOY_R * S - 0.18, DEPLOY_R * S + 0.18, 160).rotateX(-Math.PI / 2), zoneMat);
    this.deployZone.position.y = 0.06;
    this.deployFill = new THREE.Mesh(
      new THREE.CircleGeometry(DEPLOY_R * S, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#a32c22", transparent: true, opacity: 0.1, depthWrite: false }),
    );
    this.deployFill.position.y = 0.05;
    this.deployFill.visible = false;
    this.ghost = new THREE.Mesh(
      new THREE.RingGeometry(2.0, 2.5, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#7fd36b", transparent: true, opacity: 0.85, depthWrite: false }),
    );
    this.ghost.visible = false;
    this.selRings = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.55, 0.72, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#f0cd6e", transparent: true, opacity: 0.9, depthWrite: false }),
      256,
    );
    this.selRings.count = 0;
    this.focusRing = new THREE.Mesh(
      new THREE.RingGeometry(1, 1.12, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#e2483a", transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.focusRing.visible = false;
    this.moveMark = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.1, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#f0cd6e", transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.moveMark.visible = false;
    this.scene.add(this.deployZone, this.deployFill, this.ghost, this.selRings, this.focusRing, this.moveMark);

    // input
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointermove", this.onMove);
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.onKey);
    this.controls.addEventListener("start", () => {
      if (this.mode === "cinematic") this.setCameraMode("tactical", true);
      this.goal = null;
    });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.setCameraMode("strategic");

    this.ready = Promise.all([
      this.env.applySky(this.scene, this.renderer),
      MixamoLibrary.load().then((m) => (this.mixamo = m)),
    ]).then(() => undefined);
    this.raf = requestAnimationFrame(this.frame);
  }

  // ---------------------------------------------------------------- setup

  private buildBase() {
    const style: HouseStyle = { color: this.opts.defender.cloth, crest: this.opts.defender.crest };
    for (const b of this.sim.buildings) {
      const model = buildingModel(b.b, b.level, style, this.opts.seed + b.id);
      const pos = new THREE.Vector3(b.x * S, 0, b.z * S);
      model.group.position.copy(pos);
      // face the town hall's doors outwards, everything else towards the centre
      model.group.rotation.y = b.b === Building.TownHall ? -Math.PI / 2 : Math.atan2(-b.x, -b.z) - Math.PI / 2;
      this.scene.add(model.group);
      const rubble = rubbleModel(b.r * S * 0.85, b.id + 3, tierOf(b.b, b.level) ? "stone" : "wood");
      rubble.position.copy(pos);
      rubble.visible = false;
      this.scene.add(rubble);
      const bar = new THREE.Group();
      const bg = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.32), new THREE.MeshBasicMaterial({ color: "#14110d", transparent: true, opacity: 0.75, depthWrite: false }));
      const fill = new THREE.Mesh(new THREE.PlaneGeometry(2.86, 0.2).translate(1.43, 0, 0), new THREE.MeshBasicMaterial({ color: "#d9483b", depthWrite: false }));
      fill.position.set(-1.43, 0, 0.01);
      bar.add(bg, fill);
      bar.position.set(pos.x, model.height + 1.2, pos.z);
      bar.visible = false;
      bar.renderOrder = 5;
      this.scene.add(bar);
      this.buildings.set(b.id, { model, rubble, bar, fill, pos, r: b.r * S, nextSmoke: 0 });

      if (b.b === Building.Tower) {
        const archer = createProceduralUnit(Unit.Archer, this.opts.defender, 999);
        const tier = tierOf(b.b, b.level);
        archer.root.position.set(pos.x, tier === 0 ? 7.11 : tier === 1 ? 9.0 : 11.5, pos.z);
        this.scene.add(archer.root);
        this.towerArcher = archer;
      }
    }
    if (this.sim.wall.length) {
      this.wall = new WallRing(WALL_R * S, this.sim.setup.levels[Building.Wall], WALL_SEGMENTS, this.opts.seed);
      this.scene.add(this.wall.group);
    }
    // The view can be rebuilt mid-battle (graphics change): show damage done so far.
    for (const b of this.sim.buildings) {
      if (b.hp > 0) continue;
      const slot = this.buildings.get(b.id)!;
      slot.model.group.visible = false;
      slot.rubble.visible = true;
    }
    this.sim.wall.forEach((hp, i) => hp <= 0 && this.wall?.breach(i));
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.effects.setViewport(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  // ---------------------------------------------------------------- public controls

  setCameraMode(m: CameraMode, fromUser = false) {
    this.mode = m;
    const now = performance.now();
    if (m === "strategic") this.goal = { target: new THREE.Vector3(0, 0, 4), dist: 84, polar: 1.0, until: now + 1400 };
    else if (m === "tactical") this.goal = { target: this.focusPoint(), dist: 34, polar: 1.0, until: now + 1200 };
    else {
      this.cine.focus.copy(this.focusPoint());
      this.cine.az = this.spherical().theta;
      this.goal = null;
    }
    if (fromUser) this.opts.onCameraMode?.(m);
  }

  setSelected(squad: number | null) {
    this.selected = squad;
  }

  setDeploying(on: boolean) {
    this.deploying = on;
    this.deployFill.visible = on;
    if (!on) this.ghost.visible = false;
    this.renderer.domElement.style.cursor = on ? "crosshair" : "";
  }

  setTargeting(on: boolean) {
    this.targeting = on;
    this.renderer.domElement.style.cursor = on ? "crosshair" : "";
  }

  markMove(x: number, z: number) {
    this.moveMark.position.set(x * S, this.env.ground.heightAt(x * S, z * S) + 0.08, z * S);
    this.moveMarkT = 0;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.onKey);
    this.controls.dispose();
    for (const u of this.units.values()) u.vis.dispose?.();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  // ---------------------------------------------------------------- input

  private ndc(e: PointerEvent): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private ray(e: PointerEvent): THREE.Ray {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(this.ndc(e), this.camera);
    return rc.ray;
  }

  private groundHit(ray: THREE.Ray): THREE.Vector3 | null {
    let h = 0;
    const p = new THREE.Vector3();
    for (let i = 0; i < 5; i++) {
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -h);
      if (!ray.intersectPlane(plane, p)) return null;
      h = this.env.ground.heightAt(p.x, p.z);
    }
    return p;
  }

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY };
  };

  private onUp = (e: PointerEvent) => {
    if (!this.down) return;
    const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
    this.down = null;
    if (moved > 6) return;
    this.opts.onPick(this.pick(e));
  };

  private onMove = (e: PointerEvent) => {
    if (this.targeting && !this.deploying) {
      this.renderer.domElement.style.cursor = this.pick(e).building !== undefined ? "pointer" : "crosshair";
      return;
    }
    if (!this.deploying) return;
    const g = this.groundHit(this.ray(e));
    if (!g) {
      this.ghost.visible = false;
      return;
    }
    const ok = this.sim.canDeployAt(Math.round(g.x / S), Math.round(g.z / S));
    this.ghost.visible = true;
    this.ghost.position.set(g.x, g.y + 0.1, g.z);
    (this.ghost.material as THREE.MeshBasicMaterial).color.set(ok ? "#7fd36b" : "#d9483b");
  };

  private onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    const k = e.key.toLowerCase();
    if (!["w", "a", "s", "d", "q", "e", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) return;
    if (e.type === "keydown") this.keys.add(k);
    else this.keys.delete(k);
  };

  private pick(e: PointerEvent): Pick {
    const ray = this.ray(e);
    const out: Pick = {};
    // soldiers first (attackers only: those are the ones you command)
    let best = Infinity;
    const c = new THREE.Vector3();
    for (const u of this.sim.units) {
      if (!u.alive || u.team !== 0) continue;
      const slot = this.units.get(u.id);
      if (!slot) continue;
      const big = u.kind === Unit.Cavalry || u.kind === Unit.Catapult;
      c.copy(slot.vis.root.position).setY(slot.vis.root.position.y + (big ? 1.3 : 1));
      const d = ray.distanceSqToPoint(c);
      const r = big ? 1.6 : 1.0;
      if (d < r * r) {
        const along = c.distanceTo(ray.origin);
        if (along < best) {
          best = along;
          out.squad = u.squad;
        }
      }
    }
    for (const b of this.sim.buildings) {
      if (b.hp <= 0) continue;
      const slot = this.buildings.get(b.id)!;
      c.copy(slot.pos).setY(slot.model.height * 0.4);
      const r = Math.max(slot.r, slot.model.height * 0.45);
      if (ray.distanceSqToPoint(c) < r * r) {
        out.building = b.id;
        break;
      }
    }
    const g = this.groundHit(ray);
    if (g) {
      const x = Math.round(g.x / S);
      const z = Math.round(g.z / S);
      out.ground = { x, z, deployable: this.sim.canDeployAt(x, z) };
    }
    return out;
  }

  // ---------------------------------------------------------------- frame

  private frame = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    WORLD_TIME.value += dt;

    // advance the simulation at a fixed rate
    const step = 1 / TICK_HZ;
    this.acc += dt * this.speed;
    let n = 0;
    while (this.acc >= step && !this.sim.ended && n < 8) {
      this.sim.step();
      this.handleEvents();
      this.acc -= step;
      n++;
    }
    if (this.sim.ended) this.acc = Math.min(this.acc, step);
    const alpha = this.sim.ended ? 1 : this.acc / step;
    const simT = (this.sim.tick + alpha) / TICK_HZ;
    const simDt = dt * (this.sim.ended ? 1 : this.speed);

    this.syncUnits(alpha, simT, simDt);
    this.syncBuildings(simT, dt);
    this.syncProjectiles(alpha);
    this.syncOverlays(dt);
    this.updateCamera(dt, now);
    this.env.update(dt, this.controls.target);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera);
  };

  private handleEvents() {
    for (const ev of this.sim.events) {
      if (ev.type === "hit") {
        const b = this.sim.buildings.find((x) => x.x === ev.x && x.z === ev.z);
        const y = b ? this.buildings.get(b.id)!.model.height * 0.5 : 1.1;
        const p = new THREE.Vector3(ev.x * S, this.env.ground.heightAt(ev.x * S, ev.z * S) + y, ev.z * S);
        if (ev.big) this.effects.dust(p, true);
        else this.effects.sparks(p, b ? 3 : 5);
      } else if (ev.type === "destroyed") {
        const slot = this.buildings.get(ev.building)!;
        slot.model.group.visible = false;
        slot.rubble.visible = true;
        slot.bar.visible = false;
        this.effects.collapse(slot.pos, slot.r);
        if (this.mode === "cinematic") {
          this.cine.focus.copy(slot.pos);
          this.cine.hold = 3.5;
        }
      } else if (ev.type === "wallBreached") {
        this.wall?.breach(ev.segment);
        const [x, z] = WALL_SEG_POS[ev.segment];
        this.effects.collapse(new THREE.Vector3(x * S, 0, z * S), 2.5);
      } else if (ev.type === "towerShot") {
        this.towerArcherShot = this.sim.tick / TICK_HZ;
      } else if (ev.type === "death") {
        const u = this.sim.unit(ev.unit);
        if (u) this.effects.dust(new THREE.Vector3(u.x * S, 0.2, u.z * S));
      }
    }
  }

  private syncUnits(alpha: number, simT: number, dt: number) {
    for (const u of this.sim.units) {
      let slot = this.units.get(u.id);
      if (!slot) {
        if (u.retreated) continue;
        const look = u.team === 0 ? this.opts.attacker : this.opts.defender;
        const vis = this.mixamo?.create(u.kind, look, u.id) ?? createProceduralUnit(u.kind, look, u.id);
        this.scene.add(vis.root);
        slot = { vis, yaw: Math.atan2(u.fx, u.fz), lastHp: u.hp, hitAt: -10 };
        this.units.set(u.id, slot);
      }
      if (u.retreated) {
        slot.vis.root.visible = false;
        continue;
      }
      if (u.hp < slot.lastHp) slot.hitAt = simT;
      slot.lastHp = u.hp;
      const x = (u.px + (u.x - u.px) * alpha) * S;
      const z = (u.pz + (u.z - u.pz) * alpha) * S;
      slot.vis.root.position.set(x, this.env.ground.heightAt(x, z), z);
      if (u.alive) {
        const want = Math.atan2(u.fx, u.fz);
        let d = want - slot.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        slot.yaw += d * Math.min(1, dt * 10);
        slot.vis.root.rotation.y = slot.yaw;
      }
      const dead = !u.alive;
      slot.vis.update(dt, {
        moving: u.alive && u.moving,
        speed: (KINDS[u.kind].speed * TICK_HZ) / 100,
        attackT: simT - u.lastAttack / TICK_HZ,
        hitT: simT - slot.hitAt,
        dead,
        deadT: dead ? simT - u.diedAt / TICK_HZ : 0,
        victory: this.victory && u.team === 0,
      });
    }
    if (this.towerArcher) {
      const tower = this.sim.buildings.find((b) => b.b === Building.Tower);
      const alive = !!tower && tower.hp > 0;
      this.towerArcher.root.visible = alive;
      if (alive) {
        const target = this.nearestAttacker(tower!.x, tower!.z);
        if (target) this.towerArcher.root.rotation.y = Math.atan2(target.x - tower!.x, target.z - tower!.z);
        this.towerArcher.update(dt, { moving: false, speed: 0, attackT: simT - this.towerArcherShot, hitT: 9, dead: false, deadT: 0, victory: false });
      }
    }
  }

  private nearestAttacker(x: number, z: number) {
    let best = null as null | { x: number; z: number };
    let bd = Infinity;
    for (const u of this.sim.units) {
      if (!u.alive || u.team !== 0) continue;
      const d = (u.x - x) ** 2 + (u.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = u;
      }
    }
    return best;
  }

  private syncBuildings(simT: number, dt: number) {
    for (const b of this.sim.buildings) {
      const slot = this.buildings.get(b.id)!;
      const k = b.hp / b.maxHp;
      slot.model.spin && (slot.model.spin.rotation.z += dt * 0.6);
      if (b.hp > 0 && k < 1) {
        slot.bar.visible = true;
        slot.bar.quaternion.copy(this.camera.quaternion);
        slot.fill.scale.x = Math.max(0.001, k);
        (slot.fill.material as THREE.MeshBasicMaterial).color.set(k > 0.5 ? "#d9a13b" : "#d9483b");
      }
      slot.nextSmoke -= dt;
      if (slot.nextSmoke > 0) continue;
      slot.nextSmoke = 0.18;
      if (b.hp > 0) {
        for (const s of slot.model.smoke) this.effects.smokePuff(s.clone().applyMatrix4(slot.model.group.matrixWorld), 0, 0.8);
        if (k < 0.6) this.effects.smokePuff(slot.pos.clone().setY(slot.model.height * 0.6), 0.6, 1.1);
        if (k < 0.35) for (let i = 0; i < 2; i++) this.effects.fire(slot.pos.clone().setY(slot.model.height * 0.4), 1.1);
      } else {
        const since = simT - b.destroyedAt / TICK_HZ;
        if (since < 8) for (let i = 0; i < 2; i++) this.effects.fire(slot.pos.clone().setY(0.4), 1.3);
        if (since < 40) this.effects.smokePuff(slot.pos.clone().setY(0.6), 0.8, 1.4);
      }
    }
  }

  private syncProjectiles(alpha: number) {
    const things: FlyingThing[] = this.sim.projectiles.map((p) => {
      const fromBuilding = p.team === 1;
      const fromY = fromBuilding ? 8 : p.kind === "boulder" ? 2.2 : 1.5;
      const tgt = p.target.t === "b" ? this.buildings.get(p.target.id) : undefined;
      const toY = tgt ? tgt.model.height * 0.45 : p.target.t === "w" ? 2 : 1.1;
      return {
        id: p.id,
        kind: p.kind,
        from: new THREE.Vector3(p.fromX * S, this.env.ground.heightAt(p.fromX * S, p.fromZ * S) + fromY, p.fromZ * S),
        to: new THREE.Vector3(p.toX * S, this.env.ground.heightAt(p.toX * S, p.toZ * S) + toY, p.toZ * S),
        t0: p.launch,
        t1: p.arrive,
      };
    });
    this.projectiles.sync(things, this.sim.tick - 1 + alpha);
  }

  private syncOverlays(dt: number) {
    // selected squad rings
    let i = 0;
    const m = new THREE.Matrix4();
    if (this.selected !== null) {
      const sq = this.sim.squads[this.selected];
      for (const id of sq?.units ?? []) {
        const u = this.sim.unit(id);
        const slot = this.units.get(id);
        if (!u || !u.alive || !slot) continue;
        const p = slot.vis.root.position;
        m.makeScale(u.kind >= 2 ? 1.8 : 1, 1, u.kind >= 2 ? 1.8 : 1).setPosition(p.x, p.y + 0.06, p.z);
        this.selRings.setMatrixAt(i++, m);
      }
      const f = sq && sq.order === "focus" ? this.sim.buildings[sq.focus] : null;
      this.focusRing.visible = !!f && f.hp > 0;
      if (f) {
        const slot = this.buildings.get(f.id)!;
        this.focusRing.position.set(slot.pos.x, 0.1, slot.pos.z);
        this.focusRing.scale.setScalar(slot.r + 1.2);
        this.focusRing.rotation.y += dt * 0.8;
      }
    } else this.focusRing.visible = false;
    this.selRings.count = i;
    this.selRings.instanceMatrix.needsUpdate = true;

    this.moveMarkT += dt;
    this.moveMark.visible = this.moveMarkT < 1.4;
    if (this.moveMark.visible) {
      this.moveMark.scale.setScalar(1 + this.moveMarkT * 1.4);
      (this.moveMark.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - this.moveMarkT / 1.4);
    }
    const zm = this.deployZone.material as THREE.MeshBasicMaterial;
    zm.opacity = this.deploying ? 0.55 + Math.sin(WORLD_TIME.value * 4) * 0.2 : 0.38;
  }

  // ---------------------------------------------------------------- camera

  private spherical(): THREE.Spherical {
    return new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
  }

  private focusPoint(): THREE.Vector3 {
    if (this.selected !== null) {
      const sq = this.sim.squads[this.selected];
      const alive = (sq?.units ?? []).map((id) => this.sim.unit(id)!).filter((u) => u && u.alive);
      if (alive.length) {
        const c = new THREE.Vector3();
        for (const u of alive) c.add(new THREE.Vector3(u.x * S, 0, u.z * S));
        return c.divideScalar(alive.length);
      }
    }
    // where the fighting is
    const busy = this.sim.units.filter((u) => u.alive && u.team === 0 && this.sim.tick - u.lastAttack < 15);
    const set = busy.length ? busy : this.sim.units.filter((u) => u.alive && u.team === 0);
    if (!set.length) return new THREE.Vector3(0, 0, 0);
    const c = new THREE.Vector3();
    for (const u of set) c.add(new THREE.Vector3(u.x * S, 0, u.z * S));
    return c.divideScalar(set.length);
  }

  private updateCamera(dt: number, now: number) {
    const target = this.controls.target;
    // keyboard: WASD / arrows pan, Q/E rotate
    if (this.keys.size) {
      const sph = this.spherical();
      const fwd = new THREE.Vector3(-Math.sin(sph.theta), 0, -Math.cos(sph.theta));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const v = new THREE.Vector3();
      const sp = 0.6 * sph.radius * dt;
      if (this.keys.has("w") || this.keys.has("arrowup")) v.add(fwd);
      if (this.keys.has("s") || this.keys.has("arrowdown")) v.sub(fwd);
      if (this.keys.has("d") || this.keys.has("arrowright")) v.add(right);
      if (this.keys.has("a") || this.keys.has("arrowleft")) v.sub(right);
      if (v.lengthSq()) {
        v.normalize().multiplyScalar(sp);
        target.add(v);
        this.camera.position.add(v);
      }
      const rot = (this.keys.has("q") ? 1 : 0) - (this.keys.has("e") ? 1 : 0);
      if (rot) {
        sph.theta += rot * dt * 1.2;
        this.camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(sph));
      }
    }

    const ease = 1 - Math.exp(-dt * 3.2);
    if (this.mode === "tactical" && this.goal) this.goal.target.copy(this.focusPoint());
    if (this.mode === "tactical" && !this.goal && (this.selected !== null)) {
      // keep following the selected squad, the player keeps zoom and angle
      const f = this.focusPoint();
      const d = f.sub(target).multiplyScalar(ease * 0.6);
      target.add(d);
      this.camera.position.add(d);
    }
    if (this.goal) {
      const sph = this.spherical();
      const d = this.goal.target.clone().sub(target).multiplyScalar(ease);
      target.add(d);
      sph.radius += (this.goal.dist - sph.radius) * ease;
      sph.phi += (this.goal.polar - sph.phi) * ease;
      this.camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(sph));
      if (now > this.goal.until) this.goal = null;
    }
    if (this.mode === "cinematic") {
      this.cine.hold -= dt;
      if (this.cine.hold <= 0) this.cine.focus.lerp(this.focusPoint(), ease * 0.5);
      this.cine.az += dt * 0.09;
      target.lerp(this.cine.focus, ease);
      const sph = this.spherical();
      sph.theta = this.cine.az;
      sph.radius += ((this.cine.hold > 0 ? 22 : 27) - sph.radius) * ease;
      sph.phi += (1.12 - sph.phi) * ease;
      this.camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(sph));
    }
    // keep the view over the battlefield
    const lim = FIELD * S + 10;
    const cx = THREE.MathUtils.clamp(target.x, -lim, lim) - target.x;
    const cz = THREE.MathUtils.clamp(target.z, -lim, lim) - target.z;
    if (cx || cz) {
      target.x += cx;
      target.z += cz;
      this.camera.position.x += cx;
      this.camera.position.z += cz;
    }
    this.controls.update();
  }
}
