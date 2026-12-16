import { ICONS, type IconId } from "./icons";

/** A game-icons.net glyph (CC BY 3.0), drawn in the current text colour. */
export function Icon({ id, size = 22, className = "" }: { id: IconId; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <path d={ICONS[id].d} fill="currentColor" />
    </svg>
  );
}
