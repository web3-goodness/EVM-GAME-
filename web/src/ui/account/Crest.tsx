import { useId } from "react";
import { CREST_ART } from "./crestArt";

// Each house has its own enamel field colour.
export const CREST_FIELD: Record<string, { field: string; deep: string; name: string }> = {
  raven: { field: "#2c2f3a", deep: "#101219", name: "House of the Raven" },
  lion: { field: "#8e1d1d", deep: "#3d0808", name: "House of the Lion" },
  wolf: { field: "#3a4a5c", deep: "#151d27", name: "House of the Wolf" },
  dragon: { field: "#1f5a3a", deep: "#0a2416", name: "House of the Dragon" },
  bear: { field: "#5c3b22", deep: "#24150a", name: "House of the Bear" },
  eagle: { field: "#1d3f7a", deep: "#0a1835", name: "House of the Eagle" },
  stag: { field: "#4a2a5e", deep: "#1c0f26", name: "House of the Stag" },
  boar: { field: "#6b4c1a", deep: "#2b1d07", name: "House of the Boar" },
};

export const crestColor = (id: string | null | undefined) => CREST_FIELD[id ?? ""]?.field ?? "#3a3f4a";
export const crestPath = (id: string | null | undefined) => CREST_ART[id ?? ""]?.d ?? null;

const SHIELD = "M256 18 L452 58 C454 230 420 380 256 494 C92 380 58 230 60 58 Z";
const INNER = "M256 46 L426 80 C426 232 396 362 256 462 C116 362 86 232 86 80 Z";

/** A heraldic shield: steel rim, gold bezel, enamel field and a gold charge, all with metallic shading. */
export function Crest({ id, size = 96, className = "" }: { id: string | null | undefined; size?: number; className?: string }) {
  const uid = useId().replace(/:/g, "");
  const f = CREST_FIELD[id ?? ""] ?? { field: "#3a3f4a", deep: "#15181e", name: "" };
  const art = CREST_ART[id ?? ""];
  return (
    <svg className={`crest ${className}`} width={size} height={size * 1.04} viewBox="0 0 512 532" role="img" aria-label={f.name || "Crest"}>
      <defs>
        <linearGradient id={`steel${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f2f4f6" />
          <stop offset="0.25" stopColor="#9aa1a9" />
          <stop offset="0.5" stopColor="#d9dde1" />
          <stop offset="0.75" stopColor="#6c737b" />
          <stop offset="1" stopColor="#b9bfc5" />
        </linearGradient>
        <linearGradient id={`gold${uid}`} x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0" stopColor="#fff1c1" />
          <stop offset="0.3" stopColor="#e2bd62" />
          <stop offset="0.55" stopColor="#9c7424" />
          <stop offset="0.8" stopColor="#e9c86f" />
          <stop offset="1" stopColor="#7d5a17" />
        </linearGradient>
        <radialGradient id={`field${uid}`} cx="0.38" cy="0.3" r="0.85">
          <stop offset="0" stopColor={lighten(f.field, 0.25)} />
          <stop offset="0.55" stopColor={f.field} />
          <stop offset="1" stopColor={f.deep} />
        </radialGradient>
        <pattern id={`damask${uid}`} width="36" height="36" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M18 4 L22 18 L18 32 L14 18 Z" fill="#000" opacity="0.13" />
        </pattern>
        <linearGradient id={`gloss${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.32" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <filter id={`emboss${uid}`} x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#000" floodOpacity="0.55" />
        </filter>
        <clipPath id={`clip${uid}`}>
          <path d={INNER} />
        </clipPath>
      </defs>
      <g filter={`url(#emboss${uid})`}>
        <path d={SHIELD} fill={`url(#steel${uid})`} stroke="#2a2d31" strokeWidth="5" />
        <path d={SHIELD} transform="translate(256 266) scale(0.955) translate(-256 -266)" fill="none" stroke={`url(#gold${uid})`} strokeWidth="14" />
        <path d={INNER} fill={`url(#field${uid})`} />
        <path d={INNER} fill={`url(#damask${uid})`} />
        {art && (
          <g clipPath={`url(#clip${uid})`}>
            <g transform="translate(256 262) scale(0.62) translate(-256 -256)">
              <path d={art.d} fill="#000" opacity="0.45" transform="translate(6 10)" />
              <path d={art.d} fill={`url(#gold${uid})`} stroke="#5e4310" strokeWidth="4" />
            </g>
          </g>
        )}
        <path d={INNER} fill={`url(#gloss${uid})`} />
        {[
          [256, 34],
          [86, 66],
          [426, 66],
          [256, 480],
        ].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="9" fill={`url(#gold${uid})`} stroke="#3d2c0a" strokeWidth="2" />
        ))}
      </g>
    </svg>
  );
}

function lighten(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const f = (c: number) => Math.round(c + (255 - c) * k);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
