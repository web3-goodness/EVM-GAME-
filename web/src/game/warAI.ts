// The computer commander for Modern Warfare practice.
//
// It commands a whole army through exactly the commands a person sends (War.command validates them the same way):
// the same funds, supply, unit limits, build times, speeds, ranges, ammunition and dice. It sees what a person sees
// (in this stage the whole field is visible to both sides). Difficulty changes only how often and how well it decides.
//
// What it does: keeps both factories working on a mix that answers your army, takes and holds capture points,
// defends its base, gathers an army at a forward position and attacks when it is strong enough (with a flanking
// group), focuses anti-armour on your tanks, sends damaged vehicles and broken squads home for repair and
// reinforcement, keeps its artillery behind the army and shells what it can see, patrols what it holds, and pulls
// back to regroup when an attack is going badly.

import {
  BASE_R, KINDS, LIMITS, STRUCTS, War, WAR_HZ, sideX, type Ent, type Factory, type OrderSpec, type Side, type Squad, type UnitKind, type WarCommand,
} from "./war.ts";

export type WarLevel = "easy" | "medium" | "hard" | "perfect";
export const WAR_LEVELS: WarLevel[] = ["easy", "medium", "hard", "perfect"];

interface Skill {
  /** ticks between decisions */
  every: number;
  /** changes its mix to answer yours */
  adapt: boolean;
  /** anti-armour and tanks pick off your vehicles */
  focus: boolean;
  /** sends vehicles home below this share of health (0: never) */
  repairAt: number;
  /** attacks when its army is this much stronger than yours in the field */
  attackAt: number;
  /** jobs kept waiting at each factory */
  queue: number;
  flank: boolean;
  maxArty: number;
}
const SKILL: Record<WarLevel, Skill> = {
  easy: { every: 40, adapt: false, focus: false, repairAt: 0, attackAt: 1.5, queue: 1, flank: false, maxArty: 1 },
  medium: { every: 20, adapt: true, focus: false, repairAt: 0.3, attackAt: 1.25, queue: 1, flank: true, maxArty: 2 },
  hard: { every: 10, adapt: true, focus: true, repairAt: 0.35, attackAt: 1.1, queue: 2, flank: true, maxArty: 3 },
  perfect: { every: 6, adapt: true, focus: true, repairAt: 0.4, attackAt: 1.05, queue: 2, flank: true, maxArty: 3 },
};

type Role = "capture" | "army" | "flank" | "defend" | "repair" | "arty" | "patrol";

export class WarAI {
  readonly skill: Skill;
  phase: "gather" | "attack" = "gather";
  /** what it is doing right now, for the practice screen */
  intent = "Building up";
  private roles = new Map<number, Role>();
  private sent = new Map<number, string>();
  private flankLeg = new Map<number, 0 | 1>();
  /** its own running count of squads (not the shared squad ids, which alternate between the sides) */
  private nth = new Map<number, number>();
  private count = 0;
  private ord(id: number): number {
    let n = this.nth.get(id);
    if (n === undefined) this.nth.set(id, (n = this.count++));
    return n;
  }
  private rnd: () => number;

  constructor(
    readonly side: Side,
    readonly level: WarLevel = "medium",
    seed = 1,
  ) {
    this.skill = SKILL[level];
    let s = seed >>> 0 || 1;
    this.rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  }

  /** this tick's commands (most ticks: none) */
  think(w: War): WarCommand[] {
    if (w.phase !== "fight" || w.tick % this.skill.every !== 0) return []; // both sides decide on the same ticks: no head start
    const out: WarCommand[] = [];
    this.produce(w, out);
    const mine = w.squadsOf(this.side);
    for (const id of [...this.roles.keys()]) if (!w.squads.has(id)) this.roles.delete(id);
    for (const s of mine) if (!this.roles.has(s.id)) this.roles.set(s.id, this.firstRole(w, s));
    this.repairs(w, mine, out);
    const threat = this.defend(w, mine, out);
    this.capture(w, mine, out);
    this.army(w, mine, out, threat);
    this.artillery(w, mine, out);
    return out.slice(0, 14);
  }

  // ------------------------------------------------------------------ production

