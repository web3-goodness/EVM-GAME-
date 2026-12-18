import { FIELD_X, FIELD_Z, HOUSES } from "./war.js";

export const SHOOTER_HZ = 30;
export const SHOOTER_MATCH_SECONDS = 180;
export const SHOOTER_KILLS_TO_WIN = 5;

export type ShooterMapId = "frontline" | "ironclad-yard" | "dustline";
export type ShooterPropKind = "house" | "sandbag" | "container" | "concrete" | "rock" | "wreck" | "gantry";

export interface ShooterObstacle {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  kind: ShooterPropKind;
  color: string;
}

export interface ShooterMap {
  id: ShooterMapId;
  name: string;
  description: string;
  theme: "field" | "industrial" | "desert";
  halfWidth: number;
  halfDepth: number;
  spawnX: number;
  obstacles: ShooterObstacle[];
}

const mirror = (props: ShooterObstacle[]): ShooterObstacle[] =>
  props.flatMap((p) => (Math.abs(p.x) < 0.001 ? [p] : [p, { ...p, x: -p.x }]));

const frontlineHouses: ShooterObstacle[] = HOUSES.map((h) => ({
  x: h.x / 100,
  z: h.z / 100,
  width: 8,
  depth: 7,
  height: 5.7,
  kind: "house",
  color: "#b9a98e",
}));

const frontlineCover: ShooterObstacle[] = [
  { x: 0, z: 0, width: 13, depth: 1.2, height: 1.05, kind: "sandbag", color: "#81765f" },
  { x: -17, z: -16, width: 8, depth: 1.15, height: 1.1, kind: "sandbag", color: "#766d58" },
  { x: -17, z: 16, width: 8, depth: 1.15, height: 1.1, kind: "sandbag", color: "#766d58" },
  { x: 17, z: -16, width: 8, depth: 1.15, height: 1.1, kind: "sandbag", color: "#766d58" },
  { x: 17, z: 16, width: 8, depth: 1.15, height: 1.1, kind: "sandbag", color: "#766d58" },
  { x: 0, z: -30, width: 10, depth: 1.3, height: 1.1, kind: "sandbag", color: "#766d58" },
  { x: 0, z: 30, width: 10, depth: 1.3, height: 1.1, kind: "sandbag", color: "#766d58" },
];

const yardProps: ShooterObstacle[] = mirror([
  { x: 13, z: 0, width: 12, depth: 2.8, height: 2.8, kind: "container", color: "#36545a" },
  { x: 9, z: -11, width: 2.8, depth: 11, height: 2.8, kind: "container", color: "#52694f" },
  { x: 20, z: 15, width: 11, depth: 2.8, height: 2.8, kind: "container", color: "#6b5040" },
  { x: 0, z: -19, width: 9, depth: 2.5, height: 1.3, kind: "concrete", color: "#777b78" },
  { x: 0, z: 19, width: 9, depth: 2.5, height: 1.3, kind: "concrete", color: "#777b78" },
  { x: 6, z: 8, width: 5, depth: 1.1, height: 0.95, kind: "sandbag", color: "#82755a" },
]);

const dustlineProps: ShooterObstacle[] = mirror([
  { x: 11, z: 0, width: 3.2, depth: 14, height: 3.5, kind: "rock", color: "#92734f" },
  { x: 19, z: -13, width: 10, depth: 3.4, height: 2.1, kind: "rock", color: "#a17f55" },
  { x: 19, z: 13, width: 10, depth: 3.4, height: 2.1, kind: "rock", color: "#a17f55" },
  { x: 0, z: -8, width: 2.8, depth: 8, height: 2.2, kind: "wreck", color: "#675d4a" },
  { x: 0, z: 8, width: 2.8, depth: 8, height: 2.2, kind: "wreck", color: "#675d4a" },
  { x: 7, z: -21, width: 8, depth: 2.5, height: 1.15, kind: "sandbag", color: "#a1845e" },
]);

export const SHOOTER_MAPS: Record<ShooterMapId, ShooterMap> = {
  frontline: {
    id: "frontline",
    name: "Frontline",
    description: "The original Modern Warfare field: village houses, forest belts, and familiar capture-point cover.",
    theme: "field",
    halfWidth: FIELD_X / 100,
    halfDepth: FIELD_Z / 100,
    spawnX: 48,
    obstacles: [...frontlineHouses, ...frontlineCover],
  },
  "ironclad-yard": {
    id: "ironclad-yard",
    name: "Ironclad Yard",
    description: "A compact freight terminal of stacked containers, concrete lanes, and crossing sightlines.",
    theme: "industrial",
    halfWidth: 46,
    halfDepth: 30,
    spawnX: 34,
    obstacles: [...yardProps, { x: 0, z: 0, width: 2, depth: 10, height: 2, kind: "gantry", color: "#494d4a" }],
  },
  dustline: {
    id: "dustline",
    name: "Dustline",
    description: "A sun-baked desert outpost cut by broken rock ridges, wreckage, and short flank routes.",
    theme: "desert",
    halfWidth: 44,
    halfDepth: 30,
    spawnX: 32,
    obstacles: dustlineProps,
  },
};

