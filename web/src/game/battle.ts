// Exact mirror of contracts/src/BattleMath.sol (integer math, same seed derivation).
// Also records every round so the client can animate a replay of an on-chain battle.

import { encodeAbiParameters, keccak256 } from "viem";

export const ROUNDS = 5;
const GARRISON_ATTACK_PCT = 50;
const TOWER = 6;
const WALL = 7;
const CATAPULT = 3;

export interface BattleInput {
  attackers: number[];
  garrison: number[];
  levels: number[];
  unitAttack: number[];
  unitHp: number[];
  towerDamagePerLevel: number;
  seed: bigint;
}

export interface RoundFrame {
  round: number;
  varA: number;
  varD: number;
  attAliveStart: number[];
  defAliveStart: number[];
  attAliveEnd: number[];
  defAliveEnd: number[];
  hpStart: number[];
  hpEnd: number[];
  towerFired: boolean;
  /** Buildings that took damage this round, in hit order. */
  buildingsHit: number[];
}

export interface BattleResult {
  attackerSurvivors: number[];
  garrisonSurvivors: number[];
  destructionBps: number;
  townHallDestroyed: boolean;
  stars: number;
  order: number[];
  maxHp: number[];
  frames: RoundFrame[];
}

export function hpPerLevel(b: number): number {
  if (b === 0) return 250;
  if (b <= 3) return 80;
  if (b <= 5) return 120;
  if (b === TOWER) return 150;
  return 200;
}

export function counterPct(i: number, j: number): number {
  if (i === CATAPULT) return 50;
  if ((i === 0 && j === 2) || (i === 2 && j === 1) || (i === 1 && j === 0)) return 150;
  return 100;
}

export function roundRandom(seed: bigint, k: number): bigint {
  return BigInt(keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [seed, BigInt(k)])));
}

const div = (a: number, b: number) => Math.floor(a / b);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

export function targetOrder(levels: number[], seed: bigint): number[] {
  const order: number[] = [];
  if (levels[WALL] > 0) order.push(WALL);
  const start = order.length;
  for (let b = 0; b < 7; b++) if (levels[b] > 0) order.push(b);
  const m = order.length - start;
  for (let i = m; i > 1; i--) {
    const j = Number(roundRandom(seed, 1000 + i) % BigInt(i));
    const a = start + i - 1;
    const c = start + j;
    [order[a], order[c]] = [order[c], order[a]];
  }
  return order;
}

function unitDamage(alive: number[], targets: number[], attack: number[]): number {
  const total = sum(targets);
  if (total === 0) return 0;
  let dmg = 0;
  for (let i = 0; i < 4; i++) {
    if (alive[i] === 0) continue;
    let m = 0;
    for (let j = 0; j < 4; j++) m += targets[j] * counterPct(i, j);
    dmg += div(alive[i] * attack[i] * m, total * 100);
  }
  return dmg;
}

function applyDamage(pools: number[], dmg: number) {
  const total = sum(pools);
  if (total === 0 || dmg === 0) return;
  if (dmg >= total) {
    pools.fill(0);
    return;
  }
  for (let j = 0; j < 4; j++) pools[j] -= div(dmg * pools[j], total);
}

function alive(pools: number[], hp: number[]): number[] {
  return pools.map((p, i) => (hp[i] !== 0 ? div(p + hp[i] - 1, hp[i]) : 0));
}

