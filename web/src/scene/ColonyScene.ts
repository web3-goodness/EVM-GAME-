import Phaser from "phaser";
import { lookKey, type Look } from "../game/cosmetics";
import { BUILDING_META } from "../game/meta";
import { BUILDINGS, Building, type LiveColony } from "../game/rules";

export const TW = 96; // tile width
export const TH = 48; // tile height
export const GRID = 12;

/** Top-left cell of each building's 2x2 plot. Roads run along rows/cols 4 and 7. */
export const PLOTS: Record<Building, [number, number]> = {
  [Building.TownHall]: [5, 5],
  [Building.GoldMine]: [2, 2],
  [Building.Barracks]: [5, 2],
  [Building.Farm]: [8, 2],
  [Building.Wall]: [2, 5],
  [Building.Tower]: [8, 5],
  [Building.IronMine]: [2, 8],
  [Building.Storage]: [8, 8],
};

export type P = { x: number; y: number };
export const iso = (gx: number, gy: number): P => ({ x: ((gx - gy) * TW) / 2, y: ((gx + gy) * TH) / 2 });
const up = (p: P, h: number): P => ({ x: p.x, y: p.y - h });

export function shade(color: number, f: number): number {
  const c = Phaser.Display.Color.IntegerToColor(color);
  const k = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return Phaser.Display.Color.GetColor(k(c.red), k(c.green), k(c.blue));
}

function hash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export interface Footprint {
  top: P;
  right: P;
  bottom: P;
  left: P;
  center: P;
}
export function footprint(gx: number, gy: number, w: number, d: number, inset = 0): Footprint {
  const top = iso(gx + inset, gy + inset);
  const right = iso(gx + w - inset, gy + inset);
  const bottom = iso(gx + w - inset, gy + d - inset);
  const left = iso(gx + inset, gy + d - inset);
  return { top, right, bottom, left, center: iso(gx + w / 2, gy + d / 2) };
}

export function poly(g: Phaser.GameObjects.Graphics, pts: P[], color: number, alpha = 1) {
  g.fillStyle(color, alpha);
  g.fillPoints(pts as Phaser.Math.Vector2[], true);
}

export function box(g: Phaser.GameObjects.Graphics, f: Footprint, h: number, color: number, topColor = color) {
  poly(g, [f.left, f.bottom, up(f.bottom, h), up(f.left, h)], shade(color, 0.72));
  poly(g, [f.bottom, f.right, up(f.right, h), up(f.bottom, h)], shade(color, 0.9));
  poly(g, [up(f.top, h), up(f.right, h), up(f.bottom, h), up(f.left, h)], shade(topColor, 1.08));
  g.lineStyle(1, shade(color, 0.45), 0.6);
  g.strokePoints([f.left, f.bottom, f.right, up(f.right, h), up(f.top, h), up(f.left, h)] as Phaser.Math.Vector2[], true);
  g.lineBetween(f.bottom.x, f.bottom.y, f.bottom.x, f.bottom.y - h);
}

function pyramid(g: Phaser.GameObjects.Graphics, f: Footprint, h: number, roofH: number, color: number) {
  const apex = up(f.center, h + roofH);
  poly(g, [up(f.left, h), up(f.bottom, h), apex], shade(color, 0.75));
  poly(g, [up(f.bottom, h), up(f.right, h), apex], shade(color, 1));
  g.lineStyle(1, shade(color, 0.5), 0.7);
  g.strokePoints([up(f.left, h), up(f.bottom, h), up(f.right, h), apex] as Phaser.Math.Vector2[], true);
  return apex;
}

function flag(g: Phaser.GameObjects.Graphics, base: P, color: number) {
  g.lineStyle(2, 0x3b2b1a, 1);
  g.lineBetween(base.x, base.y, base.x, base.y - 22);
  poly(g, [{ x: base.x, y: base.y - 22 }, { x: base.x + 14, y: base.y - 18 }, { x: base.x, y: base.y - 14 }], color);
}

export interface BuildingView {
  g: Phaser.GameObjects.Graphics;
  badge: Phaser.GameObjects.Text;
  label: Phaser.GameObjects.Text;
  topY: number;
  signature: string;
}

export class ColonyScene extends Phaser.Scene {
  protected views = new Map<Building, BuildingView>();
  private fence!: { back: Phaser.GameObjects.Graphics; front: Phaser.GameObjects.Graphics; level: number };
  private overlay!: Phaser.GameObjects.Graphics;
  protected live: LiveColony | null = null;
  protected look: Look = {};
  protected hovered: Building | null = null;
  private selected: Building | null = null;
  private dragging = false;
  private ready = false;

