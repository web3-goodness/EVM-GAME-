// Battlefield environments: terrain with hills and roads, a river, forests, rocks, ruins, sky and sunlight.
// Four biomes: grassland, forest, snow and desert. Everything is generated from a seed, so the same battle
// always looks the same.

import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { grassAsset, treeAsset, type TreeKind } from "./foliage";
import { fbm2, MAT, pbr, rand, rockGeo, tex, WORLD_TIME } from "./kit";
import type { Quality } from "./quality";

export type Biome = "grassland" | "forest" | "snow" | "desert";
export const BIOMES: Biome[] = ["grassland", "forest", "snow", "desert"];
export const BIOME_LABEL: Record<Biome, string> = { grassland: "Grassland", forest: "Forest", snow: "Snowfields", desert: "Desert" };

interface BiomeSpec {
  ground: string;
  groundTint: string;
  dirtTint: string;
  hdri: string;
  sun: string;
  sunIntensity: number;
  sunDir: [number, number, number];
  fog: string;
  fogNear: number;
  fogFar: number;
  exposure: number;
  envIntensity: number;
  trees: number;
  treeKinds: TreeKind[];
  innerTrees: number;
  rocks: number;
  water: "river" | "ice" | "none";
  grass: boolean;
  /** leaf / grass hue */
  hue: number;
  ruins: boolean;
  snowfall: boolean;
  hillHeight: number;
}

const SPECS: Record<Biome, BiomeSpec> = {
  grassland: {
    ground: "leafy_grass", groundTint: "#a9bb86", dirtTint: "#b49c7e", hdri: "kloofendal_48d_partly_cloudy_puresky",
    sun: "#fff1d6", sunIntensity: 2.6, sunDir: [0.55, 0.62, 0.35], fog: "#b9c7d3", fogNear: 110, fogFar: 330,
    exposure: 0.95, envIntensity: 0.75, trees: 260, treeKinds: ["broadleaf", "broadleaf", "pine"], innerTrees: 14, rocks: 70,
    water: "river", grass: true, hue: 92, ruins: false, snowfall: false, hillHeight: 9,
  },
  forest: {
    ground: "forest_ground_04", groundTint: "#a8a98a", dirtTint: "#8f7a62", hdri: "kloofendal_48d_partly_cloudy_puresky",
    sun: "#ffe6c4", sunIntensity: 2.2, sunDir: [-0.45, 0.55, 0.5], fog: "#8fa294", fogNear: 70, fogFar: 240,
    exposure: 0.9, envIntensity: 0.6, trees: 620, treeKinds: ["pine", "pine", "broadleaf"], innerTrees: 30, rocks: 60,
    water: "river", grass: true, hue: 104, ruins: false, snowfall: false, hillHeight: 12,
  },
  snow: {
    ground: "snow_02", groundTint: "#f2f5f8", dirtTint: "#8d857c", hdri: "kloofendal_28d_misty_puresky",
    sun: "#e8f0ff", sunIntensity: 2.0, sunDir: [0.35, 0.42, -0.6], fog: "#d5dde5", fogNear: 70, fogFar: 260,
    exposure: 0.85, envIntensity: 0.85, trees: 300, treeKinds: ["snowpine", "snowpine", "dead"], innerTrees: 10, rocks: 80,
    water: "ice", grass: false, hue: 120, ruins: false, snowfall: true, hillHeight: 16,
  },
  desert: {
    ground: "aerial_sand", groundTint: "#e6c9a0", dirtTint: "#b39272", hdri: "kloofendal_48d_partly_cloudy_puresky",
    sun: "#ffe2b8", sunIntensity: 3.0, sunDir: [0.3, 0.7, 0.45], fog: "#e2cfb2", fogNear: 120, fogFar: 360,
    exposure: 0.9, envIntensity: 0.7, trees: 40, treeKinds: ["dead"], innerTrees: 4, rocks: 140,
    water: "none", grass: false, hue: 62, ruins: true, snowfall: false, hillHeight: 14,
  },
};