export function simulate(inp: BattleInput): BattleResult {
  const att = inp.attackers.map((n, i) => n * inp.unitHp[i]);
  const def = inp.garrison.map((n, i) => n * inp.unitHp[i]);
  const hp = inp.levels.map((l, b) => l * hpPerLevel(b));
  const maxHp = [...hp];
  const totalHp = sum(hp);
  const order = targetOrder(inp.levels, inp.seed);
  const towerDmg = inp.levels[TOWER] * inp.towerDamagePerLevel;
  const frames: RoundFrame[] = [];

  for (let round = 0; round < ROUNDS; round++) {
    const attAlive = alive(att, inp.unitHp);
    if (sum(attAlive) === 0 || sum(hp) === 0) break;
    const defAlive = alive(def, inp.unitHp);
    const hpStart = [...hp];

    const rnd = roundRandom(inp.seed, round);
    const varA = 90 + Number(rnd % 21n);
    const varD = 90 + Number((rnd >> 128n) % 21n);

    const towerFired = hp[TOWER] > 0 && towerDmg > 0;
    let dDmg = hp[TOWER] > 0 ? towerDmg : 0;
    dDmg += div(unitDamage(defAlive, att, inp.unitAttack) * GARRISON_ATTACK_PCT, 100);
    dDmg = div(dDmg * varD, 100);

    // strikeGarrison
    let frac = 10_000;
    const defTotal = sum(def);
    if (defTotal > 0) {
      const g = div(unitDamage(attAlive, def, inp.unitAttack) * varA, 100);
      if (g >= defTotal && g > 0) {
        def.fill(0);
        frac = div((g - defTotal) * 10_000, g);
      } else {
        applyDamage(def, g);
        frac = 0;
      }
    }

    // strikeBuildings
    const buildingsHit: number[] = [];
    if (frac > 0) {
      let normal = 0;
      for (let i = 0; i < 3; i++) normal += attAlive[i] * inp.unitAttack[i];
      const siege = div(attAlive[CATAPULT] * inp.unitAttack[CATAPULT] * varA, 100);
      normal = div(normal * varA, 100);
      for (let k = 0; k < order.length && frac > 0; k++) {
        const b = order[k];
        if (hp[b] === 0) continue;
        let power = b === TOWER || b === WALL ? normal + 2 * siege : normal + siege;
        power = div(power * frac, 10_000);
        if (power === 0) break;
        buildingsHit.push(b);
        if (power >= hp[b]) {
          frac = div(frac * (power - hp[b]), power);
          hp[b] = 0;
        } else {
          hp[b] -= power;
          frac = 0;
        }
      }
    }

    applyDamage(att, dDmg);
    frames.push({
      round,
      varA,
      varD,
      attAliveStart: attAlive,
      defAliveStart: defAlive,
      attAliveEnd: alive(att, inp.unitHp),
      defAliveEnd: alive(def, inp.unitHp),
      hpStart,
      hpEnd: [...hp],
      towerFired,
      buildingsHit,
    });
  }

  const remaining = sum(hp);
  const destructionBps = totalHp === 0 ? 10_000 : div((totalHp - remaining) * 10_000, totalHp);
  const townHallDestroyed = inp.levels[0] > 0 && hp[0] === 0;
  const stars = (destructionBps >= 5000 ? 1 : 0) + (townHallDestroyed ? 1 : 0) + (destructionBps === 10_000 ? 1 : 0);
  return {
    attackerSurvivors: alive(att, inp.unitHp),
    garrisonSurvivors: alive(def, inp.unitHp),
    destructionBps,
    townHallDestroyed,
    stars,
    order,
    maxHp,
    frames,
  };
}

// ------------------------------------------------------------------ economy rules (mirror BattleEngine.sol)

export const LOOT_BPS = 2000;
export const PROTECTED_BASE = 500;
export const PROTECTED_PER_STORAGE = 250;
export const FOOD_PER_HOUSING = 10;
export const MATCH_RANGE = 300;
export const REPEAT_WINDOW = 24 * 3600;
export const SHIELD_PER_STAR = 4 * 3600;
export const NEWBIE_PROTECTION = 2 * 3600;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
/** Solidity int division truncates toward zero. */
const tdiv = (a: number, b: number) => Math.trunc(a / b);

export function trophyDelta(attT: number, defT: number, stars: number, repeat: boolean): [number, number] {
  const diff = tdiv(defT - attT, 20);
  if (stars > 0) {
    let gain = tdiv(clamp(30 + diff, 5, 60) * stars, 3);
    if (gain < 1) gain = 1;
    if (repeat) gain = tdiv(gain, 2);
    const taken = Math.min(gain, defT);
    return [gain, -taken];
  }
  const loss = clamp(20 - diff, 5, 40);
  return [-Math.min(loss, attT), tdiv(loss, 2)];
}

export function lootable(balances: number[], storageLevel: number): number[] {
  const prot = PROTECTED_BASE + PROTECTED_PER_STORAGE * storageLevel * storageLevel;
  return balances.map((b) => (b > prot ? div((b - prot) * LOOT_BPS, 10_000) : 0));
}

/** Build the simulation input the same way BattleEngine._input() does. */
export function battleInput(
  cfg: { units: { attack: number; hitpoints: number }[]; buildings: { baseOutput: number }[] },
  sent: number[],
  garrison: number[],
  levels: number[],
  seed: bigint,
): BattleInput {
  return {
    attackers: sent,
    garrison,
    levels,
    unitAttack: cfg.units.map((u) => u.attack),
    unitHp: cfg.units.map((u) => u.hitpoints),
    towerDamagePerLevel: cfg.buildings[TOWER].baseOutput,
    seed,
  };
}
