// The bodies and uniforms of the duel champions: six distinct outfits (Royal Knight plate and tabard, Imperial
// Guard cuirass and cloak, Northman fur and mail over bare tattooed arms, Desert Rider robes, Eastern lamellar,
// Dark Fortress black steel and cloak), on a male or female frame. Looks only: every outfit fights the same.

import * as THREE from "three";
import { bannerTexture, plain, shade } from "../kit";
import { furTexture, type Appearance, type SkinMats, type Uniform } from "./character";
import { extrude, lathe, mesh, type Mats } from "./parts";

export const UPPER = 0.3;
export const FORE = 0.27;
export const THIGH = 0.46;
export const SHIN = 0.45;

export interface Limb {
  a: THREE.Object3D;
  b: THREE.Object3D;
  end: THREE.Object3D;
}

type Torso = "plate" | "muscle" | "mail" | "robe" | "lamellar";
type Shoulders = "pauldron" | "spiked" | "fur" | "lamellar" | "mantle" | "pteruges";
type Arms = "plate" | "bare" | "cloth" | "tunic" | "lamellar";
type Legs = "plate" | "wrapped" | "greaves" | "cloth" | "lamellar";
type Skirt = "tabard" | "pteruges" | "mail" | "robe" | "lamellar";
export type ShieldShape = "heater" | "round" | "scutum";

interface Outfit {
  torso: Torso;
  shoulders: Shoulders;
  arms: Arms;
  legs: Legs;
  skirt: Skirt;
  cape: "none" | "cape" | "cloak";
  hands: "gauntlet" | "glove" | "wrap";
  boots: "sabaton" | "boot";
  gorget: boolean;
  shield: ShieldShape;
}

const OUTFITS: Record<Uniform, Outfit> = {
  royal: { torso: "plate", shoulders: "pauldron", arms: "plate", legs: "plate", skirt: "tabard", cape: "none", hands: "gauntlet", boots: "sabaton", gorget: true, shield: "heater" },
  imperial: { torso: "muscle", shoulders: "pteruges", arms: "tunic", legs: "greaves", skirt: "pteruges", cape: "cape", hands: "glove", boots: "boot", gorget: false, shield: "scutum" },
  viking: { torso: "mail", shoulders: "fur", arms: "bare", legs: "wrapped", skirt: "mail", cape: "none", hands: "glove", boots: "boot", gorget: false, shield: "round" },
  desert: { torso: "robe", shoulders: "mantle", arms: "cloth", legs: "cloth", skirt: "robe", cape: "none", hands: "wrap", boots: "boot", gorget: false, shield: "round" },
  eastern: { torso: "lamellar", shoulders: "lamellar", arms: "lamellar", legs: "lamellar", skirt: "lamellar", cape: "none", hands: "glove", boots: "boot", gorget: false, shield: "round" },
  dark: { torso: "plate", shoulders: "spiked", arms: "plate", legs: "plate", skirt: "mail", cape: "cloak", hands: "gauntlet", boots: "sabaton", gorget: true, shield: "heater" },
};
export const outfitOf = (u: Uniform) => OUTFITS[u] ?? OUTFITS.royal;

/** frame proportions: a woman's shoulders are narrower and her limbs slighter */
export interface Frame {
  shoulder: number;
  girth: number;
  limb: number;
  hip: number;
}
export const frameOf = (a: Appearance): Frame => (a.sex === "f" ? { shoulder: 0.192, girth: 0.9, limb: 0.86, hip: 1.04 } : { shoulder: 0.215, girth: 1, limb: 1, hip: 1 });

const lamCache = new Map<string, THREE.Texture>();
/** rows of small lacquered plates laced together */
function lamellarTexture(color: string, lace: string): THREE.Texture {
  const key = `${color}|${lace}`;
  let t = lamCache.get(key);
  if (t) return t;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = shade(color, -0.45);
  g.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 8; col++) {
      const x = col * 16 + (row % 2) * 8;
      const y = row * 32;
      const gr = g.createLinearGradient(0, y, 0, y + 30);
      gr.addColorStop(0, shade(color, 0.25));
      gr.addColorStop(0.6, color);
      gr.addColorStop(1, shade(color, -0.3));
      g.fillStyle = gr;
      g.beginPath();
      g.roundRect(x + 1, y + 1, 14, 28, 3);
      g.fill();
    }
  g.strokeStyle = lace;
  g.lineWidth = 3;
  for (let row = 0; row < 4; row++) {
    g.beginPath();
    g.moveTo(0, row * 32 + 22);
    g.lineTo(128, row * 32 + 22);
    g.stroke();
  }
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  lamCache.set(key, t);
  return t;
}

