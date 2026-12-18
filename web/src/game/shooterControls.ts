export const SHOOTER_CONTROL_IDS = [
  "fire",
  "aim",
  "crouch",
  "reload",
  "microphone",
  "sound",
  "camera",
  "fullscreen",
  "leave",
] as const;

export type ShooterControlId = (typeof SHOOTER_CONTROL_IDS)[number];
export interface ShooterControlPosition {
  x: number;
  y: number;
}
export type ShooterControlLayout = Partial<Record<ShooterControlId, ShooterControlPosition>>;

export function normalizeJoystick(dx: number, dy: number, radius: number) {
  const safeRadius = Math.max(1, radius);
  const x = dx / safeRadius;
  const y = dy / safeRadius;
  const magnitude = Math.hypot(x, y);
  const scale = magnitude > 1 ? 1 / magnitude : 1;
  return {
    moveX: x * scale,
    moveY: -y * scale,
    sprint: magnitude >= 0.95,
  };
}

export function shooterControlStorageKey(token: string | null) {
  let hash = 2166136261;
  for (const char of token || "anonymous") hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `modern-warfare-controls-v1-${(hash >>> 0).toString(36)}`;
}

export function parseShooterControlLayout(value: unknown): ShooterControlLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const positions: ShooterControlLayout = {};
  for (const id of SHOOTER_CONTROL_IDS) {
    const position = source[id];
    if (!position || typeof position !== "object") continue;
    const { x, y } = position as Record<string, unknown>;
    if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) continue;
    if (x < 0 || x > 1 || y < 0 || y > 1) continue;
    positions[id] = { x, y };
  }
  return positions;
}
