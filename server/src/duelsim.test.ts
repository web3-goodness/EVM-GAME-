// Rules of the shared duel simulation (the same code the server referees ranked matches with).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ARENA_R,
  BOT_STYLES,
  DUEL_HZ,
  Duel,
  DuelBot,
  MATCH_TICKS,
  MOVE,
  NO_INPUT,
  OPPONENTS,
  arsenalFor,
  moveSpeed,
  BotSquad,
  type BotLevel,
  type BotStyle,
  DOWN_TICKS,
  RISE_TICKS,
  PICKUP_TICKS,
  HOLD_HEAVY,
  type DuelEvent,
  type DuelInput,
  type WeaponId,
} from "../../web/src/game/duel.ts";

const setup = () => new Duel([{ name: "a", arsenal: arsenalFor("sword") }, { name: "b", arsenal: arsenalFor("sword") }]);
const toFight = (d: Duel) => {
  while (d.phase !== "fight") d.step([NO_INPUT, NO_INPUT]);
};
const run = (d: Duel, ticks: number, a: Partial<DuelInput>, b: Partial<DuelInput> = {}) => {
  for (let i = 0; i < ticks && d.phase === "fight"; i++) d.step([{ ...NO_INPUT, acts: [], ...a }, { ...NO_INPUT, acts: [], ...b }]);
};

describe("duel movement", () => {
  it("moves freely away from the rival while locked on (no tether)", () => {
    const d = setup();
    toFight(d);
    const [a, b] = d.fighters;
    // a starts at z=-4.2 facing b at z=+4.2; push straight away, lock-on held
    run(d, 6 * DUEL_HZ, { mx: 0, mz: -1, lock: true });
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > ARENA_R + 4, `got only ${Math.hypot(a.x - b.x, a.z - b.z).toFixed(2)} m apart`);
    assert.ok(Math.hypot(a.x, a.z) <= ARENA_R + 1e-6, "stays inside the arena wall");
  });

  it("goes anywhere in the arena: circles the rival and reaches its far side", () => {
    const d = setup();
    toFight(d);
    const [a, b] = d.fighters;
    // walk a wide circle around the rival standing in the middle-ish
    for (let k = 0; k < 8 * DUEL_HZ; k++) {
      const ang = Math.atan2(a.x - b.x, a.z - b.z) + Math.PI / 2;
      run(d, 1, { mx: Math.sin(ang), mz: Math.cos(ang), lock: true });
    }
    assert.ok(a.z > b.z - 1, "got round behind the rival");
  });

  it("is analogue (walk, jog, run) and accelerates instead of snapping", () => {
    assert.equal(moveSpeed(0.05), 0);
    assert.ok(moveSpeed(0.3) > 0.8 && moveSpeed(0.3) <= MOVE.walk);
    assert.ok(Math.abs(moveSpeed(0.75) - MOVE.jog) < 1e-9);
    assert.ok(Math.abs(moveSpeed(1) - MOVE.run) < 1e-9);
    const d = setup();
    toFight(d);
    const a = d.fighters[0];
    run(d, 1, { mx: 1, mz: 0, lock: false });
    assert.ok(a.speed > 0 && a.speed < MOVE.run / 2, `first tick ${a.speed}`);
    run(d, DUEL_HZ / 2, { mx: 1, mz: 0, lock: false });
    assert.ok(Math.abs(a.speed - MOVE.run) < 0.05, `after half a second ${a.speed}`);
    run(d, 3, { mx: 0, mz: 0, lock: false });
    assert.ok(a.speed > 0 && a.speed < MOVE.run, "slows down over a few ticks, not instantly");
  });
});