/** the materials an outfit adds to the armour set */
export function outfitMats(look: { cloth: string; crest: string | null }, a: Appearance, m: Mats, sk: SkinMats) {
  const u = a.uniform;
  const sand = "#c9b183";
  const robe = u === "desert" ? sand : look.cloth;
  return {
    skin: sk.body,
    fur: new THREE.MeshStandardMaterial({ map: furTexture(u === "viking" ? "#6b5238" : "#3a3330"), roughness: 1 }),
    robe: new THREE.MeshStandardMaterial({ color: robe, roughness: 0.95, side: THREE.DoubleSide }),
    robeDark: new THREE.MeshStandardMaterial({ color: shade(robe, -0.22), roughness: 0.95, side: THREE.DoubleSide }),
    sash: new THREE.MeshStandardMaterial({ color: look.cloth, roughness: 0.9, side: THREE.DoubleSide }),
    wrap: plain(u === "desert" ? "#e4d8c0" : "#8a7a62", 0.95),
    trousers: plain(u === "viking" ? "#4a4238" : u === "eastern" ? "#2c2a30" : u === "desert" ? "#a89068" : "#3a3430", 0.95),
    lamellar: new THREE.MeshStandardMaterial({ map: lamellarTexture(u === "eastern" ? shade(look.cloth, -0.1) : look.cloth, "#d8c07a"), roughness: 0.38, metalness: 0.2 }),
    bronze: new THREE.MeshStandardMaterial({ color: "#b48a3c", metalness: 1, roughness: 0.32 }),
    shieldRound: new THREE.MeshStandardMaterial({ map: bannerTexture(look.cloth, look.crest), roughness: 0.7 }),
    hood: plain("#1c1a1c", 0.95),
    cape: new THREE.MeshStandardMaterial({ color: u === "dark" ? "#1d1b20" : look.cloth, roughness: 0.92, side: THREE.DoubleSide }),
  };
}
export type OutfitMats = ReturnType<typeof outfitMats>;

// ------------------------------------------------------------------ arms and legs

export function buildArm(m: Mats, o: OutfitMats, a: Appearance, left: boolean): Limb {
  const fit = outfitOf(a.uniform);
  const fr = frameOf(a);
  const k = fr.limb;
  const limb = { a: new THREE.Object3D(), b: new THREE.Object3D(), end: new THREE.Object3D() };
  limb.b.position.y = -UPPER;
  limb.end.position.y = -FORE;
  limb.a.add(limb.b);
  limb.b.add(limb.end);
  const A = limb.a;
  const B = limb.b;
  const upper = (mat: THREE.Material, r = 0.06) => A.add(mesh(new THREE.CapsuleGeometry(r * k, UPPER - 0.08, 4, 12), mat, { y: -UPPER / 2 }));
  const fore = (mat: THREE.Material, r = 0.05) => B.add(mesh(new THREE.CapsuleGeometry(r * k, FORE - 0.08, 4, 12), mat, { y: -FORE / 2 }));
  const bracer = (mat: THREE.Material) => B.add(mesh(new THREE.CylinderGeometry(0.056 * k, 0.047 * k, FORE * 0.6, 14), mat, { y: -FORE * 0.58 }));
  switch (fit.arms) {
    case "plate":
      upper(m.mail);
      A.add(mesh(new THREE.CylinderGeometry(0.067 * k, 0.061 * k, UPPER * 0.6, 14, 1, true, Math.PI * 0.15, Math.PI * 1.4), m.plate, { y: -UPPER * 0.55 }));
      B.add(mesh(new THREE.SphereGeometry(0.064 * k, 14, 10), m.plate, { z: -0.01 }));
      B.add(mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 16, 1, false, 0, Math.PI), m.plate, { x: left ? 0.045 : -0.045, rz: Math.PI / 2, ry: left ? 0 : Math.PI }));
      fore(m.mail);
      B.add(mesh(new THREE.CylinderGeometry(0.06 * k, 0.05 * k, FORE * 0.72, 14), m.plate, { y: -FORE * 0.5 }));
      break;
    case "bare":
      // bare, muscled arms (tattooed, if so marked) with leather bracers
      upper(o.skin, 0.064);
      A.add(mesh(new THREE.SphereGeometry(0.052 * k, 12, 8), o.skin, { y: -UPPER * 0.42, z: 0.018 }));
      B.add(mesh(new THREE.SphereGeometry(0.05 * k, 12, 8), o.skin));
      fore(o.skin, 0.05);
      bracer(m.leather);
      B.add(mesh(new THREE.TorusGeometry(0.052 * k, 0.006, 6, 16), m.trim, { y: -FORE * 0.3, rx: Math.PI / 2 }));
      break;
    case "tunic":
      // a short cloth sleeve, then bare forearms in leather bracers
      A.add(mesh(new THREE.CylinderGeometry(0.075 * k, 0.07 * k, UPPER * 0.55, 14, 1, true), o.sash, { y: -UPPER * 0.28 }));
      upper(o.skin, 0.058);
      B.add(mesh(new THREE.SphereGeometry(0.05 * k, 12, 8), o.skin));
      fore(o.skin, 0.048);
      bracer(m.leather);
      break;
    case "cloth":
      // wide robe sleeves gathered at the wrist
      A.add(mesh(new THREE.CylinderGeometry(0.07 * k, 0.082 * k, UPPER, 14, 1, true), o.robe, { y: -UPPER / 2 }));
      upper(o.robe, 0.062);
      B.add(mesh(new THREE.SphereGeometry(0.066 * k, 12, 8), o.robe));
      B.add(mesh(new THREE.CylinderGeometry(0.075 * k, 0.06 * k, FORE * 0.7, 14, 1, true), o.robe, { y: -FORE * 0.35 }));
      fore(o.robe, 0.052);
      B.add(mesh(new THREE.CylinderGeometry(0.052 * k, 0.048 * k, FORE * 0.3, 12), o.wrap, { y: -FORE * 0.82 }));
      break;
    case "lamellar":
      upper(o.trousers, 0.062);
      B.add(mesh(new THREE.SphereGeometry(0.06 * k, 12, 8), o.trousers));
      fore(o.trousers, 0.052);
      // armoured sleeve: plates down the outside of the forearm
      B.add(mesh(new THREE.CylinderGeometry(0.06 * k, 0.052 * k, FORE * 0.74, 14, 1, true, left ? -0.4 : Math.PI - 0.4 + 0.8, Math.PI * 1.1), o.lamellar, { y: -FORE * 0.52 }));
      break;
  }
  return limb;
}