export const SHOOTER_MAP_IDS = Object.keys(SHOOTER_MAPS) as ShooterMapId[];

export function isShooterMapId(value: unknown): value is ShooterMapId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SHOOTER_MAPS, value);
}

export interface ShooterInput {
  moveX: number;
  moveY: number;
  yaw: number;
  pitch: number;
  fire: boolean;
  aim: boolean;
  sprint: boolean;
  crouch: boolean;
  reload: boolean;
  weapon: 0 | 1;
}

export interface ShooterPlayerState {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  health: number;
  kills: number;
  deaths: number;
  weapon: 0 | 1;
  ammo: number;
  reserve: number;
  reloadTicks: number;
  respawnTicks: number;
  moving: boolean;
  crouch: boolean;
  aiming: boolean;
  firing: boolean;
  shotAge: number;
  hitAge: number;
}

export type ShooterEvent =
  | { type: "shot"; player: 0 | 1; weapon: 0 | 1; x: number; z: number; yaw: number; pitch: number; hit: boolean }
  | { type: "hit"; player: 0 | 1; damage: number; headshot: boolean }
  | { type: "kill"; player: 0 | 1; victim: 0 | 1; kills: number }
  | { type: "respawn"; player: 0 | 1 }
  | { type: "reload"; player: 0 | 1; weapon: 0 | 1 };

export interface ShooterResult {
  winner: 0 | 1 | -1;
  reason: "score" | "time" | "surrender" | "disconnect" | "cancelled";
}

export interface ShooterSnapshot {
  tick: number;
  phase: "countdown" | "fight" | "over";
  countdown: number;
  timeLeft: number;
  players: [ShooterPlayerState, ShooterPlayerState];
  events: ShooterEvent[];
  result: ShooterResult | null;
}

export function sanitizeShooterInput(value: unknown): ShooterInput {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const n = (x: unknown, limit: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(-limit, Math.min(limit, x)) : 0);
  const yaw = typeof v.yaw === "number" && Number.isFinite(v.yaw) ? Math.atan2(Math.sin(v.yaw), Math.cos(v.yaw)) : 0;
  const pitch = typeof v.pitch === "number" && Number.isFinite(v.pitch) ? Math.max(-0.85, Math.min(0.65, v.pitch)) : 0;
  return {
    moveX: n(v.moveX, 1),
    moveY: n(v.moveY, 1),
    yaw,
    pitch,
    fire: v.fire === true,
    aim: v.aim === true,
    sprint: v.sprint === true,
    crouch: v.crouch === true,
    reload: v.reload === true,
    weapon: v.weapon === 1 ? 1 : 0,
  };
}

export const SHOOTER_WEAPONS = [
  {
    name: "Assault rifle",
    shortName: "RIFLE",
    magazine: 30,
    reserve: 90,
    damage: 30,
    headMultiplier: 1.5,
    interval: 5,
    reload: 54,
    range: 95,
    spread: 0.012,
    movingSpread: 0.009,
    recoil: 0.012,
    recovery: 0.018,
  },
  {
    name: "Marksman rifle",
    shortName: "DMR",
    magazine: 10,
    reserve: 40,
    damage: 56,
    headMultiplier: 1.65,
    interval: 18,
    reload: 72,
    range: 130,
    spread: 0.004,
    movingSpread: 0.022,
    recoil: 0.035,
    recovery: 0.02,
  },
] as const;

const emptyInput = (): ShooterInput => ({
  moveX: 0,
  moveY: 0,
  yaw: 0,
  pitch: 0,
  fire: false,
  aim: false,
  sprint: false,
  crouch: false,
  reload: false,
  weapon: 0,
});
const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