  constructor() {
    super("colony");
  }

  // ------------------------------------------------------------------ API used by React

  setLive(live: LiveColony | null) {
    this.live = live;
    if (this.ready) this.redrawBuildings();
  }

  /** Equipped cosmetics (banner, roofs, walls); redraws only what changed. */
  setLook(look: Look) {
    if (lookKey(look) === lookKey(this.look)) return;
    this.look = look;
    if (!this.ready) return;
    this.fence.level = -1;
    for (const v of this.views.values()) v.signature = "";
    this.redrawBuildings();
  }

  setSelected(b: Building | null) {
    this.selected = b;
  }

  // ------------------------------------------------------------------ Phaser lifecycle

  create() {
    this.drawGround();
    this.fence = { back: this.add.graphics().setDepth(0.5), front: this.add.graphics().setDepth(1000), level: -1 };
    this.overlay = this.add.graphics().setDepth(2000);

    for (const b of BUILDINGS) {
      const [gx, gy] = PLOTS[b];
      const g = this.add.graphics().setDepth(gx + gy + 1);
      const badge = this.add
        .text(0, 0, "", { fontFamily: "system-ui, sans-serif", fontSize: "12px", fontStyle: "bold", color: "#fff", backgroundColor: "#1b2430", padding: { x: 5, y: 2 } })
        .setOrigin(0.5)
        .setDepth(1500);
      const label = this.add
        .text(0, 0, BUILDING_META[b].name, { fontFamily: "system-ui, sans-serif", fontSize: "12px", color: "#fff", stroke: "#000", strokeThickness: 3 })
        .setOrigin(0.5)
        .setDepth(1500)
        .setVisible(false);
      g.on("pointerover", () => (this.hovered = b));
      g.on("pointerout", () => this.hovered === b && (this.hovered = null));
      g.on("pointerup", (p: Phaser.Input.Pointer) => {
        if (p.getDistance() < 6) this.game.events.emit("select", b);
      });
      this.views.set(b, { g, badge, label, topY: 0, signature: "" });
    }
    this.ready = true;
    this.redrawBuildings();
    this.setupCamera();
  }

  update(time: number) {
    const o = this.overlay;
    o.clear();
    const now = Date.now() / 1000;

    for (const [b, v] of this.views) {
      const [gx, gy] = PLOTS[b];
      const f = footprint(gx, gy, 2, 2, 0.1);
      v.label.setVisible(this.hovered === b);
      if (this.selected === b || this.hovered === b) {
        const pulse = this.selected === b ? 0.55 + 0.35 * Math.sin(time / 220) : 0.5;
        o.lineStyle(3, this.selected === b ? 0xffd54a : 0xffffff, pulse);
        o.strokePoints([f.top, f.right, f.bottom, f.left] as Phaser.Math.Vector2[], true);
      }
    }

    // Construction progress bar.
    const L = this.live;
    if (L && L.upgrading) {
      const v = this.views.get(L.upgradeTarget)!;
      const [gx, gy] = PLOTS[L.upgradeTarget];
      const c = iso(gx + 1, gy + 1);
      const frac = Phaser.Math.Clamp(1 - (L.upgradeEndsAt - now) / Math.max(1, L.upgradeTotal), 0, 1);
      const w = 70;
      const y = v.topY - 18;
      o.fillStyle(0x000000, 0.6).fillRoundedRect(c.x - w / 2 - 2, y - 2, w + 4, 10, 4);
      o.fillStyle(0x4caf50, 1).fillRoundedRect(c.x - w / 2, y, Math.max(4, w * frac), 6, 3);
    }
  }

  // ------------------------------------------------------------------ drawing