export function buildLeg(m: Mats, o: OutfitMats, a: Appearance): Limb & { foot: THREE.Object3D } {
  const fit = outfitOf(a.uniform);
  const k = frameOf(a).limb * 0.5 + 0.5 * frameOf(a).hip;
  const limb = { a: new THREE.Object3D(), b: new THREE.Object3D(), end: new THREE.Object3D(), foot: new THREE.Object3D() };
  limb.b.position.y = -THIGH;
  limb.end.position.y = -SHIN;
  limb.a.add(limb.b);
  limb.b.add(limb.end);
  limb.end.add(limb.foot);
  const A = limb.a;
  const B = limb.b;
  const thigh = (mat: THREE.Material, r = 0.08) => A.add(mesh(new THREE.CapsuleGeometry(r * k, THIGH - 0.1, 4, 12), mat, { y: -THIGH / 2 }));
  const shin = (mat: THREE.Material, r = 0.062) => B.add(mesh(new THREE.CapsuleGeometry(r * k, SHIN - 0.1, 4, 12), mat, { y: -SHIN / 2 }));
  switch (fit.legs) {
    case "plate":
      thigh(m.mail);
      A.add(mesh(new THREE.CylinderGeometry(0.092 * k, 0.077 * k, THIGH * 0.72, 14, 1, true, -Math.PI * 0.6, Math.PI * 1.2), m.plate, { y: -THIGH * 0.5 }));
      B.add(mesh(new THREE.SphereGeometry(0.068 * k, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.7), m.plate, { z: 0.02, rx: Math.PI / 2 }));
      B.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.012, 14, 1, false, 0, Math.PI), m.plate, { x: 0.06, z: 0.01, rz: Math.PI / 2 }));
      B.add(mesh(new THREE.CylinderGeometry(0.068 * k, 0.054 * k, SHIN * 0.86, 14), m.plate, { y: -SHIN * 0.5 }));
      break;
    case "wrapped":
      // trousers, and the shins wound with cloth strips up to the knee
      thigh(o.trousers, 0.085);
      B.add(mesh(new THREE.SphereGeometry(0.07 * k, 12, 8), o.trousers));
      shin(o.trousers);
      for (let i = 0; i < 7; i++) B.add(mesh(new THREE.CylinderGeometry(0.066 * k - i * 0.002, 0.064 * k - i * 0.002, 0.045, 12, 1, true), o.wrap, { y: -0.08 - i * 0.045, rz: (i % 2 ? 1 : -1) * 0.12 }));
      break;
    case "greaves":
      thigh(o.trousers, 0.08);
      B.add(mesh(new THREE.SphereGeometry(0.068 * k, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.7), o.bronze, { z: 0.02, rx: Math.PI / 2 }));
      shin(o.skin, 0.058);
      B.add(mesh(new THREE.CylinderGeometry(0.068 * k, 0.056 * k, SHIN * 0.78, 14, 1, true, -Math.PI * 0.62, Math.PI * 1.24), o.bronze, { y: -SHIN * 0.5 }));
      break;
    case "cloth":
      thigh(o.trousers, 0.09);
      B.add(mesh(new THREE.SphereGeometry(0.075 * k, 12, 8), o.trousers));
      shin(o.trousers, 0.07);
      B.add(mesh(new THREE.CylinderGeometry(0.066 * k, 0.06 * k, 0.14, 12), o.wrap, { y: -SHIN * 0.78 }));
      break;
    case "lamellar":
      // wide trousers, plate shin guards
      A.add(mesh(new THREE.CylinderGeometry(0.1 * k, 0.11 * k, THIGH, 14, 1, true), o.trousers, { y: -THIGH / 2 }));
      thigh(o.trousers, 0.085);
      B.add(mesh(new THREE.SphereGeometry(0.08 * k, 12, 8), o.trousers));
      shin(o.trousers, 0.066);
      B.add(mesh(new THREE.CylinderGeometry(0.07 * k, 0.058 * k, SHIN * 0.7, 14, 1, true, -Math.PI * 0.5, Math.PI), o.lamellar, { y: -SHIN * 0.5 }));
      break;
  }
  const s = new THREE.Shape();
  if (fit.boots === "sabaton") {
    s.moveTo(-0.07, 0);
    s.lineTo(0.17, 0);
    s.quadraticCurveTo(0.2, 0.012, 0.16, 0.035);
    s.quadraticCurveTo(0.08, 0.07, 0.02, 0.1);
    s.lineTo(-0.07, 0.1);
  } else {
    // a rounded leather boot with an ankle cuff
    s.moveTo(-0.075, 0);
    s.lineTo(0.15, 0);
    s.quadraticCurveTo(0.185, 0.02, 0.16, 0.05);
    s.quadraticCurveTo(0.1, 0.08, 0.03, 0.1);
    s.lineTo(-0.075, 0.12);
  }
  s.closePath();
  const sab = extrude(s, fit.boots === "sabaton" ? 0.085 : 0.09, 0.014);
  sab.rotateY(-Math.PI / 2);
  limb.foot.add(mesh(sab, fit.boots === "sabaton" ? m.plate : m.darkLeather, { y: -0.075 }));
  if (fit.boots === "boot") limb.foot.add(mesh(new THREE.CylinderGeometry(0.062, 0.058, 0.1, 12), m.darkLeather, { y: 0.01 }));
  return limb;
}

