// Realistic soldiers from Mixamo (free Adobe character + animation library), when present.
//
// Drop the downloaded FBX files into web/public/models/ and list them in web/public/models/manifest.json
// (see web/public/models/README.md). If there is no manifest the game uses the stand-in figures in soldiers.ts.
// Horses and catapults are not on Mixamo, so cavalry and catapults always use the built-in models.

import * as THREE from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { Unit } from "../game/rules";
import { MAT } from "./kit";
import type { TeamLook, UnitAnimState, UnitVisual } from "./soldiers";

type Clip = "idle" | "walk" | "run" | "attack" | "hit" | "death" | "victory";

interface UnitEntry {
  model: string;
  /** FBX from Mixamo is in centimetres: 0.01 */
  scale?: number;
  /** materials whose colour is tinted with the house colour */
  tint?: string[];
  weapon?: "spear" | "sword" | "bow" | "none";
  animations: Partial<Record<Clip, string>>;
}

interface Manifest {
  units: Partial<Record<"spearman" | "archer", UnitEntry>>;
}

interface Loaded {
  entry: UnitEntry;
  model: THREE.Group;
  clips: Partial<Record<Clip, THREE.AnimationClip>>;
}

const KEY: Partial<Record<Unit, "spearman" | "archer">> = { [Unit.Spearman]: "spearman", [Unit.Archer]: "archer" };

export class MixamoLibrary {
  private units = new Map<Unit, Loaded>();

  static async load(): Promise<MixamoLibrary | null> {
    const base = `${import.meta.env.BASE_URL}models/`;
    let manifest: Manifest;
    try {
      const res = await fetch(`${base}manifest.json`);
      if (!res.ok) return null;
      manifest = (await res.json()) as Manifest;
    } catch {
      return null;
    }
    const lib = new MixamoLibrary();
    const loader = new FBXLoader();
    for (const kind of [Unit.Spearman, Unit.Archer]) {
      const entry = manifest.units?.[KEY[kind]!];
      if (!entry) continue;
      try {
        const model = await loader.loadAsync(base + entry.model);
        const clips: Loaded["clips"] = {};
        for (const [name, file] of Object.entries(entry.animations ?? {}) as [Clip, string][]) {
          const anim = file === entry.model ? model : await loader.loadAsync(base + file);
          const clip = anim.animations[0];
          if (clip) {
            clip.name = name;
            // Keep the soldier in place: drop horizontal root motion from the hips.
            for (const track of clip.tracks) {
              if (/Hips\.position$/.test(track.name)) {
                const v = track.values;
                for (let i = 0; i < v.length; i += 3) {
                  v[i] = v[0];
                  v[i + 2] = v[2];
                }
              }
            }
            clips[name] = clip;
          }
        }
        model.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = true;
            m.receiveShadow = true;
          }
        });
        lib.units.set(kind, { entry, model, clips });
      } catch (e) {
        console.warn(`[mixamo] couldn't load ${entry.model}; using the built-in soldier instead`, e);
      }
    }
    return lib.units.size ? lib : null;
  }

  has(kind: Unit): boolean {
    return this.units.has(kind);
  }

  create(kind: Unit, look: TeamLook, id: number): UnitVisual | null {
    const src = this.units.get(kind);
    if (!src) return null;
    const root = new THREE.Group();
    const model = cloneSkinned(src.model) as THREE.Group;
    model.scale.setScalar((src.entry.scale ?? 0.01) * (0.95 + ((id * 37) % 11) / 100));
    root.add(model);

    // House colours on the chosen materials.
    const tint = new Set(src.entry.tint ?? []);
    if (tint.size) {
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        m.material = mats.map((mat) => {
          if (!tint.has(mat.name)) return mat;
          const c = (mat as THREE.MeshStandardMaterial).clone();
          c.color = new THREE.Color(look.cloth);
          return c;
        }) as unknown as THREE.Material;
        if (mats.length === 1) m.material = (m.material as unknown as THREE.Material[])[0];
      });
    }

    // Weapon in the right (or left, for the bow) hand.
    const weapon = src.entry.weapon ?? (kind === Unit.Archer ? "bow" : "spear");
    const hand = model.getObjectByName(weapon === "bow" ? "mixamorigLeftHand" : "mixamorigRightHand");
    if (hand && weapon !== "none") {
      const s = 1 / model.scale.x; // bones live in the model's centimetre space
      const g = new THREE.Group();
      if (weapon === "spear") {
        g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 2.5, 6), MAT.darkWood()));
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.24, 6), MAT.steel());
        head.position.y = 1.36;
        g.add(head);
      } else if (weapon === "sword") {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.85, 0.012), MAT.steel());
        blade.position.y = 0.5;
        g.add(blade);
      } else {
        const bow = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.014, 6, 22, Math.PI * 0.78), MAT.darkWood());
        bow.rotation.z = -Math.PI * 0.39;
        bow.position.x = -0.58;
        g.add(bow);
      }
      g.scale.setScalar(s);
      hand.add(g);
    }

    const mixer = new THREE.AnimationMixer(model);
    const actions: Partial<Record<Clip, THREE.AnimationAction>> = {};
    for (const [name, clip] of Object.entries(src.clips) as [Clip, THREE.AnimationClip][]) {
      const a = mixer.clipAction(clip);
      if (name === "death" || name === "attack" || name === "hit") {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = name === "death";
      }
      actions[name] = a;
    }
    let current: Clip | null = null;
    const play = (name: Clip, fade = 0.2, restart = false) => {
      const next = actions[name] ?? actions.idle;
      if (!next) return;
      if (current === name && !restart) return;
      const prev = current ? actions[current] : undefined;
      next.reset().play();
      if (prev && prev !== next) prev.crossFadeTo(next, fade, false);
      current = name;
    };
    mixer.timeScale = 0.95 + (id % 5) / 50;
    let lastAttack = Infinity;

    return {
      root,
      update(dt, s: UnitAnimState) {
        if (s.dead) play("death", 0.15);
        else if (s.attackT < lastAttack && s.attackT < 0.1) play("attack", 0.1, true);
        else if (current === "attack" && actions.attack && actions.attack.isRunning()) {
          /* let the attack finish */
        } else if (s.victory) play("victory", 0.3);
        else if (s.hitT < 0.1 && actions.hit) play("hit", 0.08, true);
        else if (current === "hit" && actions.hit?.isRunning()) {
          /* finish flinching */
        } else if (s.moving) play(s.speed > 4 && actions.run ? "run" : "walk", 0.25);
        else play("idle", 0.3);
        lastAttack = s.attackT;
        mixer.update(dt);
        root.visible = !s.dead || s.deadT < 12;
        if (s.dead && s.deadT > 9) root.position.y -= Math.min(1, (s.deadT - 9) / 3) * 0.5;
      },
      dispose() {
        mixer.stopAllAction();
      },
    };
  }
}
