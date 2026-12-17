// Graphics settings: Low / Medium / High, remembered per browser.

export type QualityLevel = "low" | "medium" | "high";

export interface Quality {
  level: QualityLevel;
  /** shadow map size, 0 = no shadows */
  shadows: number;
  pixelRatio: number;
  terrainSegments: number;
  /** tree/snow density multiplier */
  vegetation: number;
  /** grass density multiplier, 0 = none */
  grass: number;
  antialias: boolean;
  particles: number;
}

const KEY = "empire-wars:gfx";

export function defaultQualityLevel(): QualityLevel {
  const saved = localStorage.getItem(KEY) as QualityLevel | null;
  if (saved === "low" || saved === "medium" || saved === "high") return saved;
  const coarse = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
  return coarse ? "medium" : "high";
}

export function saveQualityLevel(level: QualityLevel) {
  localStorage.setItem(KEY, level);
}

export function quality(level: QualityLevel): Quality {
  const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
  switch (level) {
    case "low":
      return { level, shadows: 0, pixelRatio: Math.min(dpr, 1), terrainSegments: 90, vegetation: 0.45, grass: 0, antialias: false, particles: 0.5 };
    case "medium":
      return { level, shadows: 1024, pixelRatio: Math.min(dpr, 1.5), terrainSegments: 140, vegetation: 0.75, grass: 0.5, antialias: true, particles: 0.8 };
    default:
      return { level, shadows: 2048, pixelRatio: Math.min(dpr, 2), terrainSegments: 200, vegetation: 1, grass: 1, antialias: true, particles: 1 };
  }
}

/** the graphics chip's name, if the browser tells us */
export function gpuName(): string {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    const name = ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return name;
  } catch {
    return "";
  }
}

/**
 * Modern Warfare battles draw a few hundred units at once, so on integrated graphics (Intel HD/UHD, phones) they
 * start one step lower than the other modes. A level the player picked themselves, or ?gfx= in the address, wins.
 */
export function battleQualityLevel(): QualityLevel {
  const forced = typeof location !== "undefined" ? new URLSearchParams(location.search).get("gfx") : null;
  if (forced === "low" || forced === "medium" || forced === "high") return forced;
  const saved = localStorage.getItem(KEY) as QualityLevel | null;
  if (saved === "low" || saved === "medium" || saved === "high") return saved;
  const gpu = gpuName();
  if (/swiftshader|llvmpipe|software/i.test(gpu)) return "low";
  if (/intel.*(hd|uhd)|mali|adreno|powervr|apple gpu/i.test(gpu)) return "medium";
  return defaultQualityLevel();
}