describe("duel combat rules", () => {
  it("ranked regulation time is five minutes", () => {
    assert.equal(MATCH_TICKS, 5 * 60 * DUEL_HZ);
    assert.equal(new Duel([{ name: "a", arsenal: ["sword"] }, { name: "b", arsenal: ["sword"] }], { untimed: true }).timeLeft, Infinity);
  });

  it("mashing the shield does not keep a parry window open", () => {
    const d = setup();
    toFight(d);
    const [a, b] = d.fighters;
    // bring them together, then b swings again and again while a toggles block every tick
    a.z = -0.9;
    b.z = 0.9;
    let toggle = false;
    for (let i = 0; i < 20 * DUEL_HZ && d.phase === "fight"; i++) {
      toggle = !toggle;
      d.step([{ ...NO_INPUT, acts: [], block: toggle }, { ...NO_INPUT, acts: ["light"] }]);
      if (b.st < 20) b.st = 100;
      if (a.st < 20) a.st = 100;
    }
    assert.ok(a.parries <= Math.ceil((20 * DUEL_HZ) / 24), `${a.parries} parries in 20 s`);
    assert.ok(a.parries < b.swings / 2, `parried ${a.parries} of ${b.swings}`);
  });

  it("unanswered hits in a row do less and less", () => {
    const d = setup();
    toFight(d);
    const [a, b] = d.fighters;
    a.z = -0.9;
    b.z = 0.9;
    const dmgs: number[] = [];
    let hp = b.hp;
    for (let i = 0; i < 6 * DUEL_HZ && dmgs.length < 3; i++) {
      d.step([{ ...NO_INPUT, acts: ["light"] }, { ...NO_INPUT, acts: [], lock: true }]);
      if (b.hp < hp) {
        dmgs.push(hp - b.hp);
        hp = b.hp;
      }
    }
    assert.equal(dmgs.length, 3);
    // the 3rd blow of the sword's combo is the strongest on paper (10 vs 7) but lands at a discount
    assert.ok(dmgs[2] < 10, `third hit ${dmgs[2]}`);
    assert.ok(dmgs[1] < 7.5, `second hit ${dmgs[1]}`);
    assert.ok(a.combos >= 1);
  });

  it("snapshots round-trip every field the client predicts with", () => {
    const d = setup();
    toFight(d);
    run(d, 40, { mx: 0.6, mz: 0.4, hold: 1 }, { block: true });
    const snap = JSON.parse(JSON.stringify(d.snapshot()));
    const e = setup();
    e.restore(snap);
    for (let i = 0; i < 2; i++) {
      for (const k of ["x", "z", "vx", "vz", "chain", "chainAge", "parryCd", "combos", "st", "hp"] as const) {
        assert.ok(Math.abs(Number(e.fighters[i][k]) - Number(d.fighters[i][k])) < 0.002, `${k}: ${e.fighters[i][k]} vs ${d.fighters[i][k]}`);
      }
    }
  });
});

describe("practice opponents", () => {
  it("has six distinct styles that play differently", () => {
    assert.equal(BOT_STYLES.length, 6);
    const blockShare: Record<string, number> = {};
    const dodges: Record<string, number> = {};
    for (const st of ["guardian", "berserker", "duelist"] as const) {
      let blockT = 0;
      let t = 0;
      let dg = 0;
      for (let s = 1; s <= 6; s++) {
        const d = new Duel([{ name: "a", arsenal: arsenalFor(OPPONENTS[st].weapon) }, { name: "b", arsenal: arsenalFor("sword") }]);
        const A = new DuelBot(0, "hard", s * 13, st);
        const B = new DuelBot(1, "hard", s * 7 + 3, "swordsman");
        while (d.phase !== "over" && d.tick < 12000) {
          d.step([A.input(d), B.input(d)]);
          if (d.phase === "fight") {
            t++;
            if (d.fighters[0].state === "block") blockT++;
          }
        }
        dg += d.fighters[0].dodges;
      }
      blockShare[st] = blockT / t;
      dodges[st] = dg;
    }
    assert.ok(blockShare.guardian > blockShare.berserker * 2, JSON.stringify(blockShare));
    assert.ok(dodges.duelist > dodges.berserker * 3, JSON.stringify(dodges));
  });

  it("every bot obeys the same rules (no extra health or stamina)", () => {
    for (const st of BOT_STYLES) {
      const d = new Duel([{ name: "a", arsenal: ["sword"] }, { name: "b", arsenal: arsenalFor(OPPONENTS[st].weapon) }]);
      const bot = new DuelBot(1, "perfect", 3, st);
      while (d.phase !== "over" && d.tick < 3000) {
        d.step([NO_INPUT, bot.input(d)]);
        const f = d.fighters[1];
        assert.ok(f.hp <= f.stats.hp && f.st <= f.stats.stamina + 1e-9);
      }
      assert.deepEqual(d.fighters[1].stats, d.fighters[0].stats);
    }
  });
});