  private drawGround() {
    const g = this.add.graphics().setDepth(0);
    for (let x = 0; x < GRID; x++) {
      for (let y = 0; y < GRID; y++) {
        const f = footprint(x, y, 1, 1);
        const edge = x === 0 || y === 0 || x === GRID - 1 || y === GRID - 1;
        const road = !edge && (x === 4 || x === 7 || y === 4 || y === 7) && x > 0 && y > 0 && x < GRID - 1 && y < GRID - 1;
        const n = hash(x, y);
        let color = Phaser.Display.Color.GetColor(86 + n * 22, 140 + n * 26, 64 + n * 14);
        if (edge) color = Phaser.Display.Color.GetColor(44 + n * 10, 90 + n * 16, 50 + n * 10);
        if (road) color = Phaser.Display.Color.GetColor(176 + n * 14, 148 + n * 12, 104 + n * 10);
        poly(g, [f.top, f.right, f.bottom, f.left], color);
        g.lineStyle(1, 0x000000, 0.06);
        g.strokePoints([f.top, f.right, f.bottom, f.left] as Phaser.Math.Vector2[], true);
      }
    }
    // Forest border.
    for (let i = 0; i < GRID; i++) {
      for (const [x, y] of [[i, 0], [0, i], [i, GRID - 1], [GRID - 1, i]] as [number, number][]) {
        if (hash(x * 3, y * 7) < 0.35) continue;
        const c = iso(x + 0.5, y + 0.5);
        const t = this.add.graphics().setDepth(x === GRID - 1 || y === GRID - 1 ? 1001 : x + y);
        const h = 26 + hash(x, y * 5) * 18;
        t.fillStyle(0x5a3d22).fillRect(c.x - 2, c.y - 8, 4, 8);
        poly(t, [{ x: c.x - 12, y: c.y - 6 }, { x: c.x, y: c.y - h }, { x: c.x, y: c.y - 4 }], 0x2f6b34);
        poly(t, [{ x: c.x, y: c.y - 4 }, { x: c.x, y: c.y - h }, { x: c.x + 12, y: c.y - 6 }], 0x3d8a43);
      }
    }
    // Campfire in the free plot.
    const fire = iso(6, 9);
    g.fillStyle(0x6b4a2b).fillEllipse(fire.x, fire.y, 26, 12);
    g.fillStyle(0xff9800).fillTriangle(fire.x - 6, fire.y, fire.x + 6, fire.y, fire.x, fire.y - 16);
    g.fillStyle(0xffeb3b).fillTriangle(fire.x - 3, fire.y, fire.x + 3, fire.y, fire.x, fire.y - 9);
  }