const WORLD = 200; // terrain size, metres
const FIELD_M = 65;

// ------------------------------------------------------------------ height

export class Ground {
  constructor(private seed: number, private spec: BiomeSpec) {}

  /** Riverbed centre line, z as a function of x (north of the field). */
  riverZ(x: number): number {
    return 74 + Math.sin(x * 0.045 + this.seed) * 5 + Math.sin(x * 0.11) * 1.5;
  }

  heightAt(x: number, z: number): number {
    const r = Math.max(Math.abs(x), Math.abs(z));
    const d = Math.hypot(x, z);
    // Base and battlefield are flat; gentle rolls in the outer field; hills beyond.
    const roll = smooth(32, 60, d) * fbm2(x * 0.03 + this.seed, z * 0.03) * 0.6;
    const hills = smooth(62, 92, r) * (fbm2(x * 0.018 + 11 + this.seed, z * 0.018 - 7, 5) * 0.6 + 0.55) * this.spec.hillHeight;
    let h = roll + hills;
    if (this.spec.water !== "none") {
      const rz = this.riverZ(x);
      const dz = Math.abs(z - rz);
      const bank = 1 - smooth(3.5, 9, dz);
      h = h * (1 - bank) - bank * 1.6;
    }
    return h;
  }

  /** How much bare earth shows (0 grass .. 1 dirt): roads, the village yard, river banks. */
  dirtAt(x: number, z: number): number {
    const d = Math.hypot(x, z);
    const n = fbm2(x * 0.12 + 3, z * 0.12 - 5) * 0.5 + 0.5;
    // the village inside the walls: trodden earth with grass patches
    let dirt = (1 - smooth(16, 27, d)) * (0.35 + n * 0.55);
    // ring path along the inside of the wall
    dirt = Math.max(dirt, (1 - smooth(1.2, 2.6, Math.abs(d - 23.5))) * 0.85);
    // a road from the south and one from the east to the gates
    const roadS = (1 - smooth(1.6, 3.4, Math.abs(x - Math.sin(z * 0.05) * 3))) * smooth(-30, -24, -z) * 0.95;
    const roadE = (1 - smooth(1.6, 3.4, Math.abs(z - Math.sin(x * 0.06) * 2.5))) * smooth(24, 30, x) * 0.95;
    dirt = Math.max(dirt, roadS, roadE);
    if (this.spec.water !== "none") dirt = Math.max(dirt, (1 - smooth(5, 9.5, Math.abs(z - this.riverZ(x)))) * 0.9);
    // worn patches across the field
    dirt = Math.max(dirt, smooth(0.62, 0.8, n) * 0.6 * smooth(30, 40, d));
    return Math.min(1, dirt);
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ------------------------------------------------------------------ the environment

export class Environment {
  readonly group = new THREE.Group();
  readonly ground: Ground;
  readonly spec: BiomeSpec;
  readonly sun: THREE.DirectionalLight;
  private snow?: THREE.Points;
  private water?: THREE.Mesh;

  constructor(
    readonly biome: Biome,
    seed: number,
    private quality: Quality,
  ) {
    this.spec = SPECS[biome];
    this.ground = new Ground(seed % 100, this.spec);
    const rnd = rand(seed * 7 + 13);

    this.group.add(this.terrain());
    if (this.spec.water !== "none") this.group.add((this.water = this.river()));
    this.group.add(...this.trees(rnd));
    this.group.add(this.rocks(rnd));
    if (this.spec.grass && quality.grass > 0) this.group.add(this.grass(rnd));
    if (this.spec.ruins) this.group.add(this.ruins(rnd));
    if (this.spec.snowfall) this.group.add((this.snow = this.snowfall(rnd)));

    // Lighting: the sky's image lights the scene; a sun adds direction and shadows.
    const [sx, sy, sz] = this.spec.sunDir;
    this.sun = new THREE.DirectionalLight(this.spec.sun, this.spec.sunIntensity);
    this.sun.position.set(sx * 120, sy * 120, sz * 120);
    this.sun.castShadow = quality.shadows > 0;
    if (quality.shadows > 0) {
      const s = this.sun.shadow;
      s.mapSize.set(quality.shadows, quality.shadows);
      const c = s.camera as THREE.OrthographicCamera;
      c.left = c.bottom = -72;
      c.right = c.top = 72;
      c.near = 10;
      c.far = 320;
      s.bias = -0.0003;
      s.normalBias = 0.035;
    }
    this.group.add(this.sun, this.sun.target);
    this.group.add(new THREE.HemisphereLight(this.spec.fog, "#4a3f30", 0.35));
  }

  /** Load the sky (HDR image) and use it for background and image-based lighting. */
  async applySky(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    scene.fog = new THREE.Fog(this.spec.fog, this.spec.fogNear, this.spec.fogFar);
    scene.background = new THREE.Color(this.spec.fog);
    renderer.toneMappingExposure = this.spec.exposure;
    const hdr = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}hdri/${this.spec.hdri}_1k.hdr`);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(hdr).texture;
    pmrem.dispose();
    scene.environment = env;
    scene.environmentIntensity = this.spec.envIntensity;
    scene.background = hdr;
    scene.backgroundIntensity = 0.9;
    scene.backgroundBlurriness = 0.02;
  }

  update(dt: number, focus: THREE.Vector3) {
    if (this.snow) {
      const p = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) - dt * (2.2 + (i % 5) * 0.25);
        if (y < 0) y += 40;
        p.setY(i, y);
        p.setX(i, p.getX(i) + Math.sin(WORLD_TIME.value * 0.6 + i) * dt * 0.4);
      }
      p.needsUpdate = true;
      this.snow.position.set(focus.x, 0, focus.z);
    }
    if (this.water) {
      const m = this.water.material as THREE.MeshStandardMaterial;
      if (m.normalMap) m.normalMap.offset.set(WORLD_TIME.value * 0.012, WORLD_TIME.value * 0.02);
    }
  }

  // ---------------------------------------------------------------- pieces

  private terrain(): THREE.Mesh {
    const seg = this.quality.terrainSegments;
    const geo = new THREE.PlaneGeometry(WORLD, WORLD, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const dirt = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.ground.heightAt(x, z));
      dirt[i] = this.ground.dirtAt(x, z);
      uv.setXY(i, x / 5, z / 5); // grass tiles every 5 m
    }
    geo.setAttribute("dirt", new THREE.BufferAttribute(dirt, 1));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: tex(this.spec.ground, "diff"),
      normalMap: tex(this.spec.ground, "nor"),
      roughnessMap: tex(this.spec.ground, "rough"),
      color: this.spec.groundTint,
    });
    const dirtMap = tex("rocky_trail", "diff");
    const dirtTint = new THREE.Color(this.spec.dirtTint);
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.dirtMap = { value: dirtMap };
      shader.uniforms.dirtTint = { value: dirtTint };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float dirt;\nvarying float vDirt;\nvarying vec3 vWPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvDirt = dirt;\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform sampler2D dirtMap; uniform vec3 dirtTint; varying float vDirt; varying vec3 vWPos;
          float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
            return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }`,
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          // break up tiling: blend a second, larger sample and a slow colour variation
          vec4 big = texture2D(map, vMapUv * 0.23);
          diffuseColor.rgb = mix(diffuseColor.rgb, big.rgb * diffuse, 0.45);
          float macro = vnoise(vWPos.xz * 0.035) * 0.6 + vnoise(vWPos.xz * 0.11) * 0.4;
          diffuseColor.rgb *= mix(0.78, 1.12, macro);
          float edge = vnoise(vWPos.xz * 0.6) * 0.35;
          float dm = smoothstep(0.25, 0.75, vDirt + edge - 0.15);
          vec3 d = texture2D(dirtMap, vMapUv * 0.8).rgb * dirtTint;
          diffuseColor.rgb = mix(diffuseColor.rgb, d, dm);`,
        );
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = "terrain";
    return mesh;
  }

  private river(): THREE.Mesh {
    const len = WORLD;
    const geo = new THREE.PlaneGeometry(len, 16, 120, 1);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      p.setZ(i, p.getZ(i) + this.ground.riverZ(x));
      uv.setXY(i, x / 8, p.getZ(i) / 8);
    }
    const ice = this.spec.water === "ice";
    const nor = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/snow_02/nor.jpg`);
    nor.wrapS = nor.wrapT = THREE.RepeatWrapping;
    nor.repeat.set(ice ? 1 : 3, ice ? 1 : 3);
    const mat = new THREE.MeshStandardMaterial({
      color: ice ? "#c9dde6" : "#2a4148",
      roughness: ice ? 0.18 : 0.06,
      metalness: ice ? 0.0 : 0.1,
      normalMap: nor,
      transparent: !ice,
      opacity: ice ? 1 : 0.9,
    });
    mat.normalScale.setScalar(ice ? 0.3 : 0.45);
    const m = new THREE.Mesh(geo, mat);
    m.position.y = ice ? -0.85 : -0.95;
    m.receiveShadow = true;
    return m;
  }

