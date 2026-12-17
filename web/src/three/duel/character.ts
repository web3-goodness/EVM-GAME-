// Champions with human faces, built entirely in code (no downloaded models): a sculpted head surface (skull, jaw,
// cheekbones, brow, nose, lips, chin), eyes with irises and lids, ears, a painted skin (tone, lips, brows, cheeks,
// stubble, scars, tattoos, war paint, age lines), hair and beards grown as shells over the same surface, and
// open-faced helmets that leave the face in view. Everything here is looks only: the rules are the same for all.

import * as THREE from "three";
import type { BotStyle } from "../../game/duel";

export type Sex = "m" | "f";
export type HairStyle = "short" | "cropped" | "long" | "ponytail" | "braids" | "bun" | "curly" | "topbraid" | "shaved" | "bald";
export type BeardStyle = "none" | "stubble" | "short" | "full" | "braided" | "goatee" | "moustache";
export type Uniform = "royal" | "imperial" | "viking" | "desert" | "eastern" | "dark";
export type Helmet = "none" | "circlet" | "kettle" | "nasal" | "crested" | "wrap" | "barbute";
export type Mark = "scarBrow" | "scarCheek" | "scarLip" | "tattooFace" | "tattooArms" | "paintEyes" | "paintStripes" | "freckles";

export interface Appearance {
  sex: Sex;
  /** index into SKIN_TONES */
  skin: number;
  /** face shape variation, 0..7 */
  face: number;
  hair: HairStyle;
  hairColor: string;
  beard: BeardStyle;
  eyes: string;
  marks: Mark[];
  uniform: Uniform;
  helmet: Helmet;
  /** 0 young .. 1 old (lines, greying) */
  age: number;
  /** war paint colour */
  paint?: string;
}

export const SKIN_TONES = ["#f2d0bb", "#e6bc9f", "#d6a17f", "#c3875f", "#a56e48", "#87573a", "#68412a", "#4b2e1e"];
export const HAIR_COLORS: { id: string; name: string }[] = [
  { id: "#141110", name: "Black" },
  { id: "#2f2016", name: "Dark brown" },
  { id: "#5a3a22", name: "Brown" },
  { id: "#7a3b1d", name: "Auburn" },
  { id: "#9c4a1e", name: "Red" },
  { id: "#b08a4e", name: "Dark blonde" },
  { id: "#d6b77a", name: "Blonde" },
  { id: "#8d8a86", name: "Grey" },
  { id: "#d9d6d0", name: "White" },
];
export const EYE_COLORS: { id: string; name: string }[] = [
  { id: "#4a2a14", name: "Brown" },
  { id: "#2a170b", name: "Dark brown" },
  { id: "#6a5226", name: "Hazel" },
  { id: "#4f6b3a", name: "Green" },
  { id: "#3f6f9a", name: "Blue" },
  { id: "#6d7a84", name: "Grey" },
];
export const HAIR_STYLES: { id: HairStyle; name: string }[] = [
  { id: "short", name: "Short" },
  { id: "cropped", name: "Cropped" },
  { id: "curly", name: "Curly" },
  { id: "long", name: "Long" },
  { id: "ponytail", name: "Ponytail" },
  { id: "braids", name: "Braids" },
  { id: "bun", name: "Top-knot" },
  { id: "topbraid", name: "Shaved sides, braid" },
  { id: "shaved", name: "Shaved" },
  { id: "bald", name: "Bald" },
];
export const BEARD_STYLES: { id: BeardStyle; name: string }[] = [
  { id: "none", name: "Clean" },
  { id: "stubble", name: "Stubble" },
  { id: "short", name: "Short beard" },
  { id: "full", name: "Full beard" },
  { id: "braided", name: "Braided beard" },
  { id: "goatee", name: "Goatee" },
  { id: "moustache", name: "Moustache" },
];
export const UNIFORMS: { id: Uniform; name: string; blurb: string }[] = [
  { id: "royal", name: "Royal Knight", blurb: "Polished plate over mail, the house tabard" },
  { id: "imperial", name: "Imperial Guard", blurb: "Gilded cuirass, leather strips, a red cloak" },
  { id: "viking", name: "Northman", blurb: "Fur mantle, leather and mail, bare arms" },
  { id: "desert", name: "Desert Rider", blurb: "Layered cloth robes in sand colours" },
  { id: "eastern", name: "Eastern Lamellar", blurb: "Laced rows of lacquered plates" },
  { id: "dark", name: "Dark Fortress", blurb: "Blackened steel and a long cloak" },
];
export const HELMETS: { id: Helmet; name: string }[] = [
  { id: "none", name: "No helmet" },
  { id: "circlet", name: "Circlet" },
  { id: "kettle", name: "Kettle hat" },
  { id: "nasal", name: "Nasal helm" },
  { id: "crested", name: "Crested helm" },
  { id: "wrap", name: "Head wrap" },
  { id: "barbute", name: "Open barbute" },
];
export const MARKS: { id: Mark; name: string }[] = [
  { id: "scarBrow", name: "Scar over the eye" },
  { id: "scarCheek", name: "Scar on the cheek" },
  { id: "scarLip", name: "Split lip scar" },
  { id: "tattooFace", name: "Face tattoo" },
  { id: "tattooArms", name: "Arm tattoos" },
  { id: "paintEyes", name: "War paint (eyes)" },
  { id: "paintStripes", name: "War paint (stripes)" },
  { id: "freckles", name: "Freckles" },
];

/** The training opponents' faces and uniforms (their fighting style lives in the simulation). */
export const OPPONENT_LOOKS: Record<BotStyle, Appearance> = {
  swordsman: { sex: "m", skin: 1, face: 2, hair: "short", hairColor: "#5a3a22", beard: "short", eyes: "#3f6f9a", marks: [], uniform: "royal", helmet: "none", age: 0.25 },
  berserker: { sex: "m", skin: 0, face: 5, hair: "topbraid", hairColor: "#9c4a1e", beard: "braided", eyes: "#6d7a84", marks: ["tattooFace", "tattooArms", "scarCheek"], uniform: "viking", helmet: "none", age: 0.35 },
  guardian: { sex: "f", skin: 2, face: 1, hair: "braids", hairColor: "#b08a4e", beard: "none", eyes: "#4f6b3a", marks: ["scarBrow"], uniform: "imperial", helmet: "crested", age: 0.2 },
  duelist: { sex: "m", skin: 6, face: 3, hair: "cropped", hairColor: "#141110", beard: "goatee", eyes: "#2a170b", marks: ["paintStripes"], uniform: "desert", helmet: "wrap", age: 0.15, paint: "#e9e2d4" },
  spearman: { sex: "f", skin: 3, face: 6, hair: "bun", hairColor: "#141110", beard: "none", eyes: "#2a170b", marks: ["paintEyes"], uniform: "eastern", helmet: "none", age: 0.1, paint: "#7a1414" },
  champion: { sex: "m", skin: 2, face: 7, hair: "short", hairColor: "#8d8a86", beard: "full", eyes: "#6d7a84", marks: ["scarBrow", "scarLip"], uniform: "dark", helmet: "barbute", age: 0.75 },
};