function rayBox(origin: [number, number, number], dir: [number, number, number], box: ShooterObstacle, max: number): number {
  let low = 0;
  let high = max;
  const mins = [box.x - box.width / 2, 0, box.z - box.depth / 2];
  const maxs = [box.x + box.width / 2, box.height, box.z + box.depth / 2];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-8) {
      if (origin[i] < mins[i] || origin[i] > maxs[i]) return Infinity;
      continue;
    }
    let a = (mins[i] - origin[i]) / dir[i];
    let b = (maxs[i] - origin[i]) / dir[i];
    if (a > b) [a, b] = [b, a];
    low = Math.max(low, a);
    high = Math.min(high, b);
    if (high < low) return Infinity;
  }
  return low <= max ? low : Infinity;
}

function raySphere(
  origin: [number, number, number],
  dir: [number, number, number],
  center: [number, number, number],
  radius: number,
  max: number,
): number {
  const ox = origin[0] - center[0];
  const oy = origin[1] - center[1];
  const oz = origin[2] - center[2];
  const b = ox * dir[0] + oy * dir[1] + oz * dir[2];
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const d = b * b - c;
  if (d < 0) return Infinity;
  const t = -b - Math.sqrt(d);
  return t >= 0 && t <= max ? t : Infinity;
}

export class ShooterMatch {
  tick = 0;
  phase: ShooterSnapshot["phase"] = "countdown";
  result: ShooterResult | null = null;
  readonly players: [ShooterPlayerState, ShooterPlayerState];
  private inputs: [ShooterInput, ShooterInput] = [emptyInput(), emptyInput()];
  private cooldown: [number, number] = [0, 0];
  private clips: [[number, number], [number, number]] = [
    [SHOOTER_WEAPONS[0].magazine, SHOOTER_WEAPONS[1].magazine],
    [SHOOTER_WEAPONS[0].magazine, SHOOTER_WEAPONS[1].magazine],
  ];
  private reserves: [[number, number], [number, number]] = [
    [SHOOTER_WEAPONS[0].reserve, SHOOTER_WEAPONS[1].reserve],
    [SHOOTER_WEAPONS[0].reserve, SHOOTER_WEAPONS[1].reserve],
  ];
  private recoil: [number, number] = [0, 0];
  private randomState: number;
  private events: ShooterEvent[] = [];

  constructor(readonly mapId: ShooterMapId, readonly seed: number) {
    this.randomState = seed >>> 0 || 1;
    const map = SHOOTER_MAPS[mapId];
    this.players = [0, 1].map((seat) => ({
      x: (seat === 0 ? -1 : 1) * map.spawnX,
      z: 0,
      yaw: seat === 0 ? Math.PI / 2 : -Math.PI / 2,
      pitch: 0,
      health: 100,
      kills: 0,
      deaths: 0,
      weapon: 0,
      ammo: SHOOTER_WEAPONS[0].magazine,
      reserve: SHOOTER_WEAPONS[0].reserve,
      reloadTicks: 0,
      respawnTicks: 0,
      moving: false,
      crouch: false,
      aiming: false,
      firing: false,
      shotAge: 99,
      hitAge: 99,
    })) as [ShooterPlayerState, ShooterPlayerState];
  }

  setInput(seat: 0 | 1, input: unknown) {
    this.inputs[seat] = sanitizeShooterInput(input);
  }

  blockingObstacle(seat: 0 | 1): ShooterObstacle | null {
    const shooter = this.players[seat];
    const target = this.players[1 - seat];
    const dx = target.x - shooter.x;
    const dz = target.z - shooter.z;
    const distance = Math.max(0.01, Math.hypot(dx, dz));
    const origin: [number, number, number] = [shooter.x, shooter.crouch ? 1.25 : 1.55, shooter.z];
    const center: [number, number, number] = [target.x, target.crouch ? 0.9 : 1.05, target.z];
    const yaw = Math.atan2(dx, dz);
    const pitch = Math.atan2(center[1] - origin[1], distance);
    const cp = Math.cos(pitch);
    const direction: [number, number, number] = [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp];
    const torso = raySphere(origin, direction, center, 0.43, distance + 1);
    let nearest = torso;
    let blocker: ShooterObstacle | null = null;
    for (const obstacle of SHOOTER_MAPS[this.mapId].obstacles) {
      const wall = rayBox(origin, direction, obstacle, distance + 1);
      if (wall < nearest) {
        nearest = wall;
        blocker = obstacle;
      }
    }
    return blocker;
  }

  canOccupy(x: number, z: number): boolean {
    const map = SHOOTER_MAPS[this.mapId];
    return (
      Math.abs(x) <= map.halfWidth - 0.6 &&
      Math.abs(z) <= map.halfDepth - 0.6 &&
      !this.collides(map, x, z)
    );
  }

  private random() {
    let value = this.randomState;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this.randomState = value >>> 0 || 1;
    return this.randomState / 0x1_0000_0000;
  }

