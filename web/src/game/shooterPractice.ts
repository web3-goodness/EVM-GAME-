import {
  SHOOTER_MAPS,
  SHOOTER_HZ,
  SHOOTER_WEAPONS,
  ShooterMatch,
  sanitizeShooterInput,
  type ShooterInput,
  type ShooterEvent,
  type ShooterMapId,
  type ShooterSnapshot,
} from "./shooter.js";
import type { ShooterClientState, ShooterSession } from "./shooterTypes.js";

function nextPracticeWaypoint(game: ShooterMatch) {
  const map = SHOOTER_MAPS[game.mapId];
  const bot = game.players[1];
  const human = game.players[0];
  const step = 4;
  const inset = 1;
  const columns = Math.floor((2 * (map.halfWidth - inset)) / step) + 1;
  const rows = Math.floor((2 * (map.halfDepth - inset)) / step) + 1;
  const toColumn = (x: number) => Math.max(0, Math.min(columns - 1, Math.round((x + map.halfWidth - inset) / step)));
  const toRow = (z: number) => Math.max(0, Math.min(rows - 1, Math.round((z + map.halfDepth - inset) / step)));
  const position = (node: number) => {
    const column = node % columns;
    const row = Math.floor(node / columns);
    return { x: -map.halfWidth + inset + column * step, z: -map.halfDepth + inset + row * step };
  };
  const start = toRow(bot.z) * columns + toColumn(bot.x);
  const previous = new Int32Array(columns * rows).fill(-2);
  const queue = new Int32Array(columns * rows);
  previous[start] = -1;
  queue[0] = start;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const node = queue[head++];
    const column = node % columns;
    const row = Math.floor(node / columns);
    const neighbors = [
      column > 0 ? node - 1 : -1,
      column + 1 < columns ? node + 1 : -1,
      row > 0 ? node - columns : -1,
      row + 1 < rows ? node + columns : -1,
    ];
    for (const neighbor of neighbors) {
      if (neighbor < 0 || previous[neighbor] !== -2) continue;
      const point = position(neighbor);
      if (!game.canOccupy(point.x, point.z)) continue;
      previous[neighbor] = node;
      queue[tail++] = neighbor;
    }
  }

  let destination = start;
  let destinationDistance = Math.hypot(bot.x - human.x, bot.z - human.z);
  for (let node = 0; node < previous.length; node++) {
    if (previous[node] === -2) continue;
    const point = position(node);
    const distance = Math.hypot(point.x - human.x, point.z - human.z);
    if (distance < destinationDistance) {
      destination = node;
      destinationDistance = distance;
    }
  }
  if (destination === start) return null;
  while (previous[destination] !== start && previous[destination] !== -1) destination = previous[destination];
  return position(destination);
}

export function shooterPracticeBotInput(game: ShooterMatch): ShooterInput {
  const human = game.players[0];
  const bot = game.players[1];
  const dx = human.x - bot.x;
  const dz = human.z - bot.z;
  const distance = Math.max(0.01, Math.hypot(dx, dz));
  const weapon = (distance > 36 ? 1 : 0) as 0 | 1;
  const profile = SHOOTER_WEAPONS[weapon];
  const blocker = game.blockingObstacle(1);
  const reload = bot.ammo === 0 && bot.reserve > 0;
  let moveX = 0;
  let moveY = 0;
  if (blocker || distance > 22) {
    const waypoint = nextPracticeWaypoint(game);
    if (waypoint) {
      const goalX = waypoint.x - bot.x;
      const goalZ = waypoint.z - bot.z;
      const moveYaw = Math.atan2(goalX, goalZ);
      const aimYaw = Math.atan2(dx, dz);
      const relativeYaw = moveYaw - aimYaw;
      moveX = Math.sin(relativeYaw);
      moveY = Math.cos(relativeYaw);
    }
  }
  if (!blocker && distance < 10) moveY = -0.3;
  const aim = distance <= profile.range * 0.9;

  return sanitizeShooterInput({
    moveX,
    moveY,
    yaw: Math.atan2(dx, dz),
    pitch: Math.atan2(-0.5, distance),
    fire: !blocker && aim && distance <= profile.range && !reload && Math.hypot(moveX, moveY) < 0.1,
    aim,
    sprint: blocker !== null || distance > 38,
    reload,
    weapon,
  });
}

export class ShooterPracticeSession implements ShooterSession {
  state: ShooterClientState = { kind: "connecting" };
  match: ShooterSession["match"] = null;
  snapshot: ShooterSnapshot | null = null;
  opponentConnected = true;
  opponentGraceUntil = 0;
  private game: ShooterMatch | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private currentInput = sanitizeShooterInput({});
  private pendingEvents: ShooterEvent[] = [];
  private nextMatch = 0;
  private closed = false;

  constructor(private onChange: () => void) {}

  connect() {
    this.closed = false;
    this.setState({ kind: "selecting" });
  }

  ready() {
    if (this.state.kind === "found") this.setState({ kind: "playing" });
  }

  input(input: ShooterInput) {
    this.currentInput = sanitizeShooterInput(input);
  }

  queue(mapId: ShooterMapId) {
    if (this.closed) return;
    this.stopTimer();
    this.game = new ShooterMatch(mapId, Math.floor(Math.random() * 1_000_000_000));
    this.currentInput = sanitizeShooterInput({});
    this.pendingEvents = [];
    this.match = {
      id: `practice-${++this.nextMatch}`,
      seat: 0,
      mapId,
      opponent: "Training Rival",
      connected: true,
    };
    this.snapshot = this.game.snapshot();
    this.setState({ kind: "found", opponent: this.match.opponent });
    this.timer = setInterval(() => this.tick(), 1000 / SHOOTER_HZ);
  }

  cancel() {
    if (this.game && this.game.phase !== "over") this.game.finish(-1, "cancelled");
    this.stopTimer();
    this.game = null;
    this.match = null;
    this.snapshot = null;
    this.setState({ kind: "selecting" });
  }

  leave() {
    if (this.game && this.game.phase !== "over") {
      this.game.finish(-1, this.game.phase === "countdown" ? "cancelled" : "surrender");
      this.snapshot = this.game.snapshot();
    }
    this.stopTimer();
  }

  close() {
    this.closed = true;
    this.stopTimer();
  }

  private setState(state: ShooterClientState) {
    this.state = state;
    this.onChange();
  }

  private stopTimer() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private tick() {
    const game = this.game;
    if (!game) return;
    game.setInput(0, this.currentInput);
    if (game.phase === "fight") game.setInput(1, shooterPracticeBotInput(game));
    const snapshot = game.tickOnce();
    this.pendingEvents.push(...snapshot.events);
    if (snapshot.tick % 2 === 0 || snapshot.phase === "over") {
      this.snapshot = { ...snapshot, events: this.pendingEvents };
      this.pendingEvents = [];
    } else {
      this.snapshot = snapshot;
    }
    if (this.snapshot.phase === "over" && this.snapshot.result) {
      this.stopTimer();
      this.setState({
        kind: "over",
        winner: this.snapshot.result.winner,
        reason: this.snapshot.result.reason,
        reward: null,
        progressionError: false,
      });
    } else if (this.snapshot.tick % 2 === 0) {
      this.onChange();
    }
  }
}