  private produce(w: War, out: WarCommand[]) {
    const me = this.side;
    const foe: Side = me === 0 ? 1 : 0;
    const value = (side: Side, pred: (k: UnitKind) => boolean, queued = false) => {
      let v = 0;
      for (const s of w.squadsOf(side)) if (pred(s.kind)) v += KINDS[s.kind].cost * (this.strength(w, s));
      if (queued) for (const f of ["barracks", "depot"] as Factory[]) for (const j of w.cmd[side].queue[f]) if (pred(j.kind)) v += KINDS[j.kind].cost;
      return v;
    };
    const foeTotal = value(foe, () => true) || 1;
    const foeArmour = value(foe, (k) => KINDS[k].cls === "veh") / foeTotal;
    const foeInf = value(foe, (k) => KINDS[k].cls === "inf") / foeTotal;
    const seconds = w.tick / WAR_HZ;
    // the mix it wants, by value
    const want: Record<UnitKind, number> = { rifle: 0.34, at: 0.14, light: 0.14, mbt: 0.28, arty: 0.1 };
    if (this.skill.adapt && seconds > 30) {
      want.at = 0.1 + 0.4 * foeArmour;
      want.mbt = 0.22 + 0.15 * foeInf;
      want.rifle = Math.max(0.15, 0.4 - 0.25 * foeArmour);
    }
    if (seconds < 40) want.arty = 0;
    const total = Math.max(300, value(me, () => true, true));
    // the factory furthest behind its share goes first, and the other waits if that one is saving up
    const gapOf = (f: Factory) =>
      Math.max(...(Object.keys(KINDS) as UnitKind[]).filter((k) => KINDS[k].from === f).map((k) => want[k] - value(me, (x) => x === k, true) / total));
    const order = (["barracks", "depot"] as Factory[]).sort((a, b) => gapOf(b) - gapOf(a));
    let saving = false;
    // what it has left to spend this decision (the commands are only applied on the next tick)
    let purse = w.cmd[me].funds;
    const can = (k: UnitKind) => {
      const no = w.canBuild(me, k);
      if (no !== null) return no;
      return purse < KINDS[k].cost ? "not enough funds" : null;
    };
    for (const f of order) {
      if (saving) break;
      if (w.cmd[me].queue[f].length >= this.skill.queue) continue;
      const kinds = (Object.keys(KINDS) as UnitKind[]).filter((k) => KINDS[k].from === f);
      // first things first: a rifle squad and a light tank go for the capture points
      let pick: UnitKind | null = null;
      if (w.tick < 15 * WAR_HZ) pick = f === "barracks" ? "rifle" : "light";
      else {
        let best = -Infinity;
        for (const k of kinds) {
          if (k === "arty" && w.usage(me).artillery >= Math.min(LIMITS.artillery, this.skill.maxArty)) continue;
          const have = value(me, (x) => x === k, true) / total;
          const gap = want[k] - have;
          if (gap > best) {
            best = gap;
            pick = k;
          }
        }
      }
      if (!pick) continue;
      const no = can(pick);
      if (no === null) {
        out.push({ c: "build", kind: pick });
        purse -= KINDS[pick].cost;
      } else if (no === "not enough funds" && w.tick >= 15 * WAR_HZ) saving = true;
      else if (no !== "not enough funds") {
        // capped on that one: build the next best that fits
        const alt = kinds.find((k) => k !== pick && can(k) === null && (k !== "arty" || w.usage(me).artillery < this.skill.maxArty));
        if (alt) {
          out.push({ c: "build", kind: alt });
          purse -= KINDS[alt].cost;
        }
      }
    }
  }

  private strength(w: War, s: Squad): number {
    let hp = 0;
    let max = 0;
    for (const id of s.members) {
      const e = w.ents[id - 1];
      max += e.maxHp;
      if (e.alive) hp += e.hp;
    }
    return max ? hp / max : 0;
  }

  private firstRole(w: War, s: Squad): Role {
    if (s.kind === "arty") return "arty";
    const capturing = [...this.roles.values()].filter((r) => r === "capture").length;
    const open = w.points.filter((p) => p.owner !== this.side).length;
    if ((s.kind === "light" || s.kind === "rifle") && capturing < Math.min(2, open)) return "capture";
    return "army";
  }