/** two fighters face to face at `gap` metres, ready */
function closeUp(a: WeaponId, b: WeaponId, gap = 1.6, opts: { disarm?: boolean } = {}) {
  const d = new Duel([{ name: "a", arsenal: arsenalFor(a) }, { name: "b", arsenal: arsenalFor(b) }], opts);
  toFight(d);
  const [fa, fb] = d.fighters;
  fa.x = fb.x = 0;
  fa.z = 0;
  fb.z = gap;
  fa.yaw = 0;
  fb.yaw = Math.PI;
  return d;
}
/** step until an event of this type happens (or give up) */
function until(d: Duel, type: DuelEvent["type"], inputs: () => DuelInput[], max = 120): DuelEvent | null {
  for (let i = 0; i < max && d.phase === "fight"; i++) {
    d.step(inputs());
    const e = d.events.find((x) => x.type === type);
    if (e) return e;
  }
  return null;
}
const idle = (): DuelInput => ({ ...NO_INPUT, acts: [] });

describe("hit reactions (decided by the shared rules)", () => {
  it("says where a blow landed: a low spear sweep takes the legs and slows you", () => {
    const d = closeUp("spear", "sword", 2.0);
    let first = true;
    const e = until(d, "hit", () => [{ ...idle(), acts: first ? ((first = false), ["heavy"]) : [] }, idle()]);
    assert.ok(e && e.type === "hit", "the sweep lands");
    assert.equal(e.zone, 4);
    assert.ok(e.sev >= 3, "a heavy blow is at least 'heavy'");
    assert.ok(d.fighters[1].weak > 0, "a blow to the legs leaves you weakened");
  });

  it("a light cut is light; a fully charged hammer to the head is critical and knocks you down, then you get up", () => {
    const d = closeUp("sword", "sword");
    let first = true;
    const light = until(d, "hit", () => [{ ...idle(), acts: first ? ((first = false), ["light"]) : [] }, idle()]);
    assert.ok(light && light.type === "hit" && light.sev === 1);
    const h = closeUp("hammer", "sword");
    // a fully charged hammer blow (held until it lets fly by itself)
    const hit = until(h, "hit", () => [{ ...idle(), hold: HOLD_HEAVY }, idle()]);
    assert.ok(hit && hit.type === "hit" && hit.zone === 1 && hit.sev === 4);
    const b = h.fighters[1];
    assert.equal(b.state, "down");
    // nobody can hit a fighter who is down
    h.fighters[0].x = 0;
    h.fighters[0].z = b.z - 1.5;
    let hits = 0;
    for (let i = 0; i < DOWN_TICKS - 2; i++) {
      h.step([{ ...idle(), acts: i % 20 === 0 ? ["light"] : [] }, idle()]);
      if (h.events.some((e) => e.type === "hit")) hits++;
    }
    assert.equal(hits, 0, "untouchable on the ground");
    const rose = until(h, "rise", () => [idle(), idle()], 10);
    assert.ok(rose, "gets up");
    for (let i = 0; i < RISE_TICKS + 1; i++) h.step([idle(), idle()]);
    assert.equal(b.state, "idle", "back on their feet");
    assert.ok(b.weak > 0, "and weakened for a while");
    assert.ok(b.kdCd > 0, "can't be knocked straight back down");
  });

  it("ranked keeps the weapon in hand; practice can knock it away, and you walk over and pick it up", () => {
    for (const disarm of [false, true]) {
      const d = closeUp("hammer", "axe", 1.6, { disarm });
      until(d, "down", () => [{ ...idle(), hold: HOLD_HEAVY }, idle()]);
      const b = d.fighters[1];
      assert.equal(b.dropped >= 0, disarm);
      if (!disarm) continue;
      for (let i = 0; i < DOWN_TICKS + RISE_TICKS + 2; i++) d.step([idle(), idle()]);
      // no weapon: attacking does nothing
      const swings = b.swings;
      for (let i = 0; i < 10; i++) d.step([idle(), { ...idle(), acts: ["light"] }]);
      assert.equal(b.swings, swings, "can't swing without a weapon");
      // walk to it and pick it up
      for (let i = 0; i < 200 && b.dropped >= 0; i++) {
        const dx = b.dropX - b.x;
        const dz = b.dropZ - b.z;
        const l = Math.hypot(dx, dz) || 1;
        d.step([idle(), { ...idle(), mx: l > 0.5 ? dx / l : 0, mz: l > 0.5 ? dz / l : 0, lock: false, acts: l <= 0.6 ? ["light"] : [] }]);
      }
      assert.equal(b.dropped, -1, "picked it back up");
      for (let i = 0; i < PICKUP_TICKS; i++) d.step([idle(), idle()]);
      assert.equal(d.fighters[1].arsenal[d.fighters[1].weapon], "axe");
    }
  });
});