  private drawFence(level: number) {
    if (this.fence.level === level) return;
    this.fence.level = level;
    const { back, front } = this.fence;
    back.clear();
    front.clear();
    if (level === 0) return;
    const stone = level >= 4;
    const color = this.look.wall?.color ?? (stone ? 0x8d8f93 : 0x8f6a43);
    const h = 8 + Math.min(level, 10) * 1.6;
    const a = 1;
    const b = GRID - 1;
    const segs: [number, number, number, number, Phaser.GameObjects.Graphics][] = [
      [a, a, b, a, back],
      [a, a, a, b, back],
      [b, a, b, b, front],
      [a, b, b, b, front],
    ];
    for (const [x1, y1, x2, y2, g] of segs) {
      const p1 = iso(x1, y1);
      const p2 = iso(x2, y2);
      poly(g, [p1, p2, up(p2, h), up(p1, h)], shade(color, 0.85));
      g.lineStyle(1, shade(color, 0.5), 0.8);
      g.lineBetween(p1.x, p1.y - h, p2.x, p2.y - h);
      const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) * 2;
      for (let i = 0; i <= steps; i++) {
        const p = { x: p1.x + ((p2.x - p1.x) * i) / steps, y: p1.y + ((p2.y - p1.y) * i) / steps };
        g.fillStyle(shade(color, 0.65)).fillRect(p.x - 2, p.y - h - 4, 4, h + 4);
      }
    }
  }

  private redrawBuildings() {
    const L = this.live;
    if (!L) return;
    this.drawFence(L.levels[Building.Wall]);

    for (const b of BUILDINGS) {
      const v = this.views.get(b)!;
      const level = L.levels[b];
      const building = L.upgrading && L.upgradeTarget === b;
      const sig = `${level}:${building}`;
      if (sig === v.signature) continue;
      v.signature = sig;
      this.drawBuilding(b, v, level, building);
    }
  }

  private drawBuilding(b: Building, v: BuildingView, level: number, underConstruction: boolean) {
    const g = v.g;
    g.clear();
    const [gx, gy] = PLOTS[b];
    const meta = BUILDING_META[b];
    const plot = footprint(gx, gy, 2, 2, 0.1);
    let topY = plot.center.y;

    // Plot base.
    poly(g, [plot.top, plot.right, plot.bottom, plot.left], 0x000000, 0.12);

    if (level === 0) {
      g.lineStyle(2, 0xffffff, 0.55);
      const pts = [plot.top, plot.right, plot.bottom, plot.left, plot.top];
      for (let i = 0; i < 4; i++) {
        const p1 = pts[i];
        const p2 = pts[i + 1];
        for (let s = 0; s < 6; s += 2) {
          g.lineBetween(p1.x + ((p2.x - p1.x) * s) / 6, p1.y + ((p2.y - p1.y) * s) / 6, p1.x + ((p2.x - p1.x) * (s + 1)) / 6, p1.y + ((p2.y - p1.y) * (s + 1)) / 6);
        }
      }
      const c = plot.center;
      g.fillStyle(0xffffff, 0.8).fillRect(c.x - 9, c.y - 2, 18, 4).fillRect(c.x - 2, c.y - 9, 4, 18);
      topY = c.y - 12;
    } else {
      const roof = this.look.roof && (b === Building.TownHall || b === Building.Barracks || b === Building.Tower) ? this.look.roof.color : meta.roof;
      topY = this.drawStructure(g, b, gx, gy, level, meta.color, roof);
    }

    if (underConstruction) {
      const f = footprint(gx, gy, 2, 2, 0.25);
      const h = Math.max(30, plot.center.y - topY);
      g.lineStyle(2, 0x8b5a2b, 0.95);
      for (const p of [f.left, f.bottom, f.right]) g.lineBetween(p.x, p.y, p.x, p.y - h);
      for (let y = 10; y < h; y += 12) {
        g.lineBetween(f.left.x, f.left.y - y, f.bottom.x, f.bottom.y - y);
        g.lineBetween(f.bottom.x, f.bottom.y - y, f.right.x, f.right.y - y);
      }
    }

    // Hit area: the plot plus everything above it.
    const top = Math.min(topY, plot.center.y - 20);
    const hit = new Phaser.Geom.Polygon([
      plot.left.x, plot.left.y,
      plot.left.x, top,
      plot.right.x, top,
      plot.right.x, plot.right.y,
      plot.bottom.x, plot.bottom.y,
    ]);
    if (g.input) g.input.hitArea = hit;
    else g.setInteractive({ hitArea: hit, hitAreaCallback: Phaser.Geom.Polygon.Contains, useHandCursor: true });

    v.topY = top;
    v.badge.setText(level === 0 ? "Build" : `Lv ${level}`).setPosition(plot.bottom.x, plot.bottom.y - 2);
    v.label.setPosition(plot.center.x, top - 30);
  }

  /** Draws a building and returns the y of its highest point. */
  private drawStructure(g: Phaser.GameObjects.Graphics, b: Building, gx: number, gy: number, level: number, color: number, roof: number): number {
    switch (b) {
      case Building.TownHall: {
        const f = footprint(gx, gy, 2, 2, 0.25);
        const h = 30 + level * 4;
        box(g, f, h, color);
        const apex = pyramid(g, f, h, 26 + level, roof);
        flag(g, apex, this.look.banner?.color ?? 0xffd54a);
        return apex.y - 22;
      }
      case Building.Barracks: {
        const f = footprint(gx, gy, 2, 2, 0.3);
        const h = 20 + level * 3;
        box(g, f, h, color);
        const apex = pyramid(g, f, h, 18, roof);
        flag(g, apex, this.look.banner?.color ?? 0xb23a3a);
        // Weapon rack.
        const r = iso(gx + 1.85, gy + 0.6);
        g.lineStyle(2, 0x5a4632).lineBetween(r.x - 8, r.y, r.x - 8, r.y - 14).lineBetween(r.x + 8, r.y, r.x + 8, r.y - 14);
        return apex.y - 22;
      }
      case Building.GoldMine:
      case Building.IronMine: {
        const f = footprint(gx, gy, 2, 2, 0.3);
        const h = 12 + level * 2.5;
        box(g, f, h, color, shade(color, 0.95));
        // Mine entrance on the right face.
        const m1 = iso(gx + 1.7, gy + 0.85);
        const m2 = iso(gx + 1.7, gy + 1.35);
        poly(g, [{ x: m1.x, y: m1.y - 2 }, { x: m2.x, y: m2.y - 2 }, { x: m2.x, y: m2.y - Math.min(h, 16) }, { x: m1.x, y: m1.y - Math.min(h, 16) }], 0x1b140d);
        for (let i = 0; i < 3 + level; i++) {
          const p = up(iso(gx + 0.6 + hash(i, b) * 0.8, gy + 0.6 + hash(b, i) * 0.8), h);
          g.fillStyle(roof).fillCircle(p.x, p.y, 3 + hash(i, i) * 2);
          g.fillStyle(0xffffff, 0.5).fillCircle(p.x - 1, p.y - 1, 1);
        }
        return plotOf(gx, gy).center.y - h - 8;
      }
      case Building.Farm: {
        const field = footprint(gx, gy, 2, 2, 0.15);
        poly(g, [field.top, field.right, field.bottom, field.left], 0x7a5a33);
        const rows = 4 + Math.min(level, 6);
        g.lineStyle(3, roof, 1);
        for (let i = 1; i < rows; i++) {
          const t = 0.15 + (1.7 * i) / rows;
          const a = iso(gx + t, gy + 0.2);
          const c = iso(gx + t, gy + 1.8);
          g.lineBetween(a.x, a.y, c.x, c.y);
        }
        const barn = footprint(gx, gy, 0.8, 0.8, 0.05);
        const h = 14 + level * 1.5;
        box(g, barn, h, 0xa34a2c);
        const apex = pyramid(g, barn, h, 10, 0x6b2f1c);
        return apex.y;
      }
      case Building.Storage: {
        const f = footprint(gx, gy, 2, 2, 0.3);
        const h = 18 + level * 3;
        box(g, f, h, color, roof);
        g.lineStyle(2, shade(color, 0.55), 0.8);
        for (let y = 8; y < h; y += 9) {
          g.lineBetween(f.left.x, f.left.y - y, f.bottom.x, f.bottom.y - y);
          g.lineBetween(f.bottom.x, f.bottom.y - y, f.right.x, f.right.y - y);
        }
        // Crates.
        for (const [dx, dy] of [[1.75, 0.2], [1.75, 0.45]]) {
          const cf = footprint(gx + dx, gy + dy, 0.22, 0.22);
          box(g, cf, 9, 0xc58b4a);
        }
        return up(f.center, h).y - 6;
      }
      case Building.Tower: {
        const f = footprint(gx, gy, 2, 2, 0.62);
        const h = 40 + level * 5;
        box(g, f, h, color);
        for (const p of [f.top, f.right, f.bottom, f.left]) {
          const c = { x: (p.x * 3 + f.center.x) / 4, y: (p.y * 3 + f.center.y) / 4 };
          g.fillStyle(shade(color, 0.8)).fillRect(c.x - 4, c.y - h - 8, 8, 8);
        }
        const tip = up(f.center, h);
        g.fillStyle(roof).fillTriangle(tip.x - 6, tip.y - 6, tip.x + 6, tip.y - 6, tip.x, tip.y - 22);
        return tip.y - 22;
      }
      case Building.Wall: {
        // Gatehouse; the palisade around the colony is drawn by drawFence().
        const stone = level >= 4;
        const c = this.look.wall?.color ?? (stone ? 0x8d8f93 : color);
        const h = 18 + level * 2;
        box(g, footprint(gx + 0.6, gy + 0.15, 0.8, 0.55), h + 8, c);
        box(g, footprint(gx + 0.6, gy + 1.3, 0.8, 0.55), h + 8, c);
        box(g, footprint(gx + 0.75, gy + 0.7, 0.5, 0.6), h, shade(c, 0.95));
        const door = iso(gx + 1.25, gy + 1);
        g.fillStyle(0x2a1d12).fillRect(door.x - 5, door.y - 14, 10, 14);
        return iso(gx + 1, gy + 1).y - h - 18;
      }
    }
  }

  // ------------------------------------------------------------------ camera

  private setupCamera() {
    const cam = this.cameras.main;
    const center = iso(GRID / 2, GRID / 2);
    cam.centerOn(center.x, center.y - 20);
    cam.setZoom(this.scale.width < 700 ? 0.6 : 0.85);

    this.input.on("pointerdown", () => (this.dragging = false));
    this.input.on("pointermove", (p: Phaser.Input.Pointer) => {
      if (!p.isDown) return;
      if (p.getDistance() > 6) this.dragging = true;
      if (!this.dragging) return;
      cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom;
      cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom;
    });
    this.input.on("wheel", (_p: unknown, _o: unknown, _dx: number, dy: number) => {
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 0.45, 1.8));
    });
    this.input.on("pointerup", (_p: Phaser.Input.Pointer, over: unknown[]) => {
      if (!this.dragging && over.length === 0) this.game.events.emit("select", null);
    });
    this.scale.on("resize", () => cam.centerOn(center.x, center.y - 20));
  }
}

function plotOf(gx: number, gy: number) {
  return footprint(gx, gy, 2, 2, 0.1);
}