  // ------------------------------------------------------------------ orders

  /** send an order unless that squad already has it */
  private order(out: WarCommand[], squads: Squad[], o: OrderSpec, key: string) {
    const list = squads.filter((s) => this.sent.get(s.id) !== key);
    if (!list.length) return;
    for (const s of list) this.sent.set(s.id, key);
    out.push({ c: "order", squads: list.map((s) => s.id), o });
  }

  private repairs(w: War, mine: Squad[], out: WarCommand[]) {
    const hq = w.structure(this.side, "hq");
    if (!hq) return;
    for (const s of mine) {
      const role = this.roles.get(s.id);
      const cls = KINDS[s.kind].cls;
      const st = this.strength(w, s);
      const alive = s.members.filter((id) => w.ents[id - 1].alive).length;
      const [cx, cz] = w.centroid(s);
      const home = (cx - hq.x) ** 2 + (cz - hq.z) ** 2 < BASE_R * BASE_R;
      if (role === "repair") {
        const healed = cls === "inf" ? alive >= s.size && st > 0.9 : st > 0.9;
        if (healed && home) this.roles.set(s.id, "army");
        else this.order(out, [s], { t: "retreat" }, "retreat");
        continue;
      }
      if (role === "defend" || role === "arty") continue;
      const hurt = cls === "inf" ? this.skill.repairAt > 0 && alive / s.size < 0.4 : this.skill.repairAt > 0 && st < this.skill.repairAt;
      if (hurt && !home) {
        this.roles.set(s.id, "repair");
        this.order(out, [s], { t: "retreat" }, "retreat");
      }
    }
  }

  /** enemies at the gates: send enough of the army to see them off */
  private defend(w: War, mine: Squad[], out: WarCommand[]): number {
    const me = this.side;
    const mineB = w.ents.filter((e) => e.alive && e.side === me && e.cls === "struct");
    const hq = w.structure(me, "hq");
    if (!hq) return 0;
    const raiders: Ent[] = w.ents.filter(
      // near the HQ, or close enough to a building to be shooting at it (artillery is dealt with by the army, not here)
      (e) =>
        e.alive && e.side !== me && e.cls !== "struct" && e.cls !== "arty" &&
        mineB.some((b) => {
          const r = b.kind === "hq" ? BASE_R + 1500 : Math.max(3500, KINDS[e.kind as UnitKind].weapon.range + b.radius + 500);
          return (b.x - e.x) ** 2 + (b.z - e.z) ** 2 < r * r;
        }),
    );
    const threat = raiders.reduce((v, e) => v + KINDS[e.kind as UnitKind].cost / KINDS[e.kind as UnitKind].size, 0);
    const defenders = mine.filter((s) => this.roles.get(s.id) === "defend");
    if (threat === 0) {
      for (const s of defenders) this.roles.set(s.id, "army");
      return 0;
    }
    const tx = raiders.reduce((v, e) => v + e.x, 0) / raiders.length;
    const tz = raiders.reduce((v, e) => v + e.z, 0) / raiders.length;
    let have = defenders.reduce((v, s) => v + KINDS[s.kind].cost * this.strength(w, s), 0);
    const spare = mine
      .filter((s) => ["army", "patrol", "capture", "flank"].includes(this.roles.get(s.id)!) && KINDS[s.kind].cls !== "arty")
      .sort((a, b) => dist2(w.centroid(a), [tx, tz]) - dist2(w.centroid(b), [tx, tz]));
    for (const s of spare) {
      if (have >= threat * 1.3) break;
      this.roles.set(s.id, "defend");
      defenders.push(s);
      have += KINDS[s.kind].cost * this.strength(w, s);
    }
    this.order(out, defenders, { t: "attackMove", x: tx, z: tz }, `def:${Math.round(tx / 800)}:${Math.round(tz / 800)}`);
    this.intent = "Defending its base";
    return threat;
  }

