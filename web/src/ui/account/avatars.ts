// Must match AVATARS in server/src/accounts.ts.
export const AVATAR_META: Record<string, { emoji: string; label: string }> = {
  raven: { emoji: "🐦‍⬛", label: "Raven" },
  lion: { emoji: "🦁", label: "Lion" },
  wolf: { emoji: "🐺", label: "Wolf" },
  dragon: { emoji: "🐉", label: "Dragon" },
  bear: { emoji: "🐻", label: "Bear" },
  eagle: { emoji: "🦅", label: "Eagle" },
  stag: { emoji: "🦌", label: "Stag" },
  boar: { emoji: "🐗", label: "Boar" },
};

export const AVATAR_IDS = Object.keys(AVATAR_META);
export const avatarEmoji = (id: string | null | undefined) => (id && AVATAR_META[id]?.emoji) || "🛡️";
