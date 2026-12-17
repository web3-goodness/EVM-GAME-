// Player preferences for the duel: how the camera turns (touch swipe and mouse), and comfort / accessibility
// options for the injury feedback. Stored in this browser (localStorage); nothing here changes the rules.

export interface DuelSettings {
  /** horizontal look speed, 1 = default */
  lookX: number;
  /** vertical look speed, 1 = default */
  lookY: number;
  invertY: boolean;
  /** 0 = turns exactly with the finger, up to 0.9 = very soft */
  smoothing: number;
  /** tone down the red edges and flashes when hurt */
  reduceEffects: boolean;
  /** no camera shake on impacts */
  noShake: boolean;
  /** breathing and heartbeat when hurt, 0..1 */
  bodyVolume: number;
  /** reduced violence: no blood, sparks and dust instead */
  noBlood: boolean;
}

export const DEFAULT_SETTINGS: DuelSettings = {
  lookX: 1,
  lookY: 1,
  invertY: false,
  smoothing: 0.35,
  reduceEffects: false,
  noShake: false,
  bodyVolume: 0.8,
  noBlood: false,
};

const KEY = "empire-wars:duel-settings";
const subs = new Set<() => void>();
let current: DuelSettings = load();

function load(): DuelSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<DuelSettings> | null;
    return sanitize({ ...DEFAULT_SETTINGS, ...(raw ?? {}) });
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

function sanitize(s: DuelSettings): DuelSettings {
  return {
    lookX: clamp(s.lookX, 0.2, 3, 1),
    lookY: clamp(s.lookY, 0.2, 3, 1),
    invertY: s.invertY === true,
    smoothing: clamp(s.smoothing, 0, 0.9, 0.35),
    reduceEffects: s.reduceEffects === true,
    noShake: s.noShake === true,
    bodyVolume: clamp(s.bodyVolume, 0, 1, 0.8),
    noBlood: s.noBlood === true,
  };
}

export function duelSettings(): DuelSettings {
  return current;
}

export function saveDuelSettings(patch: Partial<DuelSettings>) {
  current = sanitize({ ...current, ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* private mode: keep for this visit */
  }
  for (const f of subs) f();
}

export function subscribeDuelSettings(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}