// ------------------------------------------------------------------ torso

/**
 * The torso, shoulders, waist and skirt. Returns the skirt panels that swing with the legs (front, back) and the
 * cape pivot (or null).
 */
export function buildTorso(m: Mats, o: OutfitMats, a: Appearance, chest: THREE.Object3D, spine: THREE.Object3D, hips: THREE.Object3D) {
  const fit = outfitOf(a.uniform);
  const fr = frameOf(a);
  const g = fr.girth;
  const f = a.sex === "f";
  const sw = fr.shoulder / 0.215;
  // the shell of the torso: a lathe flattened front to back (a woman's narrower at the waist, fuller at the chest)
  const prof: [number, number][] = f
    ? [[0.001, -0.32], [0.15, -0.32], [0.152, -0.22], [0.168, -0.1], [0.192, 0.0], [0.198, 0.08], [0.184, 0.15], [0.15, 0.2], [0.09, 0.235], [0.001, 0.24]]
    : [[0.001, -0.32], [0.16, -0.32], [0.172, -0.22], [0.192, -0.08], [0.206, 0.05], [0.202, 0.14], [0.17, 0.2], [0.1, 0.235], [0.001, 0.24]];
  const shellMat = fit.torso === "plate" ? m.plate : fit.torso === "muscle" ? o.bronze : fit.torso === "mail" ? m.mail : fit.torso === "robe" ? o.robe : o.lamellar;
  const shellGeo = lathe(prof, 28, 0.72);
  shellGeo.scale(sw, 1, 1);
  if (fit.torso === "lamellar") {
    // stretch the plate rows around the body
    const uv = shellGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 2.2);
  }
  chest.add(mesh(shellGeo, shellMat));
  const front = (y: number) => 0.142 * (f ? 1 : 1) + (y > -0.05 && y < 0.15 ? 0.004 : 0);
  switch (fit.torso) {
    case "plate":
      chest.add(mesh(new THREE.BoxGeometry(0.014, 0.42, 0.02), m.plate, { y: -0.05, z: front(0) }));
      chest.add(mesh(new THREE.TorusGeometry(0.105, 0.012, 8, 24, Math.PI), m.trim, { y: 0.2, z: 0.03, rx: -1.1 }));
      break;
    case "muscle":
      // a sculpted cuirass: chest and stomach in relief, a gilded edge, the tunic beneath
      if (!f) for (const s of [1, -1]) chest.add(mesh(new THREE.SphereGeometry(0.075, 14, 8), o.bronze, { x: s * 0.07, y: 0.08, z: 0.098, s: 1 }));
      for (let i = 0; i < 3; i++) for (const s of [1, -1]) chest.add(mesh(new THREE.SphereGeometry(0.034, 10, 6), o.bronze, { x: s * 0.03, y: -0.05 - i * 0.07, z: 0.12 - i * 0.004 }));
      chest.add(mesh(new THREE.TorusGeometry(0.1, 0.01, 8, 24, Math.PI), m.trim, { y: 0.2, z: 0.03, rx: -1.1 }));
      chest.add(mesh(new THREE.CylinderGeometry(0.21 * sw, 0.2 * sw, 0.03, 24, 1, true), m.trim, { y: -0.31 }));
      chest.children[chest.children.length - 1].scale.z = 0.74;
      break;
    case "mail": {
      // a mail shirt with a leather yoke; the fur mantle goes over
      const yoke = lathe([[0.12, 0.08], [0.2, 0.12], [0.19, 0.2], [0.12, 0.24]], 24, 0.74);
      chest.add(mesh(yoke, m.leather));
      break;
    }
    case "robe": {
      // layered robes: an overlapping front panel and a sash, a leather strap across the chest
      const lap = new THREE.CylinderGeometry(0.205 * sw, 0.2, 0.5, 14, 1, true, -0.9, 1.2);
      chest.add(mesh(lap, o.robeDark, { y: -0.06, s: 1 }));
      chest.children[chest.children.length - 1].scale.z = 0.78;
      const strap = new THREE.BoxGeometry(0.05, 0.56, 0.02);
      chest.add(mesh(strap, m.leather, { y: -0.04, z: 0.145, rz: 0.65 }));
      chest.add(mesh(new THREE.BoxGeometry(0.05, 0.56, 0.02), m.leather, { y: -0.04, z: -0.145, rz: -0.65 }));
      break;
    }
    case "lamellar":
      chest.add(mesh(new THREE.TorusGeometry(0.1, 0.012, 8, 24, Math.PI), o.sash, { y: 0.2, z: 0.03, rx: -1.1 }));
      for (const s of [1, -1]) chest.add(mesh(new THREE.BoxGeometry(0.02, 0.5, 0.012), o.sash, { x: s * 0.09, y: -0.05, z: 0.13 }));
      break;
  }
  if (fit.skirt === "tabard" || a.uniform === "royal") {
    const panel = (frontSide: boolean) => {
      const geo = new THREE.CylinderGeometry(0.212 * sw, 0.23 * sw, 0.5, 12, 4, true, frontSide ? -0.75 : Math.PI - 0.75, 1.5);
      const p = mesh(geo, frontSide ? m.tabard : m.cloth, { y: -0.08 });
      p.scale.z = 0.76;
      return p;
    };
    chest.add(panel(true), panel(false));
  }
  // the muscles from neck to shoulder, so an unarmoured neck doesn't rise out of a bare slope
  if (!fit.gorget) {
    const trap = lathe([[0.065, 0.335], [0.11, 0.31], [0.17, 0.265], [0.205, 0.2], [0.2, 0.15]], 24, 0.7);
    trap.scale(sw, 1, 1);
    chest.add(mesh(trap, fit.torso === "plate" ? m.plate : fit.torso === "muscle" ? o.bronze : fit.torso === "mail" ? m.leather : fit.torso === "robe" ? o.robe : o.lamellar, { y: -0.06 }));
  }
  if (fit.gorget) chest.add(mesh(new THREE.CylinderGeometry(0.075, 0.12, 0.09, 18), m.plate, { y: 0.255 }));
  if (a.uniform === "desert") chest.add(mesh(new THREE.TorusGeometry(0.075, 0.03, 8, 20), o.wrap, { y: 0.255, rx: Math.PI / 2 }));

  // ---- shoulders
  for (const side of [-1, 1]) {
    const x0 = side * fr.shoulder * 0.955;
    switch (fit.shoulders) {
      case "pauldron":
      case "spiked":
        for (let k = 0; k < 3; k++) {
          const l = mesh(new THREE.SphereGeometry(0.115 - k * 0.012, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), m.plate);
          l.position.set(x0 + side * k * 0.012, 0.2 - k * 0.055, 0);
          l.rotation.z = -side * (0.55 + k * 0.15);
          l.scale.set(1, 0.75, 1.05);
          chest.add(l);
        }
        if (fit.shoulders === "spiked")
          for (let k = 0; k < 3; k++) chest.add(mesh(new THREE.ConeGeometry(0.018, 0.09 - k * 0.015, 8), m.plate, { x: x0 + side * 0.04, y: 0.27 - k * 0.002, z: -0.05 + k * 0.05, rz: -side * 0.5 }));
        {
          const rim = mesh(new THREE.TorusGeometry(0.103, 0.008, 6, 20), m.trim, { x: x0, y: 0.2, rz: -side * 0.55, rx: Math.PI / 2 });
          rim.scale.set(1, 1.05, 0.75);
          chest.add(rim);
        }
        break;
      case "lamellar":
        // three rows of laced plates hanging over the upper arm
        for (let k = 0; k < 3; k++) {
          const p = mesh(new THREE.BoxGeometry(0.03, 0.06, 0.2), o.lamellar, { x: x0 + side * (0.045 + k * 0.012), y: 0.2 - k * 0.055, rz: -side * (0.3 + k * 0.08) });
          chest.add(p);
        }
        break;
      case "pteruges":
        for (let k = 0; k < 4; k++) chest.add(mesh(new THREE.BoxGeometry(0.03, 0.11, 0.035), m.leather, { x: x0 + side * 0.04, y: 0.14, z: -0.06 + k * 0.04, rz: -side * 0.35 }));
        chest.add(mesh(new THREE.SphereGeometry(0.085, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), o.bronze, { x: x0, y: 0.19, rz: -side * 0.6 }));
        break;
      case "mantle":
      case "fur":
        break;
    }
  }
  if (fit.shoulders === "fur" || fit.shoulders === "mantle") {
    // one mantle over both shoulders and around the neck
    const geo = lathe([[0.1, 0.32], [0.16, 0.29], [0.24, 0.22], [0.27, 0.14], [0.255, 0.07]], 28, 0.78);
    geo.scale(sw * 1.02, 1, 1);
    chest.add(mesh(geo, fit.shoulders === "fur" ? o.fur : o.robeDark, { y: -0.06 }));
  }

  // ---- waist
  for (let k = 0; k < 3 && (fit.torso === "plate" || fit.torso === "muscle"); k++) {
    spine.add(mesh(new THREE.CylinderGeometry((0.168 + k * 0.006) * g, (0.172 + k * 0.008) * g, 0.06, 22, 1, true), fit.torso === "plate" ? m.plate : o.bronze, { y: 0.0 - k * 0.05 }));
    spine.children[spine.children.length - 1].scale.z = 0.74;
  }
  if (fit.torso !== "plate" && fit.torso !== "muscle") {
    const mid = mesh(new THREE.CylinderGeometry(0.17 * g, 0.175 * g * fr.hip, 0.16, 22, 1, true), fit.torso === "mail" ? m.mail : fit.torso === "robe" ? o.robe : o.lamellar, { y: -0.04 });
    mid.scale.z = 0.76;
    spine.add(mid);
  }
  const belt = mesh(new THREE.CylinderGeometry(0.18 * fr.hip, 0.18 * fr.hip, fit.torso === "robe" ? 0.09 : 0.05, 22), fit.torso === "robe" || fit.torso === "lamellar" ? o.sash : m.leather, { y: -0.02 });
  belt.scale.z = 0.75;
  hips.add(belt);
  hips.add(mesh(new THREE.BoxGeometry(0.06, 0.05, 0.02), m.trim, { y: -0.02, z: 0.137 }));

  // ---- skirt: a fixed part around the hips, and panels front and back that swing with the thighs
  const swingFront: THREE.Object3D[] = [];
  const swingBack: THREE.Object3D[] = [];
  const hang = (len: number, wid: number, mat: THREE.Material, z: number, tabard = false) => {
    const pivot = new THREE.Object3D();
    pivot.position.set(0, -0.04, z);
    const pm = mesh(new THREE.PlaneGeometry(wid, len, 1, 4), mat, { y: -len / 2 });
    if (z < 0) pm.rotation.y = Math.PI;
    if (tabard) {
      const uv = pm.geometry.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.4);
    }
    pivot.add(pm);
    hips.add(pivot);
    (z > 0 ? swingFront : swingBack).push(pivot);
    return pm;
  };
  switch (fit.skirt) {
    case "tabard": {
      const s = mesh(new THREE.CylinderGeometry(0.19 * fr.hip, 0.24 * fr.hip, 0.3, 20, 1, true), m.mail, { y: -0.18 });
      s.scale.z = 0.8;
      hips.add(s);
      hang(0.46, 0.3, m.tabard, 0.12, true);
      hang(0.46, 0.32, m.cloth, -0.12);
      break;
    }
    case "mail": {
      const s = mesh(new THREE.CylinderGeometry(0.19 * fr.hip, 0.25 * fr.hip, 0.34, 20, 1, true), m.mail, { y: -0.2 });
      s.scale.z = 0.8;
      hips.add(s);
      if (a.uniform === "dark") {
        hang(0.5, 0.26, m.clothDark, 0.13);
        hang(0.5, 0.28, m.clothDark, -0.13);
      }
      break;
    }
    case "pteruges": {
      // the tunic hem and hanging leather strips
      const s = mesh(new THREE.CylinderGeometry(0.19 * fr.hip, 0.24 * fr.hip, 0.24, 20, 1, true), o.sash, { y: -0.14 });
      s.scale.z = 0.8;
      hips.add(s);
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2;
        const strip = mesh(new THREE.BoxGeometry(0.045, 0.2, 0.008), m.leather, { x: Math.sin(ang) * 0.2 * fr.hip, y: -0.13, z: Math.cos(ang) * 0.16, ry: ang });
        hips.add(strip);
        hips.add(mesh(new THREE.BoxGeometry(0.045, 0.02, 0.01), m.trim, { x: Math.sin(ang) * 0.205 * fr.hip, y: -0.23, z: Math.cos(ang) * 0.165, ry: ang }));
      }
      break;
    }
    case "robe": {
      const s = mesh(new THREE.CylinderGeometry(0.2 * fr.hip, 0.26 * fr.hip, 0.3, 20, 1, true), o.robe, { y: -0.17 });
      s.scale.z = 0.82;
      hips.add(s);
      hang(0.78, 0.3, o.robe, 0.13);
      hang(0.78, 0.34, o.robe, -0.13);
      // the sash ends
      hang(0.36, 0.07, o.sash, 0.14).position.x = 0.07;
      break;
    }
    case "lamellar": {
      const s = mesh(new THREE.CylinderGeometry(0.19 * fr.hip, 0.22 * fr.hip, 0.12, 20, 1, true), o.trousers, { y: -0.08 });
      s.scale.z = 0.8;
      hips.add(s);
      for (const [x, z, ry] of [[0.13, 0.04, 1.2], [-0.13, 0.04, -1.2]] as const) {
        const p = mesh(new THREE.BoxGeometry(0.2, 0.3, 0.012), o.lamellar, { x: x * fr.hip, y: -0.2, z, ry });
        hips.add(p);
      }
      const fpm = hang(0.32, 0.22, o.lamellar, 0.13);
      fpm.geometry = new THREE.BoxGeometry(0.22, 0.32, 0.012);
      const bpm = hang(0.32, 0.24, o.lamellar, -0.13);
      bpm.geometry = new THREE.BoxGeometry(0.24, 0.32, 0.012);
      break;
    }
  }

  // ---- cape or cloak, from the shoulders
  let cape: THREE.Object3D | null = null;
  if (fit.cape !== "none") {
    cape = new THREE.Object3D();
    cape.position.set(0, 0.2, -0.1);
    const len = fit.cape === "cloak" ? 1.25 : 0.98;
    const geo = new THREE.CylinderGeometry(0.2 * sw, 0.36, len, 14, 8, true, Math.PI * 0.5 + 0.35, Math.PI - 0.7);
    geo.translate(0, -len / 2, 0.03);
    // gentle folds
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const d = Math.sin(x * 38) * 0.012 * Math.min(1, -y / len + 0.1);
      pos.setZ(i, pos.getZ(i) + d);
    }
    geo.computeVertexNormals();
    cape.add(mesh(geo, o.cape));
    if (fit.cape === "cloak") cape.add(mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 18, Math.PI), o.hood, { y: 0.05, z: -0.01, rz: 0, rx: -Math.PI / 2 - 0.3 }));
    chest.add(cape);
  }
  return { swingFront, swingBack, cape };
}