  private placeOutside(rnd: () => number, minR: number, maxR: number, clearOfRiver = true): [number, number] {
    for (let k = 0; k < 30; k++) {
      const a = rnd() * Math.PI * 2;
      const r = minR + Math.sqrt(rnd()) * (maxR - minR);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.abs(x) > WORLD / 2 - 2 || Math.abs(z) > WORLD / 2 - 2) continue;
      if (clearOfRiver && this.spec.water !== "none" && Math.abs(z - this.ground.riverZ(x)) < 9) continue;
      return [x, z];
    }
    return [minR, 0];
  }

  private trees(rnd: () => number): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    const kinds = this.spec.treeKinds;
    const count = Math.round(this.spec.trees * this.quality.vegetation);
    const byKind = new Map<TreeKind, [number, number, number, number][]>();
    const add = (x: number, z: number, s: number) => {
      const k = kinds[Math.floor(rnd() * kinds.length)];
      if (!byKind.has(k)) byKind.set(k, []);
      byKind.get(k)!.push([x, z, s, rnd() * Math.PI * 2]);
    };
    for (let i = 0; i < count; i++) {
      // groves: bias placement towards clumps
      const [x, z] = this.placeOutside(rnd, FIELD_M + 2, 98);
      if (fbm2(x * 0.04 + 9, z * 0.04) < -0.15 && rnd() < 0.7) continue;
      add(x, z, 0.75 + rnd() * 0.6);
    }
    for (let i = 0; i < this.spec.innerTrees; i++) {
      const [x, z] = this.placeOutside(rnd, 44, FIELD_M);
      if (Math.abs(x) < 6 || Math.abs(z) < 6) continue; // keep the roads open
      add(x, z, 0.65 + rnd() * 0.4);
    }
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let seed = 1;
    for (const [kind, list] of byKind) {
      const asset = treeAsset(kind, this.spec.hue, seed++);
      const meshes = [new THREE.InstancedMesh(asset.trunk, asset.trunkMat, list.length)];
      if (asset.crown && asset.crownMat) meshes.push(new THREE.InstancedMesh(asset.crown, asset.crownMat, list.length));
      list.forEach(([x, z, s, ry], i) => {
        dummy.position.set(x, this.ground.heightAt(x, z) - 0.15, z);
        dummy.rotation.set(0, ry, 0);
        dummy.scale.set(s, s * (0.9 + rnd() * 0.25), s);
        dummy.updateMatrix();
        color.setHSL(0, 0, 0.78 + rnd() * 0.3);
        for (const m of meshes) {
          m.setMatrixAt(i, dummy.matrix);
          m.setColorAt(i, color);
        }
      });
      for (const m of meshes) {
        m.castShadow = this.quality.shadows > 0;
        m.receiveShadow = true;
        out.push(m);
      }
    }
    return out;
  }

  private rocks(rnd: () => number): THREE.Object3D {
    const geo = rockGeo(3, 2);
    const mat = pbr("rock_face", { tint: this.biome === "desert" ? "#d7b48c" : this.biome === "snow" ? "#c4c6c8" : "#a9a398" });
    const n = this.spec.rocks;
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const d = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const big = this.biome === "desert" ? rnd() < 0.25 : rnd() < 0.1;
      const [x, z] = this.placeOutside(rnd, big ? FIELD_M + 4 : 33, 96);
      const s = big ? 3 + rnd() * 6 : 0.3 + rnd() * 1.1;
      d.position.set(x, this.ground.heightAt(x, z) - s * 0.35, z);
      d.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      d.scale.set(s * (0.8 + rnd() * 0.6), s * (0.5 + rnd() * 0.5), s * (0.8 + rnd() * 0.6));
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private grass(rnd: () => number): THREE.Object3D {
    const { geo, mat } = grassAsset(this.spec.hue);
    const n = Math.round(16000 * this.quality.grass);
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const d = new THREE.Object3D();
    const col = new THREE.Color();
    let k = 0;
    for (let i = 0; i < n * 3 && k < n; i++) {
      const x = (rnd() - 0.5) * 160;
      const z = (rnd() - 0.5) * 160;
      const dirt = this.ground.dirtAt(x, z);
      if (dirt > 0.3 || Math.hypot(x, z) < 27) continue;
      if (this.spec.water !== "none" && Math.abs(z - this.ground.riverZ(x)) < 6) continue;
      // clumpy, like real meadows
      if (fbm2(x * 0.09, z * 0.09 + 4) < -0.1 && rnd() < 0.8) continue;
      d.position.set(x, this.ground.heightAt(x, z) - 0.02, z);
      d.rotation.set(0, rnd() * Math.PI, 0);
      d.scale.setScalar(0.55 + rnd() * 0.6);
      d.updateMatrix();
      mesh.setMatrixAt(k, d.matrix);
      col.setHSL(0, 0, 0.95 + rnd() * 0.3);
      mesh.setColorAt(k, col);
      k++;
    }
    mesh.count = k;
    mesh.receiveShadow = true;
    return mesh;
  }

  private ruins(rnd: () => number): THREE.Object3D {
    const g = new THREE.Group();
    const mat = MAT.sandstone();
    for (let i = 0; i < 9; i++) {
      const [x, z] = this.placeOutside(rnd, 46, 85);
      const h = 1.5 + rnd() * 5;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, h, 14), mat);
      col.position.set(x, this.ground.heightAt(x, z) + h / 2 - 0.2, z);
      col.rotation.z = (rnd() - 0.5) * 0.15;
      col.castShadow = col.receiveShadow = true;
      g.add(col);
      if (rnd() < 0.5) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(4 + rnd() * 4, 1 + rnd() * 2.5, 0.8), mat);
        w.position.set(x + 2, this.ground.heightAt(x, z) + 0.6, z + 1.5);
        w.rotation.y = rnd() * 3;
        w.castShadow = w.receiveShadow = true;
        g.add(w);
      }
    }
    return g;
  }

  private snowfall(rnd: () => number): THREE.Points {
    const n = Math.round(5000 * this.quality.vegetation);
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      p[i * 3] = (rnd() - 0.5) * 120;
      p[i * 3 + 1] = rnd() * 40;
      p[i * 3 + 2] = (rnd() - 0.5) * 120;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
    const mat = new THREE.PointsMaterial({ color: "#ffffff", size: 0.16, transparent: true, opacity: 0.85, depthWrite: false });
    return new THREE.Points(geo, mat);
  }
}
