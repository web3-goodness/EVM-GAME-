// Live Modern Warfare (1v1 between two people): the message shapes shared by the server (server/src/warlive.ts) and the
// browser (warRemote.ts), and a fingerprint of the battle state so both sides can prove they see the same battle.
import type { War, WarCommand, WarResult } from "./war.ts";
import type { StakeNotice, StakeSettled } from "./stakes.ts";

/** browser -> server */
export type WarClientMsg =
  | { t: "hello"; token: string }
  | { t: "queue" }
  | { t: "cancel" }
  | { t: "cmd"; c: WarCommand }
  | { t: "leave" };

/** server -> browser */
export type WarServerMsg =
  | { t: "welcome"; name: string }
  | { t: "queued"; waiting: number }
  | { t: "cancelled" }
  | { t: "match"; id: string; seed: number; seat: 0 | 1; opp: { name: string; connected: boolean }; history: unknown[][][] }
  | { t: "tick"; n: number; c: unknown[][] }
  | { t: "hash"; n: number; h: number }
  | { t: "opp"; connected: boolean; graceMs?: number }
  | { t: "over"; result: WarResult; why?: string; stakes?: StakeNotice }
  | StakeSettled
  | { t: "error"; code: string; msg: string };

/** seconds a disconnected player has to come back before the match is given to the other side */
export const LIVE_GRACE_MS = 30_000;
/** the server sends its fingerprint every this many ticks */
export const LIVE_HASH_EVERY = 20;

/** FNV-style fingerprint of everything that decides the battle: units, health, positions, funds, points */
export function warHash(w: War): number {
  let h = (2166136261 ^ w.tick) >>> 0;
  const mix = (v: number) => {
    h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  };
  mix(w.ents.length);
  for (const e of w.ents) {
    mix(e.id);
    mix(e.alive ? 1 : 0);
    mix(Math.round(e.hp * 100));
    mix(Math.round(e.x));
    mix(Math.round(e.z));
  }
  mix(Math.round(w.cmd[0].funds * 100));
  mix(Math.round(w.cmd[1].funds * 100));
  for (const p of w.points) mix(p.owner ?? -1);
  return h;
}