// ------------------------------------------------------------------ hands and shields

/** a fist around a grip along +y */
export function hand(m: Mats, o: OutfitMats, a: Appearance, left: boolean): THREE.Group {
  const fit = outfitOf(a.uniform);
  const back = fit.hands === "gauntlet" ? m.plate : fit.hands === "wrap" ? o.wrap : m.darkLeather;
  const fingers = fit.hands === "wrap" ? o.skin : m.darkLeather;
  const g = new THREE.Group();
  const side = left ? -1 : 1;
  g.add(mesh(new THREE.BoxGeometry(0.035, 0.092, 0.07), back, { x: -0.04 * side, y: 0, z: -0.012 }));
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.088, 0.055), m.darkLeather, { x: 0.0, y: 0, z: -0.04 }));
  for (let f = 0; f < 4; f++) {
    const y = 0.034 - f * 0.023;
    const r = 0.028;
    for (let k = 0; k < 3; k++) {
      const ang = -0.9 + k * 1.05;
      const seg = mesh(new THREE.BoxGeometry(0.02, 0.019, 0.028), k === 0 ? back : fingers);
      seg.position.set(Math.cos(ang + Math.PI * 0.65) * r * side, y, Math.sin(ang + Math.PI * 0.65) * r + 0.004);
      seg.rotation.y = -(ang + Math.PI * 0.65) * side;
      g.add(seg);
    }
  }
  g.add(mesh(new THREE.BoxGeometry(0.022, 0.05, 0.022), back, { x: 0.02 * side, y: 0.05, z: 0.02, rz: 0.5 * side }));
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.07, 12, 1, true), fit.hands === "gauntlet" ? m.plate : m.leather, { x: -0.035 * side, y: -0.075, z: -0.02, rz: 0.15 * side }));
  return g;
}