export const DEFAULT_APPEARANCE: Appearance = { sex: "m", skin: 2, face: 0, hair: "short", hairColor: "#2f2016", beard: "stubble", eyes: "#4a2a14", marks: [], uniform: "royal", helmet: "none", age: 0.2 };

const LOOK_KEY = "empire-wars:champion-look";
export function loadAppearance(): Appearance {
  try {
    const raw = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null") as Partial<Appearance> | null;
    return sanitizeAppearance({ ...DEFAULT_APPEARANCE, ...(raw ?? {}) });
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}
export function saveAppearance(a: Appearance) {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(sanitizeAppearance(a)));
  } catch {
    /* ignore */
  }
}
export function sanitizeAppearance(a: Appearance): Appearance {
  const pick = <T extends string>(v: unknown, list: { id: T }[], d: T): T => (list.some((x) => x.id === v) ? (v as T) : d);
  const hex = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
  return {
    sex: a.sex === "f" ? "f" : "m",
    skin: Math.max(0, Math.min(SKIN_TONES.length - 1, Math.round(Number(a.skin) || 0))),
    face: Math.max(0, Math.min(7, Math.round(Number(a.face) || 0))),
    hair: pick(a.hair, HAIR_STYLES, "short"),
    hairColor: hex(a.hairColor, "#2f2016"),
    beard: a.sex === "f" ? "none" : pick(a.beard, BEARD_STYLES, "none"),
    eyes: hex(a.eyes, "#4a2a14"),
    marks: Array.isArray(a.marks) ? a.marks.filter((m) => MARKS.some((x) => x.id === m)).slice(0, 4) : [],
    uniform: pick(a.uniform, UNIFORMS, "royal"),
    helmet: pick(a.helmet, HELMETS, "none"),
    age: Math.max(0, Math.min(1, Number(a.age) || 0)),
    paint: a.paint ? hex(a.paint, "#151515") : undefined,
  };
}

/** A varied look for a ranked rival we know only by name (visual only, the same on every visit). */
export function appearanceFromName(name: string): Appearance {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const r = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) % 1000) / 1000;
  const sex: Sex = r() < 0.4 ? "f" : "m";
  const hairs: HairStyle[] = sex === "f" ? ["long", "ponytail", "braids", "bun", "short", "curly"] : ["short", "cropped", "curly", "long", "topbraid", "shaved", "bald"];
  const beards: BeardStyle[] = ["none", "stubble", "short", "full", "goatee", "moustache"];
  const uniforms: Uniform[] = ["royal", "imperial", "viking", "desert", "eastern", "dark"];
  const helms: Helmet[] = ["none", "none", "kettle", "nasal", "barbute", "circlet"];
  return sanitizeAppearance({
    sex,
    skin: Math.floor(r() * SKIN_TONES.length),
    face: Math.floor(r() * 8),
    hair: hairs[Math.floor(r() * hairs.length)],
    hairColor: HAIR_COLORS[Math.floor(r() * 7)].id,
    beard: sex === "f" ? "none" : beards[Math.floor(r() * beards.length)],
    eyes: EYE_COLORS[Math.floor(r() * EYE_COLORS.length)].id,
    marks: r() < 0.3 ? ["scarCheek"] : [],
    uniform: uniforms[Math.floor(r() * uniforms.length)],
    helmet: helms[Math.floor(r() * helms.length)],
    age: r() * 0.6,
  });
}

// ------------------------------------------------------------------ the face

interface Face {
  rx: number;
  ry: number;
  rz: number;
  cy: number;
  cz: number;
  jaw: number;
  chin: number;
  brow: number;
  nose: number;
  noseLen: number;
  noseW: number;
  bridge: number;
  cheek: number;
  lips: number;
  mouthW: number;
  eyeX: number;
  eyeY: number;
  socket: number;
  female: boolean;
}

