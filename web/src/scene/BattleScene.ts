import Phaser from "phaser";
import type { BattleResult, RoundFrame } from "../game/battle";
import { BUILDINGS, Building, type LiveColony } from "../game/rules";
import type { Look } from "../game/cosmetics";
import { ColonyScene, PLOTS, footprint, iso, poly, type P } from "./ColonyScene";

const UNIT_COLORS = [0xeceff1, 0x9ccc65, 0xffa726, 0x8d6e63];
const MAX_DOTS = 10;
const ROUND_MS = 1500;

interface Dot {
  obj: Phaser.GameObjects.Arc;
  unit: number;
}

/** Replays a resolved battle on the defender's base, round by round. */
export class BattleScene extends ColonyScene {
  private attackers: Dot[] = [];
  private defenders: Dot[] = [];
  private hpG!: Phaser.GameObjects.Graphics;
  private hp: number[] = [];
  private roundText!: Phaser.GameObjects.Text;
  private finished = false;

  constructor(
    private readonly levels: number[],
    private readonly sent: number[],
    private readonly garrison: number[],
    private readonly result: BattleResult,
    private readonly attackerLook: Look = {},
    private readonly defenderLook: Look = {},
  ) {
    super();
  }

  create() {
    super.create();
    this.setLook(this.defenderLook);
    this.setLive(fakeLive(this.levels));
    this.hp = [...this.result.maxHp];
    this.hpG = this.add.graphics().setDepth(1400);
    this.drawHpBars();

    this.roundText = this.add
      .text(16, 14, "Troops deploying…", { fontFamily: "system-ui, sans-serif", fontSize: "16px", fontStyle: "bold", color: "#fff", stroke: "#000", strokeThickness: 4 })
      .setScrollFactor(0)
      .setDepth(3000);

    // Attackers gather at the front edge, defenders in front of the Town Hall.
    this.sent.forEach((n, unit) => {
      for (let k = 0; k < Math.min(n, MAX_DOTS); k++) {
        const p = iso(2 + Math.random() * 8, 11.4 + Math.random() * 0.5);
        this.attackers.push({ obj: this.dot(p, unit, this.attackerLook.troops?.color ?? 0x1e88e5), unit });
      }
    });
    this.garrison.forEach((n, unit) => {
      for (let k = 0; k < Math.min(n, MAX_DOTS); k++) {
        const p = iso(4.8 + Math.random() * 2.6, 7.3 + Math.random() * 0.6);
        this.defenders.push({ obj: this.dot(p, unit, this.defenderLook.troops?.color ?? 0xe53935), unit });
      }
    });

    this.time.delayedCall(700, () => this.playRound(0));
  }

  /** Jump to the final state. */
  skip() {
    if (this.finished) return;
    this.tweens.killAll();
    this.time.removeAllEvents();
    const last = this.result.frames.at(-1);
    if (last) this.applyFrame(last, true);
    this.finish();
  }

  // ------------------------------------------------------------------ timeline

  private playRound(i: number) {
    const frame = this.result.frames[i];
    if (!frame) {
      this.time.delayedCall(500, () => this.finish());
      return;
    }
    this.roundText.setText(`Round ${i + 1} / ${this.result.frames.length}`);

    const target = this.targetOf(frame);
    for (const d of this.attackers) {
      if (!d.obj.visible) continue;
      this.tweens.add({
        targets: d.obj,
        x: target.x + (Math.random() - 0.5) * 70,
        y: target.y + (Math.random() - 0.5) * 34,
        duration: 650 + Math.random() * 200,
        ease: "Sine.easeInOut",
      });
    }
    // Garrison charges out to meet them.
    if (frame.defAliveStart.some((n) => n > 0)) {
      for (const d of this.defenders) {
        if (!d.obj.visible) continue;
        this.tweens.add({ targets: d.obj, x: target.x + (Math.random() - 0.5) * 60, y: target.y + (Math.random() - 0.5) * 30, duration: 600 });
      }
    }
    if (frame.towerFired) this.towerVolley();

    this.time.delayedCall(800, () => this.applyFrame(frame, false));
    this.time.delayedCall(ROUND_MS, () => this.playRound(i + 1));
  }

  private applyFrame(frame: RoundFrame, instant: boolean) {
    // Units
    this.thin(this.attackers, frame.attAliveEnd, this.sent);
    this.thin(this.defenders, frame.defAliveEnd, this.garrison);

    // Buildings
    for (const b of BUILDINGS) {
      const before = this.hp[b];
      this.hp[b] = frame.hpEnd[b];
      if (before > 0 && this.hp[b] === 0) this.destroy(b, instant);
      else if (!instant && before > this.hp[b]) this.flash(b);
    }
    this.drawHpBars();
  }

  private finish() {
    if (this.finished) return;
    this.finished = true;
    const r = this.result;
    this.roundText.setText(r.stars > 0 ? `Victory · ${"★".repeat(r.stars)}` : "Defeat");
    this.game.events.emit("battle-done");
  }

  // ------------------------------------------------------------------ effects