describe("practice against several opponents", () => {
  const MIXES: [number, BotLevel, BotStyle[]][] = [
    [1, "medium", ["swordsman"]],
    [2, "easy", ["guardian", "spearman"]],
    [3, "medium", ["swordsman", "berserker", "guardian"]],
    [3, "hard", ["duelist", "champion", "guardian"]],
    [4, "medium", ["swordsman", "berserker", "guardian", "spearman"]],
    [4, "perfect", ["champion", "duelist", "spearman", "berserker"]],
  ];
  for (const [n, level, styles] of MIXES) {
    it(`${n} opponent${n > 1 ? "s" : ""} (${level}: ${styles.join(", ")}): exactly ${n} in the arena, each moving and attacking on its own`, () => {
      // built the way practice builds it (LocalDuelSession): one setup per rival on team 1, a bot each, a squad when 2+
      const d = new Duel([{ name: "you", arsenal: arsenalFor("sword") }, ...styles.map((st, i) => ({ name: `r${i}`, arsenal: arsenalFor(OPPONENTS[st].weapon), team: 1 }))], { untimed: true, disarm: true });
      toFight(d);
      const rivals = d.fighters.filter((f) => f.team === 1);
      assert.equal(rivals.length, n);
      // nobody starts on top of anybody else
      for (let a = 0; a < d.fighters.length; a++)
        for (let b = a + 1; b < d.fighters.length; b++) assert.ok(Math.hypot(d.fighters[a].x - d.fighters[b].x, d.fighters[a].z - d.fighters[b].z) > 1.2);
      const bots = styles.map((st, k) => new DuelBot(k + 1, level, 11 + k * 101, st));
      const squad = n > 1 ? new BotSquad(styles.map((_, k) => k + 1), level === "hard" || level === "perfect" ? 2 : 1) : null;
      const start = rivals.map((f) => [f.x, f.z]);
      const me = d.fighters[0];
      for (let t = 0; t < 30 * DUEL_HZ && d.phase === "fight"; t++) {
        me.hp = me.stats.hp;
        const plans = squad?.plans(d);
        d.step([idle(), ...bots.map((b, k) => b.input(d, plans?.get(k + 1)))]);
      }
      rivals.forEach((f, k) => {
        assert.ok(Math.hypot(f.x - start[k][0], f.z - start[k][1]) > 1, `rival ${k + 1} moved`);
        assert.ok(f.swings > 0, `rival ${k + 1} attacked`);
      });
      // separate bodies: their health and stamina are their own
      assert.equal(new Set(rivals).size, n);
      assert.equal(d.fighters.filter((f) => f.team === 1 && f.hp > 0).length, n, "all still standing (you never hit back)");
    });
  }

  const group = (n: number) => new Duel([{ name: "you", arsenal: arsenalFor("sword") }, ...Array.from({ length: n }, (_, i) => ({ name: `r${i}`, arsenal: arsenalFor("sword"), team: 1 }))], { untimed: true });

  it("ends only when every rival is down, and blows never hit a friend", () => {
    const d = group(3);
    toFight(d);
    d.fighters[1].hp = 0;
    d.fighters[1].state = "ko";
    d.step([idle(), idle(), idle(), idle()]);
    assert.equal(d.phase, "fight", "two rivals still standing");
    // a rival swings with a friend right in front of it: the friend is never hurt
    const [, , r2, r3] = d.fighters;
    r2.x = 0;
    r2.z = 3;
    r2.yaw = Math.PI;
    r3.x = 0;
    r3.z = 1.8;
    for (let i = 0; i < 60; i++) d.step([idle(), idle(), { ...idle(), acts: i % 25 === 0 ? ["light"] : [] }, idle()]);
    assert.equal(r3.taken, 0);
    for (const f of d.fighters.slice(2)) f.hp = 0;
    d.step([idle(), idle(), idle(), idle()]);
    assert.equal(d.phase, "over");
    assert.equal(d.result?.winner, 0);
  });

  it("switches target on request, and finds a new one when the target falls", () => {
    const d = group(3);
    toFight(d);
    const me = d.fighters[0];
    const seen = new Set<number>([me.target]);
    for (let i = 0; i < 3; i++) {
      d.step([{ ...idle(), lock: true, acts: ["target"] }, idle(), idle(), idle()]);
      seen.add(me.target);
    }
    assert.equal(seen.size, 3, "cycles through every rival");
    d.fighters[me.target].hp = 0;
    d.fighters[me.target].state = "ko";
    d.step([{ ...idle(), lock: true }, idle(), idle(), idle()]);
    assert.ok(d.fighters[me.target].hp > 0, "moves on to someone still standing");
  });

  it("the group takes turns, surrounds you and keeps its spacing", () => {
    for (const level of ["medium", "hard"] as const) {
      const d = group(4);
      toFight(d);
      const bots = [1, 2, 3, 4].map((i) => new DuelBot(i, level, 30 + i, BOT_STYLES[i]));
      const squad = new BotSquad([1, 2, 3, 4], level === "hard" ? 2 : 1);
      const me = d.fighters[0];
      let maxAttacking = 0;
      let close = 0;
      let samples = 0;
      let spread = 0;
      for (let t = 0; t < 40 * DUEL_HZ && d.phase === "fight"; t++) {
        me.hp = me.stats.hp; // keep the test going
        const plans = squad.plans(d);
        d.step([{ ...idle(), block: true }, ...bots.map((b, k) => b.input(d, plans.get(k + 1)))]);
        const swinging = d.fighters.slice(1).filter((f) => f.state === "attack" || f.state === "charge").length;
        maxAttacking = Math.max(maxAttacking, swinging);
        if (t > 8 * DUEL_HZ && t % 15 === 0) {
          samples++;
          const fs = d.fighters.slice(1);
          for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) if (Math.hypot(fs[i].x - fs[j].x, fs[i].z - fs[j].z) < 0.9) close++;
          const angs = fs.map((f) => Math.atan2(f.x - me.x, f.z - me.z)).sort((a, b) => a - b);
          let gap = 0;
          for (let i = 0; i < angs.length; i++) gap = Math.max(gap, ((angs[(i + 1) % angs.length] - angs[i] + Math.PI * 4) % (Math.PI * 2)) || Math.PI * 2);
          spread += Math.PI * 2 - gap;
        }
      }
      const tokens = level === "hard" ? 2 : 1;
      assert.ok(maxAttacking <= tokens + 1, `${level}: at most ${tokens} attack at once (a parting blow may overlap): saw ${maxAttacking}`);
      assert.ok(close / samples < 0.5, `${level}: they keep apart (${close} close pairs in ${samples} samples)`);
      assert.ok(spread / samples > 1.6, `${level}: they spread round you (mean arc ${(spread / samples).toFixed(2)} rad)`);
    }
  });

  it("snapshots carry every fighter and the new fields", () => {
    const d = group(3);
    toFight(d);
    const b = d.fighters[2];
    Object.assign(b, { zone: 3, sev: 4, hurt: 12, kdCd: 100, weak: 30, dropped: 1, dropX: 2.5, dropZ: -1.25, target: 0, by: 0 });
    d.fighters[0].target = 3;
    const copy = group(3);
    copy.restore(JSON.parse(JSON.stringify(d.snapshot())));
    for (const k of ["zone", "sev", "hurt", "kdCd", "weak", "dropped", "dropX", "dropZ", "target", "by"] as const) assert.equal(copy.fighters[2][k], b[k], k);
    assert.equal(copy.fighters[0].target, 3);
    void HOLD_HEAVY;
  });
});