/** Eight distinct face shapes per sex, from a few proportions. */
function faceOf(a: Appearance): Face {
  const f = a.sex === "f";
  // nose, nose length, nose width, bridge, jaw, chin, brow, cheekbones, lips, mouth width, face length
  const M = [
    [1.0, 1.0, 1.0, 1.0, 0.27, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
    [0.85, 0.92, 0.9, 0.7, 0.24, 0.9, 0.8, 1.2, 1.1, 0.95, 0.98],
    [1.15, 1.05, 1.0, 1.4, 0.22, 1.25, 1.2, 0.9, 0.9, 1.0, 1.03],
    [1.0, 0.95, 1.25, 0.8, 0.25, 1.0, 1.0, 1.25, 1.35, 1.08, 1.0],
    [0.9, 0.9, 1.1, 0.9, 0.31, 0.8, 0.9, 1.0, 1.0, 0.95, 0.96],
    [1.25, 1.1, 1.15, 1.6, 0.2, 1.35, 1.45, 1.1, 0.85, 1.05, 1.04],
    [0.8, 0.9, 0.95, 0.6, 0.3, 0.85, 0.7, 1.3, 1.15, 0.92, 0.98],
    [1.2, 1.12, 1.05, 1.5, 0.21, 1.15, 1.35, 0.95, 0.8, 1.0, 1.05],
  ][a.face % 8];
  const [nose, noseLen, noseW, bridge, jaw, chin, brow, cheek, lips, mouthW, long] = M;
  return {
    rx: f ? 0.074 : 0.078,
    ry: (f ? 0.111 : 0.117) * long,
    rz: f ? 0.092 : 0.097,
    cy: 0.03,
    cz: -0.006,
    jaw: jaw + (f ? 0.05 : 0),
    chin: chin * (f ? 0.7 : 1),
    brow: brow * (f ? 0.45 : 1),
    nose: nose * (f ? 0.8 : 1),
    noseLen: noseLen * (f ? 0.92 : 1),
    noseW: noseW * (f ? 0.88 : 1),
    bridge: bridge * (f ? 0.7 : 1),
    cheek: cheek * (f ? 1.2 : 1),
    lips: lips * (f ? 1.35 : 1),
    mouthW: mouthW * (f ? 0.95 : 1),
    eyeX: f ? 0.0295 : 0.031,
    eyeY: 0.004,
    socket: f ? 0.75 : 1,
    female: f,
  };
}

const G = (v: number, m: number, s: number) => Math.exp(-((v - m) * (v - m)) / (2 * s * s));
const sm = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Landmarks of a face (head-centre space, before the centre offset). */
function marks(F: Face) {
  const tipY = F.eyeY - 0.046 * F.noseLen;
  const mouthY = tipY - 0.026;
  return { tipY, mouthY, chinY: mouthY - 0.031 };
}

/** The head surface: a direction from the centre to a point on the skin (head space). */
function shape(F: Face, nx: number, ny: number, nz: number, out: THREE.Vector3): THREE.Vector3 {
  let x = nx * F.rx;
  let y = ny * F.ry;
  let z = nz * F.rz;
  // the lower head narrows into the jaw and chin
  if (ny < 0.15) {
    const k = sm(0, 1, (0.15 - ny) / 1.15);
    x *= 1 - F.jaw * k * k;
  }
  // under the skull at the back it tucks in toward the neck
  if (nz < 0 && ny < 0) z *= 1 - 0.38 * sm(0, 1, -ny) * sm(0, 1, -nz * 1.5);
  // the skull is longer at the back
  if (nz < 0 && ny > -0.3) z *= 1 + 0.07 * sm(0, 1, (ny + 0.3) / 0.8);
  const w = sm(0.2, 0.72, nz);
  if (w > 0) {
    const L = marks(F);
    let d = 0;
    // brow ridge and eye sockets
    d += 0.006 * F.brow * G(x, 0, 0.034) * G(y, F.eyeY + 0.019, 0.009);
    d -= 0.012 * F.socket * (G(x, F.eyeX, 0.015) + G(x, -F.eyeX, 0.015)) * G(y, F.eyeY, 0.011);
    // nose: a bridge that grows into the tip, then falls back to the lip
    const top = F.eyeY + 0.006;
    if (y < top + 0.012 && y > L.tipY - 0.02) {
      const t = Math.max(0, Math.min(1, (top - y) / (top - L.tipY)));
      let prof = 0.005 * F.bridge * (1 - t * 0.3) + t * t * 0.016 * F.nose;
      if (y < L.tipY) prof = 0.016 * F.nose * G(y, L.tipY, 0.0048);
      if (y > top) prof *= G(y, top, 0.006);
      d += prof * G(x, 0, 0.0072 + 0.006 * t * F.noseW);
    }
    d += 0.005 * F.nose * G(x, 0, 0.008 * F.noseW) * G(y, L.tipY + 0.003, 0.006);
    d += 0.0065 * (G(x, 0.0125 * F.noseW, 0.005) + G(x, -0.0125 * F.noseW, 0.005)) * G(y, L.tipY - 0.001, 0.005);
    // cheekbones, and the hollow under them
    d += 0.006 * F.cheek * (G(x, 0.046, 0.016) + G(x, -0.046, 0.016)) * G(y, F.eyeY - 0.024, 0.012);
    if (!F.female) d -= 0.0025 * (G(x, 0.046, 0.016) + G(x, -0.046, 0.016)) * G(y, L.mouthY, 0.014);
    // the mouth area stands forward over the teeth; lips, and the line between them
    d += 0.007 * G(x, 0, 0.022) * G(y, L.mouthY + 0.004, 0.016);
    d += 0.0045 * F.lips * G(x, 0, 0.015 * F.mouthW) * G(y, L.mouthY + 0.0055, 0.0032);
    d += 0.0055 * F.lips * G(x, 0, 0.013 * F.mouthW) * G(y, L.mouthY - 0.0055, 0.0038);
    d -= 0.0018 * G(x, 0, 0.02 * F.mouthW) * G(y, L.mouthY, 0.0012);
    // under the lower lip, then the chin (squarer on men)
    d -= 0.003 * G(x, 0, 0.015) * G(y, L.mouthY - 0.014, 0.004);
    d += 0.008 * F.chin * (F.female ? G(x, 0, 0.014) : 0.6 * (G(x, 0.011, 0.012) + G(x, -0.011, 0.012))) * G(y, L.chinY, 0.011);
    z += d * w;
  }
  return out.set(x, y + F.cy, z + F.cz);
}

/** Where on the skin texture a face point (x, y; head-centre space) lies, as 0..1. */
function uvAt(F: Face, x: number, y: number): [number, number] {
  let nx = x / F.rx;
  let ny = y / F.ry;
  const v = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    const nz = Math.sqrt(Math.max(0.0001, 1 - nx * nx - ny * ny));
    shape(F, nx, ny, nz, v);
    nx += ((x - v.x) / F.rx) * 0.9;
    ny += ((y - (v.y - F.cy)) / F.ry) * 0.9;
    nx = Math.max(-0.999, Math.min(0.999, nx));
    ny = Math.max(-0.999, Math.min(0.999, ny));
  }
  const nz = Math.sqrt(Math.max(0.0001, 1 - nx * nx - ny * ny));
  const a = Math.atan2(nx, nz);
  return [a / (Math.PI * 2) + 0.5, Math.acos(ny) / Math.PI];
}

/** The point on the skin in front of (x, y), head space. */
function surfaceAt(F: Face, x: number, y: number): THREE.Vector3 {
  const [u, v] = uvAt(F, x, y);
  const a = (u - 0.5) * Math.PI * 2;
  const p = v * Math.PI;
  return shape(F, Math.sin(p) * Math.sin(a), Math.cos(p), Math.sin(p) * Math.cos(a), new THREE.Vector3());
}

const W = 96;
const H = 72;

interface Grid {
  pos: Float32Array;
  nor: Float32Array;
  dir: Float32Array;
  uv: Float32Array;
  index: number[];
}