export function shieldModel(m: Mats, o: OutfitMats, shape: ShieldShape): THREE.Group {
  const g = new THREE.Group();
  if (shape === "round") {
    // planks with a painted face, a steel boss and an iron rim
    g.add(mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.025, 32), m.wood, { rx: Math.PI / 2 }));
    const face = new THREE.CircleGeometry(0.295, 32);
    g.add(mesh(face, o.shieldRound, { z: 0.0135 }));
    g.add(mesh(new THREE.TorusGeometry(0.305, 0.012, 6, 32), m.plate, { z: 0.004 }));
    g.add(mesh(new THREE.SphereGeometry(0.06, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.plate, { z: 0.012, rx: Math.PI / 2 }));
    g.add(mesh(new THREE.BoxGeometry(0.2, 0.035, 0.02), m.leather, { y: 0.0, z: -0.024 }));
    return g;
  }
  if (shape === "scutum") {
    // a tall curved shield with a boss and a gilded edge
    const w = 0.5;
    const h = 0.72;
    const geo = new THREE.CylinderGeometry(0.42, 0.42, h, 16, 1, true, -w / 0.84, (w / 0.42) * 1.0);
    geo.translate(0, 0, -0.42);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    void uv;
    g.add(mesh(geo, o.shieldRound, { z: 0.02 }));
    g.children[0].rotation.y = 0;
    const back = new THREE.CylinderGeometry(0.405, 0.405, h, 16, 1, true, -w / 0.84, (w / 0.42) * 1.0);
    back.translate(0, 0, -0.42);
    g.add(mesh(back, m.wood, { z: 0.02 }));
    g.add(mesh(new THREE.SphereGeometry(0.07, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), o.bronze, { z: 0.02, rx: Math.PI / 2 }));
    g.add(mesh(new THREE.BoxGeometry(0.44, 0.02, 0.05), m.trim, { y: h / 2, z: -0.01 }));
    g.add(mesh(new THREE.BoxGeometry(0.44, 0.02, 0.05), m.trim, { y: -h / 2, z: -0.01 }));
    g.add(mesh(new THREE.BoxGeometry(0.2, 0.035, 0.02), m.leather, { y: 0.0, z: -0.05 }));
    return g;
  }
  const heater = (w: number, h: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w, h * 0.45);
    s.lineTo(w, h * 0.45);
    s.lineTo(w, h * 0.05);
    s.quadraticCurveTo(w * 0.95, -h * 0.35, 0, -h * 0.55);
    s.quadraticCurveTo(-w * 0.95, -h * 0.35, -w, h * 0.05);
    s.closePath();
    return s;
  };
  g.add(mesh(extrude(heater(0.27, 0.68), 0.03, 0.01), m.plate));
  const faceGeo = new THREE.ShapeGeometry(heater(0.245, 0.62), 16);
  const uv = faceGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + 0.245) / 0.49, (uv.getY(i) + 0.37) / 0.68);
  g.add(mesh(faceGeo, m.shieldFace, { z: 0.026 }));
  g.add(mesh(new THREE.BoxGeometry(0.56, 0.022, 0.05), m.trim, { y: 0.305, z: 0.008 }));
  g.add(mesh(new THREE.SphereGeometry(0.045, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.trim, { z: 0.03, rx: Math.PI / 2 }));
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.035, 0.02), m.leather, { y: 0.05, z: -0.03 }));
  g.add(mesh(new THREE.BoxGeometry(0.035, 0.2, 0.02), m.leather, { y: -0.04, z: -0.03 }));
  return g;
}