  start() {
    if (this.phase === "countdown") this.phase = "fight";
  }

  tickOnce() {
    if (this.phase === "over") return this.snapshot();
    this.tick++;
    this.events = [];
    if (this.phase === "countdown") {
      if (this.tick >= 3 * SHOOTER_HZ) {
        this.phase = "fight";
        this.tick = 0;
      }
      return this.snapshot();
    }

    const map = SHOOTER_MAPS[this.mapId];
    const attacks: { attacker: 0 | 1; damage: number; headshot: boolean }[] = [];
    for (const seat of [0, 1] as const) {
      const p = this.players[seat];
      const input = this.inputs[seat];
      p.shotAge += 1 / SHOOTER_HZ;
      p.hitAge += 1 / SHOOTER_HZ;
      p.firing = false;
      this.recoil[seat] = Math.max(0, this.recoil[seat] - SHOOTER_WEAPONS[p.weapon].recovery / SHOOTER_HZ);
      if (p.respawnTicks > 0) {
        p.respawnTicks--;
        if (p.respawnTicks === 0) {
          p.x = (seat === 0 ? -1 : 1) * map.spawnX;
          p.z = 0;
          p.health = 100;
          const w = SHOOTER_WEAPONS[p.weapon];
          const loaded = Math.min(w.magazine - this.clips[seat][p.weapon], this.reserves[seat][p.weapon]);
          this.clips[seat][p.weapon] += loaded;
          this.reserves[seat][p.weapon] -= loaded;
          p.ammo = this.clips[seat][p.weapon];
          p.reserve = this.reserves[seat][p.weapon];
          p.reloadTicks = 0;
          p.yaw = seat === 0 ? Math.PI / 2 : -Math.PI / 2;
          p.pitch = 0;
          this.events.push({ type: "respawn", player: seat });
        }
        continue;
      }
      p.yaw += clamp(angleDiff(p.yaw, input.yaw), -0.5, 0.5);
      p.pitch = clamp(input.pitch, -0.85, 0.65);
      p.crouch = input.crouch;
      p.aiming = input.aim;
      if (input.weapon !== p.weapon && p.reloadTicks === 0) {
        p.weapon = input.weapon;
        p.ammo = this.clips[seat][p.weapon];
        p.reserve = this.reserves[seat][p.weapon];
      }
      if (p.reloadTicks > 0) {
        p.reloadTicks--;
        if (p.reloadTicks === 0) {
          const w = SHOOTER_WEAPONS[p.weapon];
          const loaded = Math.min(w.magazine - p.ammo, p.reserve);
          p.ammo += loaded;
          p.reserve -= loaded;
          this.clips[seat][p.weapon] = p.ammo;
          this.reserves[seat][p.weapon] = p.reserve;
        }
      } else if ((input.reload || p.ammo === 0) && p.ammo < SHOOTER_WEAPONS[p.weapon].magazine && p.reserve > 0) {
        p.reloadTicks = SHOOTER_WEAPONS[p.weapon].reload;
        this.events.push({ type: "reload", player: seat, weapon: p.weapon });
      }
      if (this.cooldown[seat] > 0) this.cooldown[seat]--;

      const mag = Math.hypot(input.moveX, input.moveY);
      const moveX = mag > 1 ? input.moveX / mag : input.moveX;
      const moveY = mag > 1 ? input.moveY / mag : input.moveY;
      const speed = p.crouch ? 1.7 : input.aim ? 3.2 : input.sprint ? 6.1 : 4.5;
      const fx = Math.sin(p.yaw);
      const fz = Math.cos(p.yaw);
      const rightX = Math.cos(p.yaw);
      const rightZ = -Math.sin(p.yaw);
      const dx = (fx * moveY + rightX * moveX) * speed / SHOOTER_HZ;
      const dz = (fz * moveY + rightZ * moveX) * speed / SHOOTER_HZ;
      p.moving = Math.hypot(dx, dz) > 0.001;
      const nextX = clamp(p.x + dx, -map.halfWidth + 0.6, map.halfWidth - 0.6);
      const nextZ = clamp(p.z + dz, -map.halfDepth + 0.6, map.halfDepth - 0.6);
      if (!this.collides(map, nextX, p.z)) p.x = nextX;
      if (!this.collides(map, p.x, nextZ)) p.z = nextZ;
      if (p.moving && !input.crouch && input.fire) p.pitch = clamp(p.pitch + 0.012, -0.85, 0.65);
    }

    for (const seat of [0, 1] as const) {
      const p = this.players[seat];
      const input = this.inputs[seat];
      if (p.respawnTicks > 0) continue;
      if (input.fire && p.reloadTicks === 0 && p.ammo > 0 && this.cooldown[seat] === 0) {
        const w = SHOOTER_WEAPONS[p.weapon];
        this.cooldown[seat] = w.interval;
        p.ammo--;
        this.clips[seat][p.weapon] = p.ammo;
        p.firing = true;
        p.shotAge = 0;
        const target = this.players[1 - seat];
        const spread = w.spread * (input.aim ? 0.45 : 1) + (p.moving ? w.movingSpread : 0) + this.recoil[seat];
        const shotYaw = p.yaw + (this.random() * 2 - 1) * spread;
        const shotPitch = p.pitch + (this.random() * 2 - 1) * spread;
        this.recoil[seat] = Math.min(0.16, this.recoil[seat] + w.recoil * (input.aim ? 0.55 : 1));
        const cp = Math.cos(shotPitch);
        const dir: [number, number, number] = [Math.sin(shotYaw) * cp, Math.sin(shotPitch), Math.cos(shotYaw) * cp];
        const origin: [number, number, number] = [p.x, p.crouch ? 1.25 : 1.55, p.z];
        const wall = Math.min(...map.obstacles.map((b) => rayBox(origin, dir, b, w.range)));
        const head = raySphere(origin, dir, [target.x, target.crouch ? 1.45 : 1.7, target.z], 0.24, w.range);
        const torso = raySphere(origin, dir, [target.x, target.crouch ? 0.9 : 1.05, target.z], 0.43, w.range);
        const headshot = head < torso && head < wall;
        const hit = (headshot || torso < wall) && target.health > 0 && target.respawnTicks === 0;
        this.events.push({ type: "shot", player: seat, weapon: p.weapon, x: p.x, z: p.z, yaw: shotYaw, pitch: shotPitch, hit });
        if (hit) attacks.push({ attacker: seat, damage: Math.round(w.damage * (headshot ? w.headMultiplier : 1)), headshot });
      }
    }

    const damage = [0, 0];
    const killers: (0 | 1 | null)[] = [null, null];
    for (const a of attacks) {
      const victim = (1 - a.attacker) as 0 | 1;
      if (this.players[victim].health <= 0) continue;
      damage[victim] += a.damage;
      killers[victim] = a.attacker;
      this.events.push({ type: "hit", player: victim, damage: a.damage, headshot: a.headshot });
    }
    for (const victim of [0, 1] as const) {
      if (damage[victim] === 0) continue;
      const p = this.players[victim];
      p.health = Math.max(0, p.health - damage[victim]);
      p.hitAge = 0;
      if (p.health === 0 && killers[victim] !== null) {
        const killer = killers[victim]!;
        this.players[killer].kills++;
        p.deaths++;
        p.respawnTicks = 75;
        this.events.push({ type: "kill", player: killer, victim, kills: this.players[killer].kills });
      }
    }
    if (this.players[0].kills >= SHOOTER_KILLS_TO_WIN || this.players[1].kills >= SHOOTER_KILLS_TO_WIN) {
      const winner = this.players[0].kills === this.players[1].kills ? -1 : this.players[0].kills > this.players[1].kills ? 0 : 1;
      this.finish(winner, "score");
    }
    if (this.tick >= SHOOTER_MATCH_SECONDS * SHOOTER_HZ) {
      const [a, b] = this.players;
      this.finish(a.kills === b.kills ? -1 : a.kills > b.kills ? 0 : 1, "time");
    }
    return this.snapshot();
  }

  private collides(map: ShooterMap, x: number, z: number): boolean {
    return map.obstacles.some((b) => Math.abs(x - b.x) < b.width / 2 + 0.48 && Math.abs(z - b.z) < b.depth / 2 + 0.48);
  }

  finish(winner: ShooterResult["winner"], reason: ShooterResult["reason"]) {
    if (this.phase === "over") return;
    this.phase = "over";
    this.result = { winner, reason };
  }

  snapshot(): ShooterSnapshot {
    return {
      tick: this.tick,
      phase: this.phase,
      countdown: this.phase === "countdown" ? Math.max(0, 3 - Math.floor(this.tick / SHOOTER_HZ)) : 0,
      timeLeft: Math.max(0, SHOOTER_MATCH_SECONDS - Math.floor(this.tick / SHOOTER_HZ)),
      players: this.players.map((p) => ({ ...p })) as [ShooterPlayerState, ShooterPlayerState],
      events: [...this.events],
      result: this.result,
    };
  }
}