function headGrid(F: Face): Grid {
  const n = (W + 1) * (H + 1);
  const pos = new Float32Array(n * 3);
  const dir = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const v = new THREE.Vector3();
  for (let j = 0; j <= H; j++) {
    const p = (j / H) * Math.PI;
    for (let i = 0; i <= W; i++) {
      const a = (i / W - 0.5) * Math.PI * 2;
      const k = j * (W + 1) + i;
      const nx = Math.sin(p) * Math.sin(a);
      const ny = Math.cos(p);
      const nz = Math.sin(p) * Math.cos(a);
      shape(F, nx, ny, nz, v);
      pos.set([v.x, v.y, v.z], k * 3);
      dir.set([nx, ny, nz], k * 3);
      uv.set([i / W, 1 - j / H], k * 2);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const a = j * (W + 1) + i;
      const b = a + W + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const nor = (g.attributes.normal as THREE.BufferAttribute).array as Float32Array;
  weld(nor);
  g.dispose();
  return { pos, nor, dir, uv, index };
}

/** smooth the normals across the seam at the back of the head and at the poles */
function weld(nor: Float32Array) {
  const avg = (ks: number[]) => {
    const s = [0, 0, 0];
    for (const k of ks) for (let c = 0; c < 3; c++) s[c] += nor[k * 3 + c];
    const l = Math.hypot(s[0], s[1], s[2]) || 1;
    for (const k of ks) for (let c = 0; c < 3; c++) nor[k * 3 + c] = s[c] / l;
  };
  for (let j = 0; j <= H; j++) avg([j * (W + 1), j * (W + 1) + W]);
  avg(Array.from({ length: W + 1 }, (_, i) => i));
  avg(Array.from({ length: W + 1 }, (_, i) => H * (W + 1) + i));
}

function gridGeometry(g: Grid, pos: Float32Array, keep: (k: number) => boolean, uvScale: [number, number] = [1, 1]): THREE.BufferGeometry | null {
  const index: number[] = [];
  for (let t = 0; t < g.index.length; t += 3) {
    const a = g.index[t];
    const b = g.index[t + 1];
    const c = g.index[t + 2];
    if (keep(a) || keep(b) || keep(c)) index.push(a, b, c);
  }
  if (!index.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const uv = new Float32Array(g.uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] = g.uv[i] * uvScale[0];
    uv[i + 1] = g.uv[i + 1] * uvScale[1];
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/**
 * A layer over the skin (hair, a beard, a helmet): each point of the head pushed out along its normal by
 * `thick` (m). Where the thickness is 0 the layer dips just under the skin, so its edge hides cleanly.
 */
function shell(g: Grid, thick: (k: number) => number, uvScale?: [number, number], bend?: (k: number, p: THREE.Vector3, t: number) => void) {
  const n = g.pos.length / 3;
  const pos = new Float32Array(n * 3);
  const ts = new Float32Array(n);
  const v = new THREE.Vector3();
  for (let k = 0; k < n; k++) {
    const t = Math.max(0, thick(k));
    ts[k] = t;
    // continuous: where the thickness falls to 0 the layer slips just under the skin, so edges are smooth
    const o = t - 0.0016;
    v.set(g.pos[k * 3] + g.nor[k * 3] * o, g.pos[k * 3 + 1] + g.nor[k * 3 + 1] * o, g.pos[k * 3 + 2] + g.nor[k * 3 + 2] * o);
    if (bend && t > 0) bend(k, v, t);
    pos.set([v.x, v.y, v.z], k * 3);
  }
  return gridGeometry(g, pos, (k) => ts[k] > 0.0001, uvScale);
}

// ------------------------------------------------------------------ textures

const texCache = new Map<string, THREE.Texture>();
function cached(key: string, make: () => THREE.Texture) {
  let t = texCache.get(key);
  if (!t) texCache.set(key, (t = make()));
  return t;
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

const hexRgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: string, b: string, t: number) => {
  const A = hexRgb(a);
  const B = hexRgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(",")})`;
};
const rgba = (h: string, a: number) => `rgba(${hexRgb(h).join(",")},${a})`;

/** strands running down from the crown, for hair and beards */
export function hairTexture(color: string): THREE.Texture {
  return cached(`hair|${color}`, () => {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d")!;
    g.fillStyle = mix(color, "#000000", 0.25);
    g.fillRect(0, 0, 256, 256);
    const r = rng(11);
    for (let i = 0; i < 900; i++) {
      const x = r() * 256;
      const y = r() * 256;
      const len = 20 + r() * 70;
      const lit = r();
      g.strokeStyle = lit > 0.7 ? mix(color, "#ffffff", 0.25 + r() * 0.15) : lit > 0.3 ? color : mix(color, "#000000", 0.4);
      g.globalAlpha = 0.5 + r() * 0.5;
      g.lineWidth = 0.8 + r() * 1.6;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + (r() - 0.5) * 8, y + len / 2, x + (r() - 0.5) * 6, y + len);
      g.stroke();
    }
    g.globalAlpha = 1;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  });
}

function irisTexture(color: string): THREE.Texture {
  return cached(`iris|${color}`, () => {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 64;
    const g = c.getContext("2d")!;
    // the cap is drawn in polar form: the top of the image is the centre (pupil), the bottom the rim
    const grad = g.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, "#050505");
    grad.addColorStop(0.32, "#050505");
    grad.addColorStop(0.36, mix(color, "#000000", 0.3));
    grad.addColorStop(0.6, color);
    grad.addColorStop(0.82, mix(color, "#000000", 0.25));
    grad.addColorStop(0.9, "#141414");
    grad.addColorStop(1, "#d8d0c8");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 64);
    const r = rng(5);
    for (let i = 0; i < 160; i++) {
      const x = r() * 128;
      g.strokeStyle = r() < 0.5 ? mix(color, "#ffffff", 0.35) : mix(color, "#000000", 0.4);
      g.globalAlpha = 0.5;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, 22 + r() * 4);
      g.lineTo(x + (r() - 0.5) * 3, 52);
      g.stroke();
    }
    g.globalAlpha = 1;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

/** fur: soft dark tufts */
export function furTexture(color: string): THREE.Texture {
  return cached(`fur|${color}`, () => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = mix(color, "#000000", 0.3);
    g.fillRect(0, 0, 128, 128);
    const r = rng(3);
    for (let i = 0; i < 700; i++) {
      const x = r() * 128;
      const y = r() * 128;
      g.strokeStyle = r() < 0.5 ? mix(color, "#ffffff", 0.2 * r()) : mix(color, "#000000", 0.5 * r());
      g.lineWidth = 1 + r() * 2;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (r() - 0.5) * 6, y + 6 + r() * 10);
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 2);
    return t;
  });
}

/** bare skin with (optionally) tattoo bands, for arms */
export function bodySkinTexture(a: Appearance): THREE.Texture {
  const tat = a.marks.includes("tattooArms");
  return cached(`body|${a.skin}|${tat}`, () => {
    const skin = SKIN_TONES[a.skin];
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d")!;
    g.fillStyle = skin;
    g.fillRect(0, 0, 256, 256);
    const r = rng(9);
    for (let i = 0; i < 500; i++) {
      g.fillStyle = r() < 0.5 ? rgba("#7a3a2a", 0.05) : rgba("#ffffff", 0.04);
      g.beginPath();
      g.arc(r() * 256, r() * 256, 2 + r() * 6, 0, Math.PI * 2);
      g.fill();
    }
    if (tat) {
      // knotwork bands around the upper arm and the forearm
      g.strokeStyle = "rgba(20,32,58,0.82)";
      for (const y0 of [60, 150]) {
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(0, y0);
        g.lineTo(256, y0);
        g.moveTo(0, y0 + 30);
        g.lineTo(256, y0 + 30);
        g.stroke();
        g.lineWidth = 3;
        for (let x = 0; x < 256; x += 32) {
          g.beginPath();
          g.moveTo(x, y0 + 4);
          g.bezierCurveTo(x + 16, y0 + 4, x + 16, y0 + 26, x + 32, y0 + 26);
          g.moveTo(x, y0 + 26);
          g.bezierCurveTo(x + 16, y0 + 26, x + 16, y0 + 4, x + 32, y0 + 4);
          g.stroke();
        }
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

const TW = 1024;
const TH = 512;

/** The face, painted: tone, cheeks, lips, brows, eye shadows, stubble, age lines, scars, tattoos, paint. */
function skinTexture(F: Face, a: Appearance): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = TW;
  c.height = TH;
  const g = c.getContext("2d")!;
  const skin = SKIN_TONES[a.skin];
  const dark = a.skin >= 5;
  const L = marks(F);
  const px = (x: number, y: number): [number, number] => {
    const [u, v] = uvAt(F, x, y);
    return [u * TW, v * TH];
  };
  /** metres on the face to pixels (about: the face is ~0.15 m across 1024 * 0.5 px) */
  const S = (TW * 0.5) / (Math.PI * F.rx);
  const r = rng(a.face * 31 + a.skin * 7 + 3);
  const blob = (x: number, y: number, rad: number, color: string, alpha: number, sy = 1) => {
    const [X, Y] = px(x, y);
    g.save();
    g.translate(X, Y);
    g.scale(1, sy);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, rad * S);
    gr.addColorStop(0, rgba(color, alpha));
    gr.addColorStop(1, rgba(color, 0));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, rad * S, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  const path = (pts: [number, number][], width: number, color: string) => {
    g.strokeStyle = color;
    g.lineWidth = width * S;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    pts.forEach(([x, y], i) => {
      const [X, Y] = px(x, y);
      if (i) g.lineTo(X, Y);
      else g.moveTo(X, Y);
    });
    g.stroke();
  };

  g.fillStyle = skin;
  g.fillRect(0, 0, TW, TH);
  // mottling: skin is never one flat colour
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() < 0.5 ? rgba("#8a3c2c", 0.035) : rgba("#fff4e8", 0.03);
    g.beginPath();
    g.arc(r() * TW, r() * TH, 1 + r() * 5, 0, Math.PI * 2);
    g.fill();
  }
  // warmth on the cheeks, nose and ears, darker around the eyes
  const warm = dark ? "#6a2a20" : "#c4544a";
  blob(0.045, F.eyeY - 0.03, 0.022, warm, dark ? 0.12 : 0.13);
  blob(-0.045, F.eyeY - 0.03, 0.022, warm, dark ? 0.12 : 0.13);
  blob(0, L.tipY + 0.004, 0.01, warm, 0.12);
  for (const s of [1, -1]) {
    blob(s * F.eyeX, F.eyeY + 0.002, 0.017, dark ? "#1a0d08" : "#5a3a40", dark ? 0.3 : 0.22, 0.75);
    blob(s * (F.eyeX + 0.004), F.eyeY - 0.011, 0.012, dark ? "#1a0d08" : "#5a3a44", 0.14, 0.6);
  }
  // lips
  const lip = dark ? mix(skin, "#3a1414", 0.35) : mix(skin, F.female ? "#a8484a" : "#9a5a50", F.female ? 0.36 : 0.22);
  for (const [dy, h, wv] of [
    [0.0058, 0.0042, 0.0225],
    [-0.0062, 0.0055, 0.021],
  ] as const) {
    const [X, Y] = px(0, L.mouthY + dy);
    g.save();
    g.translate(X, Y);
    g.fillStyle = lip;
    g.globalAlpha = 0.75;
    g.beginPath();
    g.ellipse(0, 0, wv * F.mouthW * S, h * S * 1.1, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.globalAlpha = 1;
  path([[-0.021 * F.mouthW, L.mouthY + 0.0004], [0, L.mouthY - 0.0005], [0.021 * F.mouthW, L.mouthY + 0.0004]], 0.0008, rgba(dark ? "#140806" : "#4a2020", 0.5));

  // stubble / a shaved head shadow
  const hair = a.age > 0.6 ? mix(a.hairColor, "#bdbab4", Math.min(1, (a.age - 0.6) * 2.5)) : a.hairColor;
  const stubble = !F.female && (a.beard === "stubble" || a.beard === "none" || a.beard === "short" || a.beard === "moustache" || a.beard === "goatee");
  if (stubble) {
    const k = a.beard === "none" ? 0.12 : 0.34;
    for (let i = 0; i < 2600; i++) {
      const x = (r() - 0.5) * 0.15;
      const y = L.mouthY + 0.03 - r() * 0.075;
      const beardLine = Math.abs(x) > 0.05 ? y < F.eyeY - 0.02 : y < L.mouthY + 0.018;
      if (!beardLine) continue;
      if (Math.abs(x) < 0.022 * F.mouthW && y < L.mouthY + 0.0095 && y > L.mouthY - 0.011) continue;
      const [X, Y] = px(x, y);
      g.fillStyle = rgba(hair.startsWith("#") ? hair : "#3a2a20", k);
      g.fillRect(X, Y, 1.6, 1.6);
    }
  }
  if (a.hair === "shaved" || a.hair === "topbraid") {
    // stubble over the scalp (the painted part of the head above the ears and at the back)
    for (let i = 0; i < 9000; i++) {
      const u = r();
      const v = r() * 0.5;
      const ang = (u - 0.5) * Math.PI * 2;
      const ny = Math.cos(v * Math.PI);
      const line = Math.abs(ang) < 0.7 ? 0.52 : Math.abs(ang) < 1.6 ? 0.22 : -0.3;
      if (ny < line) continue;
      g.fillStyle = rgba(hair.startsWith("#") ? hair : "#3a2a20", 0.42);
      g.fillRect(u * TW, v * TH, 1.8, 1.8);
    }
  }
  // brows: short strokes along an arc over each eye
  const browW = F.female ? 0.0028 : 0.0042;
  for (const s of [1, -1]) {
    for (let i = 0; i < 70; i++) {
      const t = i / 69;
      const x = s * (F.eyeX - 0.017 + t * 0.037);
      const y = F.eyeY + 0.0165 + Math.sin(t * Math.PI) * 0.004 - t * 0.003 + (F.female ? 0.002 : 0);
      const [X, Y] = px(x, y + (r() - 0.5) * browW);
      g.strokeStyle = rgba(a.hairColor === "#d9d6d0" || a.hairColor === "#d6b77a" ? mix(a.hairColor, "#3a2a1a", 0.5) : a.hairColor, 0.75);
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(X, Y);
      g.lineTo(X + s * 5, Y - 3);
      g.stroke();
    }
  }
  // lash line
  for (const s of [1, -1]) path([[s * (F.eyeX - 0.011), F.eyeY + 0.003], [s * F.eyeX, F.eyeY + 0.0068], [s * (F.eyeX + 0.012), F.eyeY + 0.0035]], F.female ? 0.0016 : 0.001, "rgba(15,8,6,0.75)");
  // age: lines on the brow and at the eyes
  if (a.age > 0.3) {
    const k = (a.age - 0.3) * 0.5;
    for (const dy of [0.034, 0.042, 0.05]) path([[-0.03, F.eyeY + dy], [0, F.eyeY + dy + 0.002], [0.03, F.eyeY + dy]], 0.0008, `rgba(60,30,20,${k})`);
    for (const s of [1, -1])
      for (const dy of [-0.004, 0.0, 0.004]) path([[s * (F.eyeX + 0.016), F.eyeY + dy], [s * (F.eyeX + 0.024), F.eyeY + dy * 1.6]], 0.0007, `rgba(60,30,20,${k})`);
    for (const s of [1, -1]) path([[s * 0.016, L.tipY - 0.002], [s * 0.024, L.mouthY - 0.004]], 0.0011, `rgba(60,30,20,${k * 0.8})`);
  }
  if (a.marks.includes("freckles"))
    for (let i = 0; i < 160; i++) {
      const [X, Y] = px((r() - 0.5) * 0.09, F.eyeY - 0.012 - r() * 0.03);
      g.fillStyle = rgba("#6a3018", 0.35);
      g.beginPath();
      g.arc(X, Y, 1 + r() * 1.5, 0, Math.PI * 2);
      g.fill();
    }
  // war paint
  const paint = a.paint ?? "#141414";
  if (a.marks.includes("paintEyes")) {
    g.fillStyle = rgba(paint, 0.85);
    g.beginPath();
    const pts: [number, number][] = [];
    for (let i = 0; i <= 20; i++) pts.push([-0.07 + i * 0.007, F.eyeY + 0.012 + (r() - 0.5) * 0.002]);
    for (let i = 20; i >= 0; i--) pts.push([-0.07 + i * 0.007, F.eyeY - 0.012 - (i % 3 === 0 ? 0.006 : 0) + (r() - 0.5) * 0.002]);
    pts.forEach(([x, y], i) => {
      const [X, Y] = px(x, y);
      if (i) g.lineTo(X, Y);
      else g.moveTo(X, Y);
    });
    g.closePath();
    g.fill();
  }
  if (a.marks.includes("paintStripes"))
    for (const s of [1, -1]) for (const dx of [0.0, 0.008]) path([[s * (F.eyeX - 0.002 + dx), F.eyeY - 0.012], [s * (F.eyeX + 0.003 + dx), F.eyeY - 0.04]], 0.0032, rgba(paint, 0.8));
  // tattoos: knotwork on the brow and temples, lines down the cheek
  if (a.marks.includes("tattooFace")) {
    const ink = "rgba(22,34,62,0.8)";
    path([[0, F.eyeY + 0.03], [0, F.eyeY + 0.058]], 0.0016, ink);
    for (const s of [1, -1]) {
      path([[0, F.eyeY + 0.044], [s * 0.012, F.eyeY + 0.05], [s * 0.018, F.eyeY + 0.042], [s * 0.01, F.eyeY + 0.036], [s * 0.003, F.eyeY + 0.04]], 0.0012, ink);
      path([[s * 0.055, F.eyeY + 0.03], [s * 0.06, F.eyeY + 0.01], [s * 0.058, F.eyeY - 0.015], [s * 0.05, F.eyeY - 0.035]], 0.0014, ink);
      path([[s * 0.062, F.eyeY + 0.022], [s * 0.068, F.eyeY + 0.002]], 0.0012, ink);
      for (let i = 0; i < 4; i++) {
        const [X, Y] = px(s * (0.055 - i * 0.002), F.eyeY - 0.018 - i * 0.006);
        g.fillStyle = ink;
        g.beginPath();
        g.arc(X, Y, 2.6, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  // scars: a pale seam with a darker edge
  const scar = (pts: [number, number][], w: number) => {
    path(pts, w * 1.9, rgba(dark ? "#2a1410" : "#7a3a34", 0.45));
    path(pts, w, rgba(dark ? "#b08a78" : "#f0c4b4", 0.9));
  };
  if (a.marks.includes("scarBrow")) scar([[F.eyeX - 0.004, F.eyeY + 0.03], [F.eyeX + 0.002, F.eyeY + 0.012], [F.eyeX + 0.008, F.eyeY - 0.012], [F.eyeX + 0.012, F.eyeY - 0.026]], 0.0016);
  if (a.marks.includes("scarCheek")) scar([[-0.062, F.eyeY - 0.012], [-0.05, F.eyeY - 0.028], [-0.036, F.eyeY - 0.044]], 0.0018);
  if (a.marks.includes("scarLip")) scar([[0.009, L.mouthY + 0.014], [0.006, L.mouthY], [0.004, L.mouthY - 0.012]], 0.0013);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------------ hair, beards, helmets

/** the line where hair starts, as a height on the unit head, around the head (angle 0 = front) */
function hairline(ang: number) {
  const a = Math.abs(ang);
  const pts = [
    [0, 0.5],
    [0.6, 0.42],
    [1.0, 0.3],
    [1.45, 0.2],
    [1.75, 0.02],
    [2.3, -0.25],
    [Math.PI, -0.42],
  ];
  for (let i = 0; i < pts.length - 1; i++)
    if (a <= pts[i + 1][0]) {
      const t = (a - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
      return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
    }
  return -0.42;
}

function taperTube(points: THREE.Vector3[], r0: number, r1: number, radial = 10, seg = 24): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const g = new THREE.TubeGeometry(curve, seg, 1, radial, false);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const frames = curve.computeFrenetFrames(seg, false);
  const p = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    const c = curve.getPointAt(i / seg);
    const r = r0 + (r1 - r0) * (i / seg);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      p.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(k, p.x, p.y, p.z);
    }
  }
  void frames;
  g.computeVertexNormals();
  return g;
}

/** a plait: overlapping lobes alternating left and right down a curve */
function braid(points: THREE.Vector3[], r: number, lobes: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < lobes; i++) {
    const t = (i + 0.5) / lobes;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const rr = r * (1 - t * 0.45);
    const s = new THREE.SphereGeometry(1, 10, 8);
    s.scale(rr * 1.05, rr * 1.7, rr * 0.9);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (i % 2 ? 1 : -1) * 0.5));
    s.applyQuaternion(q);
    s.translate(p.x, p.y, p.z);
    parts.push(s.toNonIndexed());
  }
  // a band and a tuft at the end
  const end = curve.getPointAt(1);
  const tuft = new THREE.ConeGeometry(r * 0.7, r * 2.6, 8);
  tuft.rotateX(Math.PI);
  tuft.translate(end.x, end.y - r * 1.1, end.z);
  parts.push(tuft.toNonIndexed());
  const merged = mergeAll(parts);
  return merged;
}

function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let count = 0;
  for (const p of parts) count += p.attributes.position.count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let o = 0;
  for (const p of parts) {
    const n = p.attributes.position.count;
    pos.set(p.attributes.position.array as Float32Array, o * 3);
    nor.set(p.attributes.normal.array as Float32Array, o * 3);
    if (p.attributes.uv) uv.set(p.attributes.uv.array as Float32Array, o * 2);
    o += n;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

export interface HeadMats {
  plate: THREE.Material;
  trim: THREE.Material;
  cloth: THREE.Material;
  leather: THREE.Material;
  plume: THREE.Material;
}

function mk(geo: THREE.BufferGeometry, mat: THREE.Material, at?: { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number }) {
  const m = new THREE.Mesh(geo, mat);
  if (at) {
    m.position.set(at.x ?? 0, at.y ?? 0, at.z ?? 0);
    m.rotation.set(at.rx ?? 0, at.ry ?? 0, at.rz ?? 0);
  }
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** materials of a face; made once per champion */
export function skinMats(a: Appearance) {
  const skin = SKIN_TONES[a.skin];
  const F = faceOf(a);
  const face = new THREE.MeshStandardMaterial({ map: skinTexture(F, a), roughness: 0.58, metalness: 0, emissive: new THREE.Color(skin).multiplyScalar(0.05) });
  const plain = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.62, emissive: new THREE.Color(skin).multiplyScalar(0.05) });
  const lid = new THREE.MeshStandardMaterial({ color: new THREE.Color(skin).multiplyScalar(0.86), roughness: 0.62 });
  const body = new THREE.MeshStandardMaterial({ map: bodySkinTexture(a), roughness: 0.62, emissive: new THREE.Color(skin).multiplyScalar(0.04) });
  const hairCol = a.age > 0.6 ? new THREE.Color(a.hairColor).lerp(new THREE.Color("#bdbab4"), Math.min(1, (a.age - 0.6) * 2.5)) : new THREE.Color(a.hairColor);
  const hair = new THREE.MeshStandardMaterial({ map: hairTexture(`#${hairCol.getHexString()}`), roughness: 0.55, side: THREE.DoubleSide });
  return { face, plain, lid, body, hair, F };
}
export type SkinMats = ReturnType<typeof skinMats>;

/**
 * Build a champion's head on `head` (the neck joint's child; +z is forward). Returns the meshes that need
 * keeping apart (the eyes, which turn with the gaze).
 */
export function buildHumanHead(head: THREE.Object3D, a: Appearance, sk: SkinMats, m: HeadMats) {
  const F = sk.F;
  const grid = headGrid(F);
  const L = marks(F);

  // skin
  const skinGeo = gridGeometry(grid, grid.pos, () => true)!;
  // keep the welded normals (smooth over the seam)
  skinGeo.setAttribute("normal", new THREE.BufferAttribute(grid.nor.slice(), 3));
  head.add(mk(skinGeo, sk.face));

  // neck
  head.add(mk(new THREE.CylinderGeometry(F.female ? 0.047 : 0.056, F.female ? 0.055 : 0.066, 0.15, 16), sk.plain, { y: -0.105, z: -0.018 }));

  // eyes: a wet white ball, an iris cap, upper and lower lids, lashes
  const eyeR = 0.0118;
  const white = new THREE.MeshStandardMaterial({ color: "#ebe3da", roughness: 0.1 });
  const iris = new THREE.MeshStandardMaterial({ map: irisTexture(a.eyes), roughness: 0.15 });
  for (const s of [1, -1]) {
    const front = surfaceAt(F, s * F.eyeX, F.eyeY);
    const at = new THREE.Vector3(s * F.eyeX, F.eyeY + F.cy, front.z - eyeR + 0.0025);
    const ball = mk(new THREE.SphereGeometry(eyeR, 18, 12), white, { x: at.x, y: at.y, z: at.z });
    ball.userData.keep = true;
    const cap = new THREE.SphereGeometry(eyeR * 1.004, 18, 6, 0, Math.PI * 2, 0, 0.62);
    cap.rotateX(Math.PI / 2);
    const capM = mk(cap, iris);
    ball.add(capM);
    head.add(ball);
    // lids
    const up = new THREE.SphereGeometry(eyeR * 1.1, 18, 8, 0, Math.PI * 2, 0, Math.PI * 0.4);
    up.rotateX(-0.12);
    head.add(mk(up, sk.lid, { x: at.x, y: at.y, z: at.z }));
    const lo = new THREE.SphereGeometry(eyeR * 1.08, 18, 6, 0, Math.PI * 2, Math.PI * 0.77, Math.PI * 0.23);
    lo.rotateX(0.12);
    head.add(mk(lo, sk.lid, { x: at.x, y: at.y, z: at.z }));
  }

  // ears
  for (const s of [1, -1]) {
    const ear = new THREE.SphereGeometry(1, 14, 10);
    ear.scale(0.0095, F.female ? 0.024 : 0.028, 0.018);
    head.add(mk(ear, sk.plain, { x: s * (F.rx * 0.97), y: F.cy + F.eyeY - 0.008, z: F.cz - 0.012, ry: s * 0.35, rz: s * -0.12 }));
    const inner = new THREE.SphereGeometry(1, 10, 8);
    inner.scale(0.005, F.female ? 0.014 : 0.017, 0.01);
    head.add(mk(inner, sk.lid, { x: s * (F.rx * 0.97 + 0.0055), y: F.cy + F.eyeY - 0.008, z: F.cz - 0.01, ry: s * 0.35 }));
  }

  // ---- hair
  const H_ = (k: number) => [grid.dir[k * 3], grid.dir[k * 3 + 1], grid.dir[k * 3 + 2]];
  const ang = (k: number) => Math.atan2(grid.dir[k * 3], grid.dir[k * 3 + 2]);
  const covered = a.helmet === "barbute" || a.helmet === "wrap" || a.helmet === "kettle" || a.helmet === "nasal" || a.helmet === "crested";
  const capThick: Record<HairStyle, number> = { short: 0.008, cropped: 0.0035, long: 0.009, ponytail: 0.0055, braids: 0.006, bun: 0.0055, curly: 0.016, topbraid: 0.007, shaved: 0, bald: 0 };
  const base = capThick[a.hair];
  if (base > 0) {
    const g = shell(
      grid,
      (k) => {
        const [nx, ny] = H_(k);
        const line = hairline(ang(k));
        let t = base * sm(-0.04, 0.2, ny - line);
        if (a.hair === "topbraid") t *= sm(0.42, 0.25, Math.abs(nx)) * sm(-0.1, 0.1, ny);
        if (a.hair === "short") t += 0.005 * Math.max(0, ny) * sm(-0.04, 0.2, ny - line);
        if (a.hair === "curly") t *= 0.75 + 0.35 * Math.sin(k * 1.7) * Math.sin(k * 0.37);
        if (a.hair === "long" && ny < 0.2) t *= 1.2;
        return t;
      },
      [5, 3],
    );
    if (g) head.add(mk(g, sk.hair));
  }
  const back = (y: number, z: number) => new THREE.Vector3(0, y, z);
  if (a.hair === "long") {
    // a curtain from the back of the head over the shoulders
    const g = new THREE.CylinderGeometry(0.083, 0.13, 0.28, 24, 6, true, Math.PI * 0.5 - 1.75 + Math.PI, 3.5);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = (0.14 - y) / 0.28;
      pos.setZ(i, pos.getZ(i) * (1 + 0.15 * t) - 0.02 - t * 0.03);
      pos.setX(i, pos.getX(i) * (F.female ? 0.95 : 1));
    }
    g.computeVertexNormals();
    head.add(mk(g, sk.hair, { y: F.cy - 0.12 }));
  }
  if (a.hair === "ponytail") head.add(mk(taperTube([back(0.1, -0.09), back(0.06, -0.135), back(-0.04, -0.16), back(-0.16, -0.155), back(-0.25, -0.13)], 0.022, 0.009), sk.hair));
  if (a.hair === "bun") {
    head.add(mk(new THREE.SphereGeometry(0.032, 16, 12), sk.hair, { y: F.cy + F.ry + 0.006, z: F.cz - 0.03 }));
    head.add(mk(new THREE.TorusGeometry(0.02, 0.005, 6, 14), m.cloth, { y: F.cy + F.ry - 0.01, z: F.cz - 0.03, rx: Math.PI / 2 }));
  }
  if (a.hair === "braids") {
    for (const s of [1, -1]) head.add(mk(braid([new THREE.Vector3(s * 0.05, 0.05, -0.07), new THREE.Vector3(s * 0.07, -0.05, -0.08), new THREE.Vector3(s * 0.075, -0.17, -0.06), new THREE.Vector3(s * 0.07, -0.28, -0.03)], 0.016, 10), sk.hair));
  }
  if (a.hair === "topbraid") head.add(mk(braid([back(0.08, -0.1), back(0.0, -0.14), back(-0.12, -0.15), back(-0.26, -0.13)], 0.017, 10), sk.hair));

  // ---- beard
  if (a.beard !== "none" && a.beard !== "stubble" && a.sex === "m") {
    const beard = a.beard;
    const full = beard === "full" || beard === "braided";
    const g = shell(
      grid,
      (k) => {
        const px = grid.pos[k * 3];
        const py = grid.pos[k * 3 + 1] - F.cy;
        const nz = grid.dir[k * 3 + 2];
        const ax = Math.abs(px);
        const box = (v: number, lo: number, hi: number, soft: number) => sm(lo - soft, lo + soft, v) * sm(hi + soft, hi - soft, v);
        const mouth = box(ax, -1, 0.022 * F.mouthW, 0.003) * box(py, L.mouthY - 0.011, L.mouthY + 0.008, 0.0025);
        const tache = box(ax, -1, 0.028, 0.004) * box(py, L.mouthY + 0.005, L.tipY - 0.006, 0.0025);
        const front = sm(-0.4, -0.25, nz);
        if (beard === "moustache") return front * (1 - mouth) * (tache * 0.005 + box(ax, 0.017, 0.03, 0.003) * box(py, L.mouthY - 0.012, L.mouthY + 0.006, 0.003) * 0.004);
        const chinZone = box(ax, -1, 0.026, 0.006) * sm(L.mouthY - 0.002, L.mouthY - 0.012, py);
        if (beard === "goatee") return front * (1 - mouth) * Math.max(tache * 0.004, chinZone * 0.006);
        // cheeks and jaw: below a line rising from the mouth corners to the sideburns
        const top = L.mouthY + 0.012 + (F.eyeY - 0.004 - (L.mouthY + 0.012)) * sm(0.02, 0.066, ax);
        const inBeard = sm(top + 0.004, top - 0.02, py);
        let t = Math.max(tache, inBeard) * (beard === "short" ? 0.0045 : 0.009);
        if (full) t += 0.008 * sm(0.05, 0.0, ax) * sm(L.chinY + 0.025, L.chinY + 0.005, py);
        t *= front * (1 - mouth);
        return t;
      },
      [4, 3],
      full
        ? (k, p) => {
            // a full beard hangs below the chin
            const px = grid.pos[k * 3];
            const py = grid.pos[k * 3 + 1] - F.cy;
            const low = sm(L.mouthY, L.chinY - 0.02, py) * sm(0.06, 0.0, Math.abs(px));
            p.y -= low * (beard === "braided" ? 0.045 : 0.03);
            p.z += low * 0.012;
          }
        : undefined,
    );
    if (g) head.add(mk(g, sk.hair));
    if (beard === "braided") head.add(mk(braid([new THREE.Vector3(0, F.cy + L.chinY - 0.05, 0.08), new THREE.Vector3(0, F.cy + L.chinY - 0.1, 0.085), new THREE.Vector3(0, F.cy + L.chinY - 0.16, 0.08)], 0.012, 6), sk.hair));
  }

  // ---- helmet (always open-faced: the face stays in view)
  const helm = (mask: (nx: number, ny: number, nz: number) => number, off: number, mat: THREE.Material) => {
    const g = shell(grid, (k) => {
      const [nx, ny, nz] = H_(k);
      return mask(nx, ny, nz) * off;
    });
    if (g) head.add(mk(g, mat));
  };
  switch (a.helmet) {
    case "circlet": {
      const band = new THREE.TorusGeometry(1, 0.06, 6, 40);
      band.scale(F.rx * 1.05, F.rz * 1.06, 0.006 / 0.06 * 0.06 * 10);
      band.rotateX(Math.PI / 2);
      head.add(mk(band, m.trim, { y: F.cy + F.ry * 0.5, z: F.cz - 0.006, rx: 0.12 }));
      break;
    }
    case "kettle": {
      helm((nx, ny) => sm(0.24, 0.32, ny), 0.02, m.plate);
      const brim = new THREE.CylinderGeometry(0.16, 0.175, 0.012, 32, 1, true);
      brim.scale(1, 1, 1.12);
      head.add(mk(brim, m.plate, { y: F.cy + F.ry * 0.27, z: F.cz - 0.01 }));
      const top = new THREE.RingGeometry(0.095, 0.16, 32);
      top.rotateX(-Math.PI / 2);
      top.scale(1, 1, 1.12);
      head.add(mk(top, m.plate, { y: F.cy + F.ry * 0.27 + 0.006, z: F.cz - 0.01 }));
      break;
    }
    case "nasal": {
      helm((nx, ny) => sm(0.32, 0.4, ny) * (1 + 1.6 * Math.max(0, ny - 0.75) ** 2), 0.02, m.plate);
      head.add(mk(new THREE.BoxGeometry(0.012, 0.055, 0.008), m.plate, { y: F.cy + F.eyeY + 0.01, z: surfaceAt(F, 0, F.eyeY + 0.01).z + 0.012, rx: -0.15 }));
      const rim = new THREE.TorusGeometry(1, 0.08, 6, 40);
      rim.scale(F.rx + 0.022, F.rz + 0.024, 0.08);
      rim.rotateX(Math.PI / 2);
      head.add(mk(rim, m.trim, { y: F.cy + F.ry * 0.36, z: F.cz - 0.004 }));
      break;
    }
    case "crested": {
      helm((nx, ny, nz) => sm(0.3, 0.38, ny + (nz < 0 ? Math.min(0.6, -nz * 0.8) : 0)), 0.021, m.plate);
      for (const s of [1, -1]) {
        const cheek = new THREE.BoxGeometry(0.008, 0.075, 0.06);
        head.add(mk(cheek, m.plate, { x: s * (F.rx + 0.008), y: F.cy - 0.005, z: F.cz + 0.025, rz: s * 0.08, ry: s * -0.2 }));
      }
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, F.cy + F.ry * 0.7, 0.07), new THREE.Vector3(0, F.cy + F.ry + 0.05, 0.0), new THREE.Vector3(0, F.cy + F.ry + 0.035, -0.1), new THREE.Vector3(0, F.cy + 0.02, -0.15)]);
      const tube = new THREE.TubeGeometry(curve, 20, 0.032, 8, false);
      tube.scale(0.45, 1, 1);
      tube.computeVertexNormals();
      head.add(mk(tube, m.plume));
      break;
    }
    case "barbute":
      // a deep helmet over the skull, ears and nape, open at the front in a U around the face
      helm((nx, ny, nz) => {
        const open = sm(0.25, 0.42, nz) * sm(0.66, 0.55, Math.abs(nx)) * sm(0.47, 0.38, ny) * sm(-0.95, -0.8, ny);
        return sm(-0.78, -0.66, ny) * (1 - open);
      }, 0.022, m.plate);
      head.add(mk(new THREE.BoxGeometry(0.012, 0.01, 0.22), m.trim, { y: F.cy + F.ry + 0.022, z: F.cz - 0.01 }));
      break;
    case "wrap": {
      helm((nx, ny, nz) => sm(0.2, 0.3, ny + (nz < 0.2 ? 0.35 : 0) + (nz < -0.2 ? 0.25 : 0)), 0.016, m.cloth);
      const band = new THREE.TorusGeometry(1, 0.1, 6, 40);
      band.scale(F.rx + 0.017, F.rz + 0.018, 0.12);
      band.rotateX(Math.PI / 2);
      head.add(mk(band, m.leather, { y: F.cy + F.ry * 0.36, z: F.cz - 0.002, rx: 0.1 }));
      const tail = new THREE.PlaneGeometry(0.08, 0.24, 1, 4);
      head.add(mk(tail, m.cloth, { y: F.cy - 0.1, z: F.cz - F.rz - 0.01, rx: 0.12 }));
      break;
    }
  }
  void covered;
}

/** head height above the neck joint where the top of the skull is (for the camera framing in the preview) */
export const HEAD_TOP = 0.15;
