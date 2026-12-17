// A practice battle in the browser: you command side 0, the computer commander side 1, on exactly the rules the
// server will run for live matches (war.ts). Your commands and the computer's go through the same War.command.

import { War, WAR_HZ, type WarCommand, type WarEvent } from "./war";
import { WarAI, type WarLevel } from "./warAI";

export class LocalWarSession {
  readonly war: War;
  readonly ai: WarAI;
  private queue: WarCommand[] = [];
  private acc = 0;
  /** positions at the previous tick, for smooth drawing between ticks */
  prevX: number[] = [];
  prevZ: number[] = [];
  /** events since the last frame */
  private pending: WarEvent[] = [];
  paused = false;
  /** last refusal of one of your commands, for the screen */
  lastReject: { why: string; tick: number } | null = null;

  /** a computer commander on your side too (watching the computer play itself), and how fast time runs */
  readonly autopilot: WarAI | null;
  speed = 1;

  constructor(
    readonly level: WarLevel = "medium",
    seed = Date.now() % 100000,
    opts: { autopilot?: WarLevel } = {},
  ) {
    this.war = new War({ seed });
    this.ai = new WarAI(1, level, seed + 17);
    this.autopilot = opts.autopilot ? new WarAI(0, opts.autopilot, seed + 5) : null;
  }

  send(c: WarCommand) {
    this.queue.push(c);
  }

  /** advance by real time; returns how far between the last two ticks we are (0..1) and what happened */
  frame(dtMs: number): { sub: number; events: WarEvent[] } {
    const tickMs = 1000 / WAR_HZ;
    this.acc = this.paused ? 0 : this.acc + Math.min(dtMs, 250) * this.speed;
    while (this.acc >= tickMs && this.war.phase === "fight") {
      this.acc -= tickMs;
      this.prevX = this.war.ents.map((e) => e.x);
      this.prevZ = this.war.ents.map((e) => e.z);
      const mine: WarCommand[] = this.queue.splice(0);
      if (this.autopilot) mine.push(...this.autopilot.think(this.war));
      this.war.step([mine, this.ai.think(this.war)]);
      for (const e of this.war.events) if (e.e === "reject" && e.side === 0) this.lastReject = { why: e.why, tick: this.war.tick };
      this.pending.push(...this.war.events);
    }
    const events = this.pending;
    this.pending = [];
    return { sub: this.acc / tickMs, events };
  }
}
