import * as THREE from "three";
import { FORESTS } from "../../game/war";
import {
  SHOOTER_MAPS,
  type ShooterMapId,
  type ShooterObstacle,
  type ShooterPlayerState,
  type ShooterSnapshot,
} from "../../game/shooter";
import { lowTree, houseRoof, houseWalls } from "./models";
import { makeTrooper, type Trooper } from "./trooper";
import { battleQualityLevel, quality } from "../quality";
import { pbr, plain, rand } from "../kit";

interface Tracer {
  line: THREE.Line;
  expires: number;
}

export class ShooterView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(54, 1, 0.1, 900);
  private readonly models: [[Trooper, Trooper], [Trooper, Trooper]];
  private readonly flashes: [THREE.Mesh, THREE.Mesh];
  private readonly mapId: ShooterMapId;
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly privateMaterials = new Set<THREE.Material>();
  private readonly privateTextures = new Set<THREE.Texture>();
  private readonly tracers: Tracer[] = [];
  private readonly cameraTarget = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly dummy = new THREE.Object3D();
  private readonly deathAge = [0, 0];
  private readonly flashUntil = [0, 0];
  private snapshot: ShooterSnapshot | null = null;
  private previous: ShooterSnapshot | null = null;
  private receivedAt = 0;
  private look = { yaw: 0, pitch: 0, aim: false };
  private raf = 0;
  private lastFrame = 0;
  private resizeObserver?: ResizeObserver;
  private disposed = false;
  private localSeat: 0 | 1;

  constructor(private host: HTMLElement, mapId: ShooterMapId, seat: 0 | 1) {
    this.mapId = mapId;
    this.localSeat = seat;
    const q = quality(battleQualityLevel());
    this.renderer = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(q.pixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = mapId === "dustline" ? 1.0 : 0.92;
    this.renderer.shadowMap.enabled = q.shadows > 0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = "shooter-canvas";
    this.host.appendChild(this.renderer.domElement);

    const colors = {
      field: { sky: "#a9bac5", fog: "#a9bac5", ground: "#89966b" },
      industrial: { sky: "#8e9ba1", fog: "#8e9ba1", ground: "#666b68" },
      desert: { sky: "#d8b98e", fog: "#d8b98e", ground: "#b79b70" },
    }[SHOOTER_MAPS[mapId].theme];
    this.scene.background = new THREE.Color(colors.sky);
    this.scene.fog = new THREE.Fog(colors.fog, mapId === "frontline" ? 105 : 75, mapId === "frontline" ? 360 : 190);
    this.scene.add(new THREE.HemisphereLight("#d9e5ed", mapId === "dustline" ? "#6d5136" : "#374238", 1.45));
    const sun = new THREE.DirectionalLight("#fff1d6", 2.2);
    sun.position.set(-28, 48, 34);
    sun.castShadow = q.shadows > 0;
    if (sun.castShadow) {
      sun.shadow.mapSize.set(q.shadows, q.shadows);
      sun.shadow.camera.left = -100;
      sun.shadow.camera.right = 100;
      sun.shadow.camera.top = 100;
      sun.shadow.camera.bottom = -100;
      sun.shadow.bias = -0.0004;
    }
    this.scene.add(sun, sun.target);

    this.buildGround(colors.ground);
    this.buildMap();
    this.models = [
      [makeTrooper(0, "rifle", 0, false), makeTrooper(0, "marksman", 0, false)],
      [makeTrooper(1, "rifle", 1, false), makeTrooper(1, "marksman", 0, false)],
    ];
    this.models.forEach((weapons) => weapons.forEach((model, weapon) => {
      model.root.visible = weapon === 0;
      this.scene.add(model.root);
    }));
    const flashGeo = this.track(new THREE.SphereGeometry(0.13, 8, 6));
    const flashMats = [
      new THREE.MeshBasicMaterial({ color: "#ffbd56", transparent: true, opacity: 0.95 }),
      new THREE.MeshBasicMaterial({ color: "#ffbd56", transparent: true, opacity: 0.95 }),
    ];
    flashMats.forEach((material) => this.ownMaterial(material));
    this.flashes = [new THREE.Mesh(flashGeo, flashMats[0]), new THREE.Mesh(flashGeo, flashMats[1])];
    for (const m of this.flashes) {
      m.visible = false;
      this.scene.add(m);
    }
    this.fit();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.fit());
      this.resizeObserver.observe(host);
    } else window.addEventListener("resize", this.fit);
    this.camera.position.set(seat === 0 ? -53 : 53, 2.4, -4);
    this.setLook(seat === 0 ? Math.PI / 2 : -Math.PI / 2, 0, false);
    this.loop();
  }

  setLook(yaw: number, pitch: number, aim: boolean) {
    this.look = { yaw, pitch, aim };
  }

  setSnapshot(snapshot: ShooterSnapshot) {
    this.previous = this.snapshot;
    this.snapshot = snapshot;
    this.receivedAt = performance.now();
    for (const event of snapshot.events) {
      if (event.type !== "shot") continue;
      this.flashes[event.player].position.set(event.x + Math.sin(event.yaw) * 0.65, 1.38, event.z + Math.cos(event.yaw) * 0.65);
      this.flashes[event.player].scale.setScalar(event.weapon === 1 ? 1.35 : 1);
      (this.flashes[event.player].material as THREE.MeshBasicMaterial).color.set(event.weapon === 1 ? "#fff0bc" : "#ffbd56");
      this.flashes[event.player].visible = true;
      this.flashUntil[event.player] = performance.now() + 72;
      const end = new THREE.Vector3(
        event.x + Math.sin(event.yaw) * Math.cos(event.pitch) * 38,
        1.38 + Math.sin(event.pitch) * 38,
        event.z + Math.cos(event.yaw) * Math.cos(event.pitch) * 38,
      );
      const geometry = this.track(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(event.x, 1.38, event.z),
        end,
      ]));
      const color = event.weapon === 1 ? "#ffe0a3" : event.player === 0 ? "#acd9ff" : "#ffb59d";
      const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.86 });
      this.ownMaterial(material);
      const line = new THREE.Line(geometry, material);
      this.scene.add(line);
      this.tracers.push({ line, expires: performance.now() + 85 });
    }
  }

  private track<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.add(geometry);
    return geometry;
  }

  private ownMaterial<T extends THREE.Material>(material: T): T {
    this.privateMaterials.add(material);
    return material;
  }

  private fit = () => {
    if (this.disposed) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.fov = width / height < 0.85 ? 60 : this.look.aim ? 43 : 54;
    this.camera.updateProjectionMatrix();
  };

  private buildGround(color: string) {
    const map = SHOOTER_MAPS[this.mapId];
    const width = this.mapId === "frontline" ? 1500 : map.halfWidth * 2 + 40;
    const depth = this.mapId === "frontline" ? 1100 : map.halfDepth * 2 + 40;
    const geometry = this.track(new THREE.PlaneGeometry(width, depth, this.mapId === "frontline" ? 90 : 50, this.mapId === "frontline" ? 66 : 36));
    geometry.rotateX(-Math.PI / 2);
    const material = this.ownMaterial(
      (this.mapId === "frontline" ? pbr("leafy_grass", { tint: "#a2ad7b", rough: 1 }) : plain(color, 0.95)).clone(),
    );
    if (material.map) {
      material.map = material.map.clone();
      material.map.wrapS = material.map.wrapT = THREE.RepeatWrapping;
      material.map.repeat.set(width / 8, depth / 8);
      material.map.needsUpdate = true;
      this.privateTextures.add(material.map);
    }
    material.color = new THREE.Color(this.mapId === "frontline" ? "#a2ad7b" : color);
    const ground = new THREE.Mesh(geometry, material);
    ground.receiveShadow = true;
    this.scene.add(ground);

    if (this.mapId === "frontline") {
      const roadMat = this.ownMaterial(plain("#81775f", 0.95).clone());
      const across = this.track(new THREE.PlaneGeometry(map.halfWidth * 2, 4));
      across.rotateX(-Math.PI / 2);
      const roadA = new THREE.Mesh(across, roadMat);
      roadA.position.y = 0.025;
      this.scene.add(roadA);
      const north = this.track(new THREE.PlaneGeometry(3.2, map.halfDepth * 2));
      north.rotateX(-Math.PI / 2);
      const roadB = new THREE.Mesh(north, roadMat);
      roadB.position.y = 0.03;
      this.scene.add(roadB);
    } else if (this.mapId === "ironclad-yard") {
      this.addBox(map.halfWidth * 2, 0.05, 2.6, "#555b58", 0.03, 0, 0);
      for (const z of [-8, 8]) this.addBox(map.halfWidth * 1.7, 0.04, 0.18, "#c8a651", 0.05, 0, z);
    } else {
      for (const z of [-22, -15, 15, 22]) {
        const road = this.track(new THREE.PlaneGeometry(map.halfWidth * 1.8, 1.5));
        road.rotateX(-Math.PI / 2);
        const path = new THREE.Mesh(road, this.ownMaterial(plain("#b59a72", 1).clone()));
        path.position.set(0, 0.035, z);
        this.scene.add(path);
      }
    }
  }

  private buildMap() {
    const map = SHOOTER_MAPS[this.mapId];
    if (this.mapId === "frontline") this.buildForest();
    for (const prop of map.obstacles) this.buildProp(prop);
    if (this.mapId === "ironclad-yard") this.buildYardBackdrop();
    if (this.mapId === "dustline") this.buildDesertBackdrop();
  }

  private buildForest() {
    const broad = this.track(lowTree("broadleaf", 1));
    const pine = this.track(lowTree("pine", 0));
    const mat = this.ownMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    const broadMesh = new THREE.InstancedMesh(broad, mat, 220);
    const pineMesh = new THREE.InstancedMesh(pine, mat, 100);
    const rng = rand(771);
    let bCount = 0;
    let pCount = 0;
    for (const forest of FORESTS) {
      const cx = forest.x / 100;
      const cz = forest.z / 100;
      const radius = forest.r / 100;
      const n = Math.min(64, Math.round((Math.PI * radius * radius) / 30));
      for (let i = 0; i < n; i++) {
        const angle = rng() * Math.PI * 2;
        const distance = Math.sqrt(rng()) * radius;
        this.dummy.position.set(cx + Math.cos(angle) * distance, 0, cz + Math.sin(angle) * distance);
        this.dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        const scale = 0.68 + rng() * 0.52;
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        if (rng() > 0.28 && bCount < 220) broadMesh.setMatrixAt(bCount++, this.dummy.matrix);
        else if (pCount < 100) pineMesh.setMatrixAt(pCount++, this.dummy.matrix);
      }
    }
    broadMesh.count = bCount;
    pineMesh.count = pCount;
    broadMesh.castShadow = pineMesh.castShadow = false;
    this.scene.add(broadMesh, pineMesh);
  }

  private buildProp(prop: ShooterObstacle) {
    if (prop.kind === "house") {
      const walls = new THREE.Mesh(
        this.track(houseWalls()),
        this.ownMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })),
      );
      const roof = new THREE.Mesh(
        this.track(houseRoof()),
        this.ownMaterial(pbr("clay_roof_tiles_02", { tint: "#9b5948", rough: 0.9 }).clone()),
      );
      walls.position.set(prop.x, 0, prop.z);
      roof.position.set(prop.x, 0, prop.z);
      walls.castShadow = roof.castShadow = true;
      walls.receiveShadow = true;
      this.scene.add(walls, roof);
      return;
    }
    if (prop.kind === "sandbag") {
      const rows = Math.max(1, Math.round(prop.height / 0.38));
      for (let row = 0; row < rows; row++) {
        const z = prop.z + (row % 2 ? 0.08 : -0.08);
        this.addBox(prop.width + 0.1, 0.34, Math.min(0.58, prop.depth), row % 2 ? "#81765f" : prop.color, row * 0.32 + 0.17, prop.x, z);
      }
      return;
    }
    if (prop.kind === "rock") {
      const geometry = this.track(new THREE.DodecahedronGeometry(1, 1));
      const rock = new THREE.Mesh(geometry, this.ownMaterial(plain(prop.color, 0.96).clone()));
      rock.position.set(prop.x, prop.height * 0.38, prop.z);
      rock.scale.set(prop.width * 0.54, prop.height * 0.62, prop.depth * 0.54);
      rock.rotation.set(0.08, prop.x * 0.03, 0.04);
      rock.castShadow = rock.receiveShadow = true;
      this.scene.add(rock);
      return;
    }
    this.addBox(prop.width, prop.height, prop.depth, prop.color, prop.height / 2, prop.x, prop.z);
    if (prop.kind === "container") {
      const railY = prop.height * 0.42;
      for (const x of [-prop.width * 0.48, prop.width * 0.48]) {
        this.addBox(0.13, prop.height, 0.13, "#a9aaa0", prop.height / 2, prop.x + x, prop.z - prop.depth / 2 - 0.03);
      }
      this.addBox(prop.width * 0.93, 0.13, 0.13, "#202b2c", railY, prop.x, prop.z - prop.depth / 2 - 0.04);
    } else if (prop.kind === "wreck") {
      const wheel = this.track(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 10));
      const rubber = this.ownMaterial(plain("#242522", 0.9).clone());
      for (const x of [-prop.width * 0.34, prop.width * 0.34]) {
        const mesh = new THREE.Mesh(wheel, rubber);
        mesh.rotation.z = Math.PI / 2;
        mesh.position.set(prop.x + x, 0.46, prop.z + prop.depth * 0.3);
        this.scene.add(mesh);
      }
    } else if (prop.kind === "gantry") {
      for (const x of [-prop.width / 2, prop.width / 2]) {
        this.addBox(0.18, 4.2, 0.18, "#333936", 2.1, prop.x + x, prop.z);
      }
      this.addBox(prop.width + 2.2, 0.22, 0.2, "#333936", 4.2, prop.x, prop.z);
    }
  }

  private buildYardBackdrop() {
    const map = SHOOTER_MAPS[this.mapId];
    for (const x of [-map.halfWidth + 2, map.halfWidth - 2]) {
      this.addBox(1.3, 4.8, map.halfDepth * 2, "#484e4c", 2.4, x, 0);
    }
    for (const z of [-map.halfDepth + 2, map.halfDepth - 2]) {
      this.addBox(map.halfWidth * 2, 4.8, 1.3, "#454a48", 2.4, 0, z);
    }
    for (const x of [-25, 25]) {
      this.addBox(0.35, 7, 0.35, "#4b504d", 3.5, x, 0);
      this.addBox(8, 0.25, 0.25, "#4b504d", 6.7, x, 0);
    }
  }

  private buildDesertBackdrop() {
    const map = SHOOTER_MAPS[this.mapId];
    const rng = rand(3217);
    for (let i = 0; i < 32; i++) {
      const edgeX = (rng() < 0.5 ? -1 : 1) * (map.halfWidth + 12 + rng() * 35);
      const edgeZ = (rng() * 2 - 1) * (map.halfDepth + 18);
      const geometry = this.track(new THREE.DodecahedronGeometry(1, 0));
      const mound = new THREE.Mesh(geometry, this.ownMaterial(plain(i % 2 ? "#a78960" : "#927450", 1).clone()));
      mound.position.set(edgeX, 2.4 + rng() * 3, edgeZ);
      mound.scale.set(8 + rng() * 15, 4 + rng() * 7, 9 + rng() * 13);
      mound.castShadow = true;
      this.scene.add(mound);
    }
  }

  private addBox(width: number, height: number, depth: number, color: string, y: number, x: number, z: number) {
    const geometry = this.track(new THREE.BoxGeometry(width, height, depth));
    const material = this.ownMaterial(plain(color, color.startsWith("#3") ? 0.55 : 0.87, color === "#a9aaa0" ? 0.6 : 0.05).clone());
    const box = new THREE.Mesh(geometry, material);
    box.position.set(x, y, z);
    box.castShadow = true;
    box.receiveShadow = true;
    this.scene.add(box);
    return box;
  }

  private animateActor(seat: 0 | 1, p: ShooterPlayerState, previous: ShooterPlayerState | undefined, dt: number) {
    this.models[seat].forEach((model, weapon) => { model.root.visible = weapon === p.weapon; });
    const actor = this.models[seat][p.weapon];
    actor.root.position.set(p.x, 0, p.z);
    actor.root.rotation.y = p.yaw;
    const speed = previous ? Math.hypot(p.x - previous.x, p.z - previous.z) / Math.max(dt, 0.016) : 0;
    const alive = p.health > 0;
    this.deathAge[seat] = alive ? 0 : this.deathAge[seat] + dt;
    actor.update({
      alive,
      deadFor: this.deathAge[seat],
      moving: alive && p.moving,
      speed: Math.min(7, speed),
      aim: 0,
      aiming: p.aiming,
      crouch: p.crouch,
      reload: p.reloadTicks > 0 ? 0.5 : -1,
      shotAge: p.shotAge,
      hitAge: p.hitAge,
      fall: seat === 0 ? 1 : -1,
    }, dt);
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    const current = this.snapshot;
    if (current) {
      const alpha = Math.min(1, (now - this.receivedAt) / 66);
      const previous = this.previous;
      const seat = this.localSeat;
      const me = current.players[seat];
      const from = previous?.players[seat] ?? me;
      const px = THREE.MathUtils.lerp(from.x, me.x, alpha);
      const pz = THREE.MathUtils.lerp(from.z, me.z, alpha);
      const pyaw = from.yaw + Math.atan2(Math.sin(me.yaw - from.yaw), Math.cos(me.yaw - from.yaw)) * alpha;
      const ppitch = THREE.MathUtils.lerp(from.pitch, me.pitch, alpha);
      const fx = Math.sin(this.look.yaw);
      const fz = Math.cos(this.look.yaw);
      const shoulder = Math.cos(this.look.yaw);
      const shoulderZ = -Math.sin(this.look.yaw);
      const distance = this.look.aim ? 2.25 : 3.8;
      if (this.look.aim) {
        this.camera.position.set(px + fx * 0.12, me.crouch ? 1.25 : 1.55, pz + fz * 0.12);
      } else {
        this.camera.position.set(px - fx * distance + shoulder * 0.52, me.crouch ? 1.65 : 2.05, pz - fz * distance + shoulderZ * 0.52);
      }
      this.dir.set(Math.sin(this.look.yaw) * Math.cos(this.look.pitch), Math.sin(this.look.pitch), Math.cos(this.look.yaw) * Math.cos(this.look.pitch));
      this.cameraTarget.copy(this.camera.position).addScaledVector(this.dir, 90);
      this.camera.lookAt(this.cameraTarget);
      this.camera.fov = this.look.aim ? (this.camera.aspect < 0.85 ? 48 : 43) : (this.camera.aspect < 0.85 ? 60 : 54);
      this.camera.updateProjectionMatrix();
      this.animateActor(seat, { ...me, x: px, z: pz, yaw: pyaw, pitch: ppitch }, from, Math.max(dt, 0.016));
      if (this.look.aim) this.models[seat][me.weapon].root.visible = false;
      const other = (1 - seat) as 0 | 1;
      const foe = current.players[other];
      const oldFoe = previous?.players[other] ?? foe;
      const foeX = THREE.MathUtils.lerp(oldFoe.x, foe.x, alpha);
      const foeZ = THREE.MathUtils.lerp(oldFoe.z, foe.z, alpha);
      this.animateActor(other, { ...foe, x: foeX, z: foeZ }, oldFoe, Math.max(dt, 0.016));
    }
    this.flashes.forEach((flash, i) => (flash.visible = now < this.flashUntil[i]));
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      if (now < t.expires) continue;
      this.scene.remove(t.line);
      this.geometries.delete(t.line.geometry);
      t.line.geometry.dispose();
      this.privateMaterials.delete(t.line.material as THREE.Material);
      (t.line.material as THREE.Material).dispose();
      this.tracers.splice(i, 1);
    }
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    if (!this.resizeObserver) window.removeEventListener("resize", this.fit);
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.privateMaterials) material.dispose();
    for (const texture of this.privateTextures) texture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