  private targetOf(frame: RoundFrame): P {
    if (frame.defAliveStart.some((n) => n > 0)) return iso(6, 7.9);
    const b = frame.buildingsHit[0] ?? Building.TownHall;
    const [gx, gy] = PLOTS[b as Building];
    return iso(gx + 1, gy + 2.1);
  }

  private dot(p: P, unit: number, ring: number) {
    return this.add
      .circle(p.x, p.y, unit === 3 ? 7 : 5, UNIT_COLORS[unit])
      .setStrokeStyle(2, ring)
      .setDepth(1200);
  }

  /** Hide dots so each unit type shows its surviving share. */
  private thin(dots: Dot[], aliveNow: number[], start: number[]) {
    for (let unit = 0; unit < 4; unit++) {
      const mine = dots.filter((d) => d.unit === unit);
      if (mine.length === 0) continue;
      const keep = start[unit] === 0 ? 0 : Math.ceil((aliveNow[unit] / start[unit]) * mine.length);
      mine.forEach((d, k) => {
        if (k >= keep && d.obj.visible) {
          this.tweens.add({ targets: d.obj, alpha: 0, scale: 0.3, duration: 300, onComplete: () => d.obj.setVisible(false) });
        }
      });
    }
  }

  private towerVolley() {
    const [gx, gy] = PLOTS[Building.Tower];
    const top = iso(gx + 1, gy + 1);
    const from = { x: top.x, y: top.y - 70 };
    const living = this.attackers.filter((d) => d.obj.visible);
    for (let k = 0; k < 4 && living.length; k++) {
      const t = living[Math.floor(Math.random() * living.length)].obj;
      const arrow = this.add.circle(from.x, from.y, 3, 0xffeb3b).setDepth(1300);
      this.tweens.add({
        targets: arrow,
        x: t.x,
        y: t.y,
        delay: 150 + k * 120,
        duration: 350,
        onComplete: () => arrow.destroy(),
      });
    }
  }

  private flash(b: Building) {
    const v = this.views.get(b);
    if (!v) return;
    this.tweens.add({ targets: v.g, alpha: 0.4, yoyo: true, duration: 90, repeat: 1 });
  }

  private destroy(b: Building, instant: boolean) {
    const v = this.views.get(b);
    if (!v) return;
    v.g.setVisible(false);
    v.badge.setVisible(false);
    const [gx, gy] = PLOTS[b];
    const f = footprint(gx, gy, 2, 2, 0.25);
    const g = this.add.graphics().setDepth(gx + gy + 1);
    poly(g, [f.top, f.right, f.bottom, f.left], 0x3e3a36);
    for (let k = 0; k < 9; k++) {
      const p = iso(gx + 0.4 + Math.random() * 1.2, gy + 0.4 + Math.random() * 1.2);
      g.fillStyle(k % 2 ? 0x6d6760 : 0x8a8178).fillRect(p.x - 5, p.y - 6, 9 + Math.random() * 5, 6);
    }
    if (instant) return;
    const c = iso(gx + 1, gy + 1);
    const boom = this.add.circle(c.x, c.y - 20, 12, 0xffb300, 0.9).setDepth(1350);
    this.tweens.add({ targets: boom, scale: 4, alpha: 0, duration: 450, onComplete: () => boom.destroy() });
    for (let k = 0; k < 3; k++) {
      const smoke = this.add.circle(c.x + (Math.random() - 0.5) * 30, c.y - 10, 10, 0x9e9e9e, 0.6).setDepth(1350);
      this.tweens.add({ targets: smoke, y: smoke.y - 50, scale: 2.2, alpha: 0, duration: 1200, delay: k * 120, onComplete: () => smoke.destroy() });
    }
    this.cameras.main.shake(140, 0.004);
  }

  private drawHpBars() {
    const g = this.hpG;
    g.clear();
    for (const b of BUILDINGS) {
      const max = this.result.maxHp[b];
      if (max === 0 || this.hp[b] === 0) continue;
      const [gx, gy] = PLOTS[b];
      const c = iso(gx + 1, gy + 1);
      const y = (this.views.get(b)?.topY ?? c.y - 40) - 10;
      const w = 54;
      const frac = this.hp[b] / max;
      g.fillStyle(0x000000, 0.6).fillRect(c.x - w / 2 - 1, y - 1, w + 2, 7);
      g.fillStyle(frac > 0.5 ? 0x66bb6a : frac > 0.25 ? 0xffca28 : 0xef5350, 1).fillRect(c.x - w / 2, y, w * frac, 5);
    }
  }
}

function fakeLive(levels: number[]): LiveColony {
  return {
    levels,
    upgrading: false,
    upgradeTarget: Building.TownHall,
    upgradeEndsAt: 0,
    upgradeTotal: 0,
    resources: [0, 0, 0],
    rate: [0, 0, 0],
    cap: [0, 0, 0],
    army: [0, 0, 0, 0],
    queue: null,
    housingUsed: 0,
    armyCapacity: 0,
  };
}