  private capture(w: War, mine: Squad[], out: WarCommand[]) {
    const hq = w.structure(this.side, "hq");
    if (!hq) return;
    const open = w.points
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => p.owner !== this.side)
      .sort((a, b) => dist2([a.p.x, a.p.z], [hq.x, hq.z]) - dist2([b.p.x, b.p.z], [hq.x, hq.z]));
    const capturers = mine.filter((s) => this.roles.get(s.id) === "capture");
    if (!open.length) {
      for (const s of capturers) this.roles.set(s.id, "army");
      // hold what you have: one squad patrols between the points
      const patrol = mine.find((s) => this.roles.get(s.id) === "patrol");
      if (!patrol) {
        const s = mine.find((q) => this.roles.get(q.id) === "army" && q.kind === "rifle");
        if (s) {
          this.roles.set(s.id, "patrol");
          const a = w.points[1];
          this.order(out, [s], { t: "patrol", x: a.x, z: a.z }, "patrol");
        }
      }
      return;
    }
    capturers.forEach((s, k) => {
      const { p, i } = open[k % open.length];
      this.order(out, [s], { t: "attackMove", x: p.x, z: p.z }, `cap:${i}`);
    });
  }

  private army(w: War, mine: Squad[], out: WarCommand[], threat: number) {
    const me = this.side;
    const foe: Side = me === 0 ? 1 : 0;
    const centreOurs = w.points[0].owner === me;
    const stage: [number, number] = [sideX(me, centreOurs ? -1800 : -4200), 0];
    const army = mine.filter((s) => this.roles.get(s.id) === "army" || this.roles.get(s.id) === "flank");
    const armyValue = army.reduce((v, s) => v + KINDS[s.kind].cost * this.strength(w, s), 0);
    // the enemy's field army: everything not sitting at home
    const foeHq = w.structure(foe, "hq");
    const foeField = w.squadsOf(foe).filter((s) => {
      if (!foeHq) return true;
      const [x, z] = w.centroid(s);
      return (x - foeHq.x) ** 2 + (z - foeHq.z) ** 2 > (BASE_R + 1000) ** 2;
    });
    const foeValue = foeField.reduce((v, s) => v + KINDS[s.kind].cost * this.strength(w, s), 0);
    const late = w.tick > w.ticks * 0.6;
    if (this.phase === "gather" && threat === 0 && army.length >= 3 && (armyValue >= Math.max(420, foeValue * this.skill.attackAt) || (late && armyValue > 250))) {
      this.phase = "attack";
      for (const s of army) if (s.kind === "light" && this.skill.flank) this.roles.set(s.id, "flank");
    } else if (this.phase === "attack" && (armyValue < foeValue * 0.55 || armyValue < 150)) {
      this.phase = "gather";
      for (const s of army) if (this.roles.get(s.id) === "flank") this.roles.set(s.id, "army");
    }
    const main = army.filter((s) => this.roles.get(s.id) === "army");
    if (this.phase === "gather") {
      this.intent = threat ? "Defending its base" : "Gathering its army";
      this.order(out, main, { t: "attackMove", x: stage[0], z: stage[1] }, `stage:${stage[0]}`);
      if (sideX(me, w.cmd[me].rally[0]) !== sideX(me, stage[0])) out.push({ c: "rally", x: stage[0], z: stage[1] });
      return;
    }
    // attack: their army if it stands in the way, else their buildings, bunkers first, the HQ last
    const target = this.attackTarget(w, stage, foeField);
    this.intent = threat ? `${target.what}, and defending its base` : target.what;
    this.order(out, main, { t: "attackMove", x: target.x, z: target.z }, `atk:${Math.round(target.x / 1000)}:${Math.round(target.z / 1000)}`);
    // focus fire: anti-armour onto the nearest tank, tanks onto tanks
    if (this.skill.focus) {
      for (const s of main) {
        if (s.kind !== "at" && s.kind !== "mbt") continue;
        const [cx, cz] = w.centroid(s);
        const veh = w.ents
          .filter((e) => e.alive && e.side === foe && e.cls === "veh" && dist2([e.x, e.z], [cx, cz]) < 5200 ** 2)
          .sort((a, b) => a.hp - b.hp)[0];
        if (veh) this.order(out, [s], { t: "attack", target: veh.id }, `focus:${veh.id}`);
      }
    }
    // the flanking group swings round the side, then joins in
    for (const s of army.filter((q) => this.roles.get(q.id) === "flank")) {
      const leg = this.flankLeg.get(s.id) ?? 0;
      const fz = (this.ord(s.id) % 2 ? 1 : -1) * 6000;
      const way: [number, number] = [sideX(me, 3500), fz];
      if (leg === 0) {
        this.order(out, [s], { t: "attackMove", x: way[0], z: way[1] }, `flank0`);
        if (dist2(w.centroid(s), way) < 1500 ** 2) this.flankLeg.set(s.id, 1);
      } else this.order(out, [s], { t: "attackMove", x: target.x, z: target.z }, `flank1:${Math.round(target.x / 1000)}`);
    }
  }

  private attackTarget(w: War, stage: [number, number], foeField: Squad[]): { x: number; z: number; what: string } {
    const foe: Side = this.side === 0 ? 1 : 0;
    // their army between us and their base?
    const near = foeField.filter((s) => dist2(w.centroid(s), stage) < 9000 ** 2);
    if (near.length) {
      let x = 0;
      let z = 0;
      for (const s of near) {
        const c = w.centroid(s);
        x += c[0] / near.length;
        z += c[1] / near.length;
      }
      return { x, z, what: "Attacking your army" };
    }
    const order: StructKindOrder[] = ["bunker", w.usage(foe).vehicles > w.usage(this.side).vehicles && this.skill.focus ? "depot" : "barracks", "hq", "depot", "barracks"];
    for (const k of order) {
      const list = w.ents.filter((e) => e.alive && e.side === foe && e.kind === k).sort((a, b) => dist2([a.x, a.z], stage) - dist2([b.x, b.z], stage));
      if (list.length) return { x: list[0].x, z: list[0].z, what: `Attacking your ${STRUCTS[k].title.toLowerCase()}` };
    }
    return { x: sideX(this.side, 11500), z: 0, what: "Attacking your base" };
  }

  /** guns stay behind the army; they shell what anyone can see, or the building the army is attacking */
  private artillery(w: War, mine: Squad[], out: WarCommand[]) {
    const me = this.side;
    const guns = mine.filter((s) => s.kind === "arty");
    if (!guns.length) return;
    const centreOurs = w.points[0].owner === me;
    const spot: [number, number] = [sideX(me, centreOurs ? -5200 : -7000), 0];
    for (const s of guns) {
      const [cx, cz] = w.centroid(s);
      const gun = w.ents[s.members[0] - 1];
      const ammo = gun.ammo;
      if (ammo <= 0) {
        this.order(out, [s], { t: "retreat" }, "rearm");
        continue;
      }
      if (dist2([cx, cz], spot) > 1200 ** 2 && this.sent.get(s.id) !== "rearm") {
        const n = this.ord(s.id);
        this.order(out, [s], { t: "move", x: spot[0] + sideX(me, ((n % 3) - 1) * 900), z: spot[1] + (n % 2 ? 900 : -900) }, `gunpos:${spot[0]}`);
        continue;
      }
      if (this.sent.get(s.id) === "rearm" && gun.ammo < gun.maxAmmo) continue;
      // anything worth shelling that someone can see is picked by the crew; otherwise the target of the attack
      if (this.phase === "attack") {
        const foe: Side = me === 0 ? 1 : 0;
        const b = w.ents.filter((e) => e.alive && e.side === foe && e.cls === "struct" && dist2([e.x, e.z], [cx, cz]) < KINDS.arty.weapon.range ** 2).sort((a, b2) => a.hp - b2.hp)[0];
        const enemiesNear = w.ents.some((e) => e.alive && e.side === foe && e.cls !== "struct" && w.spotted(me, e) && dist2([e.x, e.z], [cx, cz]) < KINDS.arty.weapon.range ** 2);
        if (b && !enemiesNear) {
          this.order(out, [s], { t: "fireAt", x: b.x, z: b.z }, `shell:${b.id}`);
          continue;
        }
      }
      this.order(out, [s], { t: "hold" }, `gunhold:${Math.round(cx / 1000)}`);
    }
    void this.rnd;
  }
}

type StructKindOrder = "hq" | "barracks" | "depot" | "bunker";
const dist2 = (a: [number, number], b: [number, number]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
