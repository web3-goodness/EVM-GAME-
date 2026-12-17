// Rules of the Modern Warfare battle simulation (web/src/game/war.ts) and its computer commander (warAI.ts).
// The same code runs practice in the browser and, from Stage 6, live matches on the server.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BASE_INCOME,
  KINDS,
  LIMITS,
  MAX_COMMANDS_PER_TICK,
  QUEUE_MAX,
  START_FUNDS,
  STRUCTS,
  UNIT_KINDS,
  War,
  WAR_HZ,
  sideX,
  type Side,
  type UnitKind,
  type WarCommand,
  type WarEvent,
} from "../../web/src/game/war.ts";
import { WarAI, type WarLevel } from "../../web/src/game/warAI.ts";

const NONE: [unknown[], unknown[]] = [[], []];
/** run `n` ticks with no commands, collecting events */
function run(w: War, n: number, each?: (w: War, ev: WarEvent[]) => void): WarEvent[] {
  const all: WarEvent[] = [];
  for (let i = 0; i < n && w.phase === "fight"; i++) {
    w.step(NONE);
    all.push(...w.events);
    each?.(w, w.events);
  }
  return all;
}
const one = (w: War, side: Side, c: unknown): string | null => {
  const r = w.command(side, c);
  w.cmd[side].cmds = 0;
  return r;
};
const alive = (w: War, squad: number) => (w.squads.get(squad)?.members ?? []).filter((id) => w.ent(id)!.alive).length;
const hpOf = (w: War, squad: number) => (w.squads.get(squad)?.members ?? []).reduce((v, id) => v + Math.max(0, w.ent(id)!.hp), 0);
const within = (u: ReturnType<War["usage"]>) =>
  u.supply <= LIMITS.supply && u.infantry <= LIMITS.infantry && u.vehicles <= LIMITS.vehicles && u.artillery <= LIMITS.artillery;
/** open ground: no forest, no house between x −3000 … 3000 at z −3500 */
const OPEN_Z = -3500;

/** a long match, for testing mechanics that take longer than the real 2-minute clock */
const LONG = 15 * 60 * 10;
function aiGame(a: WarLevel, b: WarLevel, seed: number, check?: (w: War, cmds: WarCommand[][]) => void, maxTicks = Infinity, ticks?: number) {
  const w = new War({ seed, ticks });
  const ai = [new WarAI(0, a, 7 + seed), new WarAI(1, b, 99 + seed)];
  while (w.phase === "fight" && w.tick < maxTicks) {
    const cmds = [ai[0].think(w), ai[1].think(w)];
    w.step([cmds[0], cmds[1]]);
    check?.(w, cmds);
  }
  return { w, ai };
}

describe("war: the start is fair", () => {
  it("both bases are mirror images, with the same funds and the same limits", () => {
    const w = new War();
    const s0 = w.ents.filter((e) => e.side === 0);
    const s1 = w.ents.filter((e) => e.side === 1);
    assert.equal(s0.length, 5);
    assert.equal(s1.length, s0.length);
    s0.forEach((e, i) => {
      assert.equal(s1[i].kind, e.kind);
      assert.equal(s1[i].x, -e.x);
      assert.equal(s1[i].z, e.z);
      assert.equal(s1[i].hp, e.hp);
    });
    assert.equal(w.cmd[0].funds, START_FUNDS);
    assert.equal(w.cmd[1].funds, START_FUNDS);
    assert.deepEqual(w.usage(0), w.usage(1));
    assert.deepEqual(LIMITS, { supply: 1000, infantry: 160, vehicles: 14, artillery: 4 });
  });

  it("both sides earn the same", () => {
    const w = new War();
    run(w, 100);
    assert.equal(w.cmd[0].funds, w.cmd[1].funds);
    assert.ok(Math.abs(w.cmd[0].funds - (START_FUNDS + 100 * BASE_INCOME)) < 1e-6);
  });
});

describe("war: commands are validated, never trusted", () => {
  it("refuses bad commands, with a reason", () => {
    const w = new War();
    const mine = w.place(0, "rifle", -6000, OPEN_Z);
    const theirs = w.place(1, "rifle", 6000, OPEN_Z);
    const myHq = w.structure(0, "hq")!;
    const cases: [unknown, string][] = [
      [null, "bad command"],
      ["build", "bad command"],
      [{ c: "nuke" }, "unknown command"],
      [{ c: "build", kind: "battleship" }, "unknown unit"],
      [{ c: "order", squads: [theirs.id], o: { t: "move", x: 0, z: 0 } }, "not your squad"],
      [{ c: "order", squads: [99999], o: { t: "move", x: 0, z: 0 } }, "not your squad"],
      [{ c: "order", squads: [], o: { t: "move", x: 0, z: 0 } }, "bad squads"],
      [{ c: "order", squads: [mine.id], o: { t: "move", x: NaN, z: 0 } }, "bad position"],
      [{ c: "order", squads: [mine.id], o: { t: "move", x: "0", z: 0 } }, "bad position"],
      [{ c: "order", squads: [mine.id], o: { t: "move", x: Infinity, z: 0 } }, "bad position"],
      [{ c: "order", squads: [mine.id], o: { t: "teleport", x: 0, z: 0 } }, "unknown order"],
      [{ c: "order", squads: [mine.id] }, "bad order"],
      [{ c: "order", squads: [mine.id], o: { t: "attack", target: myHq.id } }, "bad target"],
      [{ c: "order", squads: [mine.id], o: { t: "attack", target: 123456 } }, "bad target"],
      [{ c: "order", squads: [mine.id], o: { t: "fireAt", x: 0, z: 0 } }, "only artillery can fire at a position"],
      [{ c: "order", squads: [mine.id], o: { t: "follow", squad: theirs.id } }, "bad squad to follow"],
      [{ c: "rally", x: 5000, z: 0 }, "rally point must be on your half"],
      [{ c: "cancel", at: "barracks" }, "nothing to cancel"],
      [{ c: "cancel", at: "hq" }, "bad factory"],
    ];
    for (const [c, why] of cases) assert.equal(one(w, 0, c), why, JSON.stringify(c));
    assert.equal(w.cmd[0].rejected, cases.length);
    // and side 1's rally on its own half (positive x) is fine, while its mirror is refused
    assert.equal(one(w, 1, { c: "rally", x: 5000, z: 0 }), null);
    assert.equal(one(w, 1, { c: "rally", x: -5000, z: 0 }), "rally point must be on your half");
    // the refused commands changed nothing
    assert.equal(w.cmd[0].funds, START_FUNDS);
    assert.equal(mine.order.t, "hold");
  });

  it("an out-of-bounds position is pulled inside the field", () => {
    const w = new War();
    const s = w.place(0, "light", -6000, OPEN_Z);
    assert.equal(one(w, 0, { c: "order", squads: [s.id], o: { t: "move", x: 1e9, z: -1e9 } }), null);
    assert.ok(Math.abs(s.goalX) <= 13000 && Math.abs(s.goalZ) <= 8000);
  });

  it("refuses builds without the funds", () => {
    const w = new War({ funds: 50 });
    assert.equal(one(w, 0, { c: "build", kind: "rifle" }), "not enough funds");
    assert.equal(w.cmd[0].funds, 50);
  });

  it("caps commands per tick", () => {
    const w = new War();
    const s = w.place(0, "rifle", -6000, OPEN_Z);
    const cmds = Array.from({ length: MAX_COMMANDS_PER_TICK + 4 }, () => ({ c: "order", squads: [s.id], o: { t: "hold" } }));
    w.step([cmds, []]);
    const why = w.events.filter((e) => e.e === "reject").map((e) => (e as { why: string }).why);
    assert.deepEqual(why, Array(4).fill("too many commands"));
  });

  it("a queue holds at most five, and cancelling refunds", () => {
    const w = new War({ funds: 10000 });
    for (let i = 0; i < QUEUE_MAX; i++) assert.equal(one(w, 0, { c: "build", kind: "rifle" }), null);
    assert.equal(one(w, 0, { c: "build", kind: "rifle" }), "queue full");
    assert.equal(w.cmd[0].funds, 10000 - QUEUE_MAX * KINDS.rifle.cost);
    assert.equal(one(w, 0, { c: "cancel", at: "barracks" }), null);
    assert.equal(w.cmd[0].funds, 10000 - (QUEUE_MAX - 1) * KINDS.rifle.cost);
  });

  it("nothing is accepted once the match is over", () => {
    const w = new War();
    w.step([[{ c: "surrender" }], []]);
    assert.equal(w.phase, "over");
    assert.equal(w.command(1, { c: "build", kind: "rifle" }), "match over");
  });
});

describe("war: limits hold whatever you can afford", () => {
  /** keep trying to build `kind` (waiting while the queue is full) until refused for another reason */
  function buildUntil(w: War, side: Side, kind: UnitKind, max = 30): { built: number; why: string } {
    let built = 0;
    for (let guard = 0; guard < 20000; guard++) {
      const why = w.canBuild(side, kind);
      if (why === null) {
        assert.equal(one(w, side, { c: "build", kind }), null);
        if (++built >= max) return { built, why: "enough" };
        continue;
      }
      if (why !== "queue full") return { built, why };
      w.step(NONE);
      assert.ok(within(w.usage(side)), "over a limit");
    }
    return { built, why: "timeout" };
  }

  it("infantry: 160 soldiers", () => {
    const w = new War({ funds: 1e6 });
    const r = buildUntil(w, 0, "rifle");
    assert.equal(r.why, "infantry limit");
    assert.equal(r.built, LIMITS.infantry / KINDS.rifle.size);
  });
  it("vehicles: 14", () => {
    const w = new War({ funds: 1e6 });
    const r = buildUntil(w, 0, "light");
    assert.equal(r.why, "vehicle limit");
    assert.equal(r.built, LIMITS.vehicles);
  });
  it("artillery: 4", () => {
    const w = new War({ funds: 1e6 });
    const r = buildUntil(w, 0, "arty");
    assert.equal(r.why, "artillery limit");
    assert.equal(r.built, LIMITS.artillery);
  });
  it("supply: 1,000", () => {
    const w = new War({ funds: 1e6 });
    assert.equal(buildUntil(w, 0, "rifle").why, "infantry limit");
    const r = buildUntil(w, 0, "mbt");
    assert.equal(r.why, "supply limit");
    assert.ok(w.usage(0).supply <= LIMITS.supply && w.usage(0).supply + KINDS.mbt.supply > LIMITS.supply);
  });
  it("losses free supply; queued units count against it", () => {
    const w = new War({ funds: 1e6 });
    const s = w.place(0, "rifle", -6000, OPEN_Z);
    assert.equal(w.usage(0).supply, KINDS.rifle.supply);
    one(w, 0, { c: "build", kind: "mbt" });
    assert.equal(w.usage(0).supply, KINDS.rifle.supply + KINDS.mbt.supply);
    for (const id of s.members.slice(0, 5)) w.ent(id)!.alive = false;
    assert.equal(w.usage(0).supply, KINDS.rifle.supply / 2 + KINDS.mbt.supply);
    assert.equal(w.usage(0).infantry, 5);
  });
});

describe("war: production", () => {
  it("takes the build time, spawns at the factory and heads for the rally point", () => {
    for (const kind of UNIT_KINDS) {
      const w = new War();
      w.step([[{ c: "build", kind }], []]);
      assert.ok(Math.abs(w.cmd[0].funds - (START_FUNDS - KINDS[kind].cost + BASE_INCOME)) < 1e-6);
      let at = -1;
      run(w, KINDS[kind].build + 5, (w, ev) => {
        if (at < 0 && ev.some((e) => e.e === "spawn")) at = w.tick;
      });
      assert.equal(at, KINDS[kind].build, kind);
      const [s] = w.squadsOf(0);
      assert.equal(s.kind, kind);
      assert.equal(s.members.length, KINDS[kind].size);
      assert.equal(s.order.t, "attackMove");
      assert.ok(Math.abs(s.goalX - w.cmd[0].rally[0]) < 1000);
    }
  });

  it("both factories work at once; one queue builds in order", () => {
    const w = new War({ funds: 5000 });
    w.step([[{ c: "build", kind: "rifle" }, { c: "build", kind: "at" }, { c: "build", kind: "light" }], []]);
    const spawns: [number, UnitKind][] = [];
    run(w, 300, (w, ev) => ev.forEach((e) => e.e === "spawn" && spawns.push([w.tick, e.kind])));
    // barracks: rifle then AT, one after the other; vehicle depot: the light tank at the same time
    assert.deepEqual(spawns, [
      [KINDS.rifle.build, "rifle"],
      [KINDS.light.build, "light"],
      [KINDS.rifle.build + KINDS.at.build, "at"],
    ].sort((a, b) => (a[0] as number) - (b[0] as number)));
  });

  it("a destroyed factory refunds its queue and builds nothing more", () => {
    const w = new War({ funds: 1000 });
    w.step([[{ c: "build", kind: "rifle" }, { c: "build", kind: "at" }], []]);
    const before = w.cmd[0].funds;
    w.structure(0, "barracks")!.alive = false;
    w.step(NONE);
    assert.ok(Math.abs(w.cmd[0].funds - (before + KINDS.rifle.cost + KINDS.at.cost + BASE_INCOME)) < 1e-6);
    assert.equal(w.cmd[0].queue.barracks.length, 0);
    assert.equal(one(w, 0, { c: "build", kind: "rifle" }), "Barracks destroyed");
    assert.equal(one(w, 0, { c: "build", kind: "mbt" }), null, "the depot still works");
  });

  it("no HQ, no income", () => {
    const w = new War();
    w.structure(0, "hq")!.hp = 1;
    w.structure(0, "hq")!.alive = false;
    const f = w.cmd[0].funds;
    w.step(NONE);
    assert.equal(w.cmd[0].funds, f);
  });

  it("holding capture points earns more", () => {
    const w = new War();
    const s = w.place(0, "rifle", 0, 0);
    let owned = -1;
    run(w, 200, (w, ev) => ev.forEach((e) => e.e === "capture" && e.point === 0 && (owned = w.tick)));
    assert.ok(owned > 0, "centre captured");
    assert.equal(w.points[0].owner, 0);
    assert.ok(w.cmd[0].funds > w.cmd[1].funds);
    // an enemy on the point stops it changing hands; driving the owner off takes it back over time
    const t = w.place(1, "rifle", 400, 0);
    for (const id of s.members) w.ent(id)!.alive = false;
    run(w, 400);
    assert.notEqual(w.points[0].owner, 0);
    assert.ok(alive(w, t.id) > 0);
  });
});

describe("war: movement", () => {
  it("vehicles turn and accelerate at their own rate", () => {
    const w = new War();
    const s = w.place(0, "mbt", -4000, OPEN_Z, Math.PI / 2); // facing +x
    const e = w.ent(s.members[0])!;
    one(w, 0, { c: "order", squads: [s.id], o: { t: "move", x: -9000, z: OPEN_Z + 2000 } });
    let yaw = e.yaw;
    let speed = e.speed;
    let x0 = e.x;
    for (let i = 0; i < 60; i++) {
      w.step(NONE);
      const dy = Math.abs(Math.atan2(Math.sin(e.yaw - yaw), Math.cos(e.yaw - yaw)));
      assert.ok(dy <= KINDS.mbt.turn + 1e-9, `turned ${dy}`);
      assert.ok(e.speed - speed <= KINDS.mbt.accel + 1e-9, "accelerated too fast");
      assert.ok(e.speed <= KINDS.mbt.speed + 1e-9);
      yaw = e.yaw;
      speed = e.speed;
    }
    // it can't spin round on the spot: a 180° turn takes 3 s or more
    assert.ok(Math.abs(e.x - x0) > 0);
  });

  it("infantry are slower than vehicles, and forests slow everyone", () => {
    const speedOver = (kind: UnitKind, x: number, z: number) => {
      const w = new War();
      const s = w.place(0, kind, x, z);
      one(w, 0, { c: "order", squads: [s.id], o: { t: "move", x: x + 5000, z } });
      const [x0] = w.centroid(s);
      run(w, 60);
      return w.centroid(s)[0] - x0;
    };
    const rifleOpen = speedOver("rifle", -2500, OPEN_Z);
    const tankOpen = speedOver("light", -2500, OPEN_Z);
    assert.ok(tankOpen > rifleOpen * 1.5, `tank ${tankOpen} rifle ${rifleOpen}`);
    const tankWood = speedOver("light", -6400, -3400);
    assert.ok(tankWood < tankOpen * 0.8, `forest ${tankWood} open ${tankOpen}`);
  });

  it("nobody walks through houses or buildings", () => {
    const w = new War();
    const s = w.place(0, "light", -2500, 900);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "move", x: 2500, z: 900 } }); // straight through the houses at ±1400, ±900
    const e = w.ent(s.members[0])!;
    run(w, 300, () => {
      for (const h of [{ x: -1400, z: 900 }, { x: 1400, z: 900 }]) assert.ok(Math.hypot(e.x - h.x, e.z - h.z) >= 450 + e.radius - 1);
    });
    assert.ok(e.x > 1500, `got past the houses: ${e.x}`);
  });
});

describe("war: combat", () => {
  const duel = (a: UnitKind, b: UnitKind, seed: number, d = 3500, yawB?: number, ticks = 900) => {
    const w = new War({ seed });
    const A = w.place(0, a, -d / 2, OPEN_Z);
    const B = w.place(1, b, d / 2, OPEN_Z, yawB);
    run(w, ticks);
    return { w, A, B };
  };

  it("a main battle tank beats rifle squads of the same cost", () => {
    for (let seed = 1; seed <= 4; seed++) {
      const w = new War({ seed });
      const tank = w.place(0, "mbt", -1800, OPEN_Z);
      const r1 = w.place(1, "rifle", 1800, OPEN_Z);
      const r2 = w.place(1, "rifle", 1800, OPEN_Z + 800);
      run(w, 1500);
      assert.equal(alive(w, tank.id), 1);
      // rifles barely scratch it; it takes a heavy toll of them
      assert.ok(w.ent(tank.members[0])!.hp > 1300, `seed ${seed}`);
      assert.ok(alive(w, r1.id) + alive(w, r2.id) <= 13, `seed ${seed}`);
    }
  });

  it("rockets hurt tanks far more than rifles do", () => {
    let rifle = 0;
    let rockets = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const a = duel("rifle", "mbt", seed, 3500, undefined, 200);
      rifle += 1600 - hpOf(a.w, a.B.id);
      const b = duel("at", "mbt", seed, 3500, undefined, 200);
      rockets += 1600 - hpOf(b.w, b.B.id);
    }
    assert.ok(rockets > rifle * 10, `rockets ${rockets} rifles ${rifle}`);
  });

  it("a tank's rear is weaker than its front", () => {
    let front = 0;
    let rear = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const f = duel("at", "mbt", seed, 3200, -Math.PI / 2, 120); // facing the rockets
      front += 1600 - hpOf(f.w, f.B.id);
      const r = duel("at", "mbt", seed, 3200, Math.PI / 2, 120); // facing away
      rear += 1600 - hpOf(r.w, r.B.id);
    }
    assert.ok(rear > front * 1.8, `rear ${rear} front ${front}`);
  });

  it("anti-armour teams of the same cost can stop a tank", () => {
    let tankDead = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const w = new War({ seed });
      const tank = w.place(1, "mbt", 1800, OPEN_Z);
      w.place(0, "at", -1800, OPEN_Z - 600);
      w.place(0, "at", -1800, OPEN_Z + 600);
      run(w, 1500);
      if (alive(w, tank.id) === 0) tankDead++;
    }
    assert.ok(tankDead >= 3, `tank destroyed in ${tankDead}/6`);
  });

  it("infantry in a forest lose fewer men than infantry in the open", () => {
    let wood = 0;
    let open = 0;
    for (let seed = 1; seed <= 6; seed++)
      for (const side of [0, 1] as Side[]) {
        const other: Side = side === 0 ? 1 : 0;
        const w = new War({ seed });
        const inWood = w.place(side, "rifle", sideX(side, -5200), -3400);
        const inOpen = w.place(other, "rifle", sideX(side, -2900), -3400);
        run(w, 400);
        wood += alive(w, inWood.id);
        open += alive(w, inOpen.id);
      }
    assert.ok(wood > open, `forest ${wood} open ${open}`);
  });

  it("infantry hidden in a forest can only be seen from close by", () => {
    const w = new War();
    const hid = w.place(1, "rifle", -5200, -3400);
    w.place(0, "rifle", -5200 + 4000, -3400);
    const e = w.ent(hid.members[0])!;
    assert.equal(w.spotted(0, e), false);
    const w2 = new War();
    const hid2 = w2.place(1, "rifle", -5200, -3400);
    w2.place(0, "rifle", -5200 + 2000, -3400);
    assert.equal(w2.spotted(0, w2.ent(hid2.members[0])!), true);
  });

  it("houses block line of sight", () => {
    const w = new War();
    const t = w.place(1, "light", 3000, 900);
    w.place(0, "light", 600, 900); // the house at (1400, 900) is between them
    // light tank sight 6500, so only the house can hide it
    assert.equal(w.spotted(0, w.ent(t.members[0])!), false);
  });

  it("suppression pins infantry and slows them down", () => {
    const w = new War();
    const s = w.place(0, "rifle", -1500, OPEN_Z);
    w.place(1, "light", 2500, OPEN_Z);
    run(w, 80);
    const maxSup = Math.max(...s.members.map((id) => w.ent(id)!.sup));
    assert.ok(maxSup > 0.3, `suppression ${maxSup}`);
  });

  it("vehicles run out of ammunition, and rearm at home", () => {
    const w = new War();
    const s = w.place(0, "light", -6000, OPEN_Z);
    const e = w.ent(s.members[0])!;
    e.ammo = 0;
    w.place(1, "rifle", -2500, OPEN_Z);
    const shots = run(w, 100).filter((ev) => ev.e === "shot" && ev.from === e.id);
    assert.equal(shots.length, 0, "no ammunition, no shots");
    one(w, 0, { c: "order", squads: [s.id], o: { t: "return" } });
    run(w, 400);
    assert.ok(e.ammo > 0, "restocked at its base");
  });

  it("damaged vehicles are repaired at home while the depot stands, not without it", () => {
    const w = new War();
    const s = w.place(0, "mbt", -10000, 0);
    const e = w.ent(s.members[0])!;
    e.hp = 500;
    run(w, 50);
    assert.ok(e.hp > 600);
    w.structure(0, "depot")!.alive = false;
    const hp = e.hp;
    run(w, 50);
    assert.equal(e.hp, hp);
  });

  it("damaged infantry squads are brought back to strength at home (for funds)", () => {
    const w = new War();
    const s = w.place(0, "rifle", -10000, 0);
    for (const id of s.members.slice(0, 4)) w.ent(id)!.alive = false;
    const f = w.cmd[0].funds;
    run(w, 100);
    assert.equal(alive(w, s.id), 10);
    const each = Math.ceil(KINDS.rifle.cost / KINDS.rifle.size);
    assert.ok(Math.abs(w.cmd[0].funds - (f + 100 * BASE_INCOME - 4 * each)) < 1e-6);
  });

  it("everyone fires in the same instant: neither side gets a first shot from being first in the list", () => {
    // two identical tanks face to face, placed in both orders: the outcome mirrors exactly
    const res = [0, 1].map((first) => {
      const w = new War({ seed: 5 });
      const a = first === 0 ? w.place(0, "mbt", -2000, OPEN_Z) : w.place(1, "mbt", 2000, OPEN_Z);
      const b = first === 0 ? w.place(1, "mbt", 2000, OPEN_Z) : w.place(0, "mbt", -2000, OPEN_Z);
      run(w, 1);
      return [a, b].map((s) => w.ent(s.members[0])!.hp);
    });
    // Fair = identical: both tanks end the first tick with the same hp, whichever was listed first.
    // (They may already have exchanged a hit on that tick; what matters is that neither got one alone.)
    assert.equal(res[0][0], res[0][1], "same hp after the first tick");
    assert.deepEqual(res[0], res[1], "listing order changes nothing");
  });
});

describe("war: artillery", () => {
  // far enough back that no enemy building is in range (17,000 cm): only units it is told about
  const GUN_X = -9000;
  const GUN_Z = -7000;
  const shellsFrom = (ev: WarEvent[], id: number) => ev.filter((e) => e.e === "shell" && e.from === id) as Extract<WarEvent, { e: "shell" }>[];

  it("can't fire at what nobody on its side can see", () => {
    const w = new War();
    const g = w.place(0, "arty", GUN_X, GUN_Z);
    w.place(1, "rifle", 2000, OPEN_Z);
    assert.equal(shellsFrom(run(w, 300), g.members[0]).length, 0);
  });

  it("fires once a spotter sees the target, and the shell lands later", () => {
    const w = new War();
    const g = w.place(0, "arty", GUN_X, GUN_Z);
    w.place(1, "rifle", 2000, OPEN_Z);
    w.place(0, "light", -2500, OPEN_Z); // sight 6500
    const shells = shellsFrom(run(w, 300), g.members[0]);
    assert.ok(shells.length > 0);
    for (const s of shells) assert.ok(s.land > 0);
  });

  it("has to be set up: no firing on the move", () => {
    const w = new War();
    const g = w.place(0, "arty", GUN_X, GUN_Z);
    w.place(1, "rifle", 2000, OPEN_Z);
    w.place(0, "light", -2500, OPEN_Z);
    const ev: WarEvent[] = [];
    one(w, 0, { c: "order", squads: [g.id], o: { t: "move", x: GUN_X + 7000, z: GUN_Z } }); // a long drive
    for (let i = 0; i < 200; i++) {
      w.step(NONE);
      if (i >= 20) ev.push(...w.events); // a placed gun starts out set up: count from once it is on the move
    }
    assert.equal(shellsFrom(ev, g.members[0]).length, 0);
  });

  it("respects its minimum range", () => {
    const w = new War();
    const g = w.place(0, "arty", -4000, OPEN_Z);
    w.place(1, "rifle", -1500, OPEN_Z); // 2,500 cm away, inside 3,500
    one(w, 0, { c: "order", squads: [g.id], o: { t: "fireAt", x: -2000, z: OPEN_Z } });
    assert.equal(shellsFrom(run(w, 300), g.members[0]).length, 0);
  });

  it("only guns can fire at a position, and they run out of shells", () => {
    const w = new War({ ticks: LONG });
    const g = w.place(0, "arty", GUN_X, GUN_Z);
    one(w, 0, { c: "order", squads: [g.id], o: { t: "fireAt", x: 0, z: OPEN_Z } });
    const n = shellsFrom(run(w, 2600), g.members[0]).length;
    assert.equal(n, KINDS.arty.weapon.ammo);
    assert.equal(w.ent(g.members[0])!.ammo, 0);
  });

  it("shells hurt the enemy around the blast", () => {
    const w = new War({ seed: 3 });
    const g = w.place(0, "arty", GUN_X, GUN_Z);
    const target = w.place(1, "rifle", 0, OPEN_Z);
    one(w, 0, { c: "order", squads: [g.id], o: { t: "fireAt", x: 0, z: OPEN_Z } });
    run(w, 900);
    assert.ok(hpOf(w, target.id) < 1000 * 0.7);
  });

  it("and never your own side (no friendly fire in this stage)", () => {
    const w = new War({ seed: 3 });
    const g = w.place(0, "arty", GUN_X, GUN_Z);
    const friend = w.place(0, "rifle", 0, OPEN_Z);
    one(w, 0, { c: "order", squads: [g.id], o: { t: "fireAt", x: 0, z: OPEN_Z } });
    assert.ok(shellsFrom(run(w, 900), g.members[0]).length > 5);
    assert.equal(hpOf(w, friend.id), 1000);
  });

  it("can be moved even with a target in sight", () => {
    const w = new War();
    const g = w.place(0, "arty", GUN_X, GUN_Z);
    w.place(1, "rifle", 2000, OPEN_Z);
    w.place(0, "light", -2500, OPEN_Z);
    run(w, 60);
    one(w, 0, { c: "order", squads: [g.id], o: { t: "move", x: GUN_X + 3000, z: GUN_Z } });
    run(w, 200);
    assert.ok(w.centroid(g)[0] > GUN_X + 2000);
  });
});

describe("war: orders", () => {
  it("move: goes there, then holds", () => {
    const w = new War();
    const s = w.place(0, "rifle", -6000, OPEN_Z);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "move", x: -3000, z: OPEN_Z } });
    run(w, 200);
    const [x, z] = w.centroid(s);
    assert.ok(Math.hypot(x + 3000, z - OPEN_Z) < 700, `${x},${z}`);
    assert.equal(s.order.t, "hold");
  });

  it("hold: stays put and fights from there", () => {
    const w = new War();
    const s = w.place(0, "rifle", -2000, OPEN_Z);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "hold" } });
    const foe = w.place(1, "rifle", 1800, OPEN_Z);
    const [x0, z0] = w.centroid(s);
    const ev = run(w, 300);
    const [x1, z1] = w.centroid(s);
    assert.ok(Math.hypot(x1 - x0, z1 - z0) < 300);
    assert.ok(ev.some((e) => e.e === "shot" && s.members.includes(e.from)));
    assert.ok(alive(w, foe.id) < 10 || alive(w, s.id) < 10);
  });

  it("retreat: runs home and does not shoot back", () => {
    const w = new War();
    const s = w.place(0, "rifle", -1500, OPEN_Z);
    w.place(1, "light", 2000, OPEN_Z);
    run(w, 20);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "retreat" } });
    const ev = run(w, 300);
    assert.equal(ev.filter((e) => e.e === "shot" && s.members.includes(e.from)).length, 0);
    assert.ok(w.centroid(s)[0] < -6000);
  });

  it("return: goes home and then defends it", () => {
    const w = new War();
    const s = w.place(0, "light", 0, OPEN_Z);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "return" } });
    run(w, 400);
    assert.equal(s.order.t, "defend");
    assert.ok(w.centroid(s)[0] < -8000);
  });

  it("attack-move: stops to fight on the way", () => {
    const w = new War();
    const s = w.place(0, "rifle", -5000, OPEN_Z);
    w.place(1, "rifle", -500, OPEN_Z);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "attackMove", x: 6000, z: OPEN_Z } });
    const ev = run(w, 300);
    assert.ok(ev.some((e) => e.e === "shot" && s.members.includes(e.from)));
    assert.ok(w.centroid(s)[0] < 0, "didn't walk past");
  });

  it("attack: closes on a target out of range and destroys it", () => {
    const w = new War();
    const s = w.place(0, "mbt", -6000, OPEN_Z);
    const t = w.place(1, "light", 2000, OPEN_Z);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "attack", target: t.members[0] } });
    run(w, 900);
    assert.equal(alive(w, t.id), 0);
  });

  it("patrol: goes back and forth", () => {
    const w = new War();
    const s = w.place(0, "light", -6000, OPEN_Z);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "patrol", x: -2000, z: OPEN_Z } });
    let legs = 0;
    let last = 0;
    run(w, 900, () => {
      const o = s.order as { t: string; leg?: number };
      if (o.t === "patrol" && o.leg !== last) {
        legs++;
        last = o.leg!;
      }
    });
    assert.ok(legs >= 2, `legs ${legs}`);
  });

  it("follow: keeps behind the squad it follows", () => {
    const w = new War();
    const lead = w.place(0, "light", -6000, OPEN_Z);
    const f = w.place(0, "rifle", -7000, OPEN_Z - 2000);
    one(w, 0, { c: "order", squads: [f.id], o: { t: "follow", squad: lead.id } });
    one(w, 0, { c: "order", squads: [lead.id], o: { t: "move", x: -2000, z: OPEN_Z } });
    run(w, 400);
    const [lx, lz] = w.centroid(lead);
    const [fx, fz] = w.centroid(f);
    assert.ok(Math.hypot(lx - fx, lz - fz) < 1800, `${Math.hypot(lx - fx, lz - fz)}`);
  });

  it("regroup: squads meet in the middle", () => {
    const w = new War();
    const a = w.place(0, "rifle", -6000, OPEN_Z - 2000);
    const b = w.place(0, "rifle", -6000, OPEN_Z + 2500);
    one(w, 0, { c: "order", squads: [a.id, b.id], o: { t: "regroup" } });
    run(w, 300);
    const d = Math.hypot(w.centroid(a)[0] - w.centroid(b)[0], w.centroid(a)[1] - w.centroid(b)[1]);
    assert.ok(d < 2700, `${d}`); // side by side, from 45 m apart
  });

  it("defend: sees off anyone who comes near, without chasing far", () => {
    const w = new War();
    const s = w.place(0, "light", -3000, OPEN_Z);
    one(w, 0, { c: "order", squads: [s.id], o: { t: "defend", x: -3000, z: OPEN_Z } });
    const foe = w.place(1, "rifle", -1000, OPEN_Z);
    run(w, 600);
    assert.ok(alive(w, foe.id) < 10);
    assert.ok(Math.hypot(w.centroid(s)[0] + 3000, w.centroid(s)[1] - OPEN_Z) < 3500);
  });

  it("a group order forms the squads up in a line, not a pile", () => {
    const w = new War();
    const list = [0, 1, 2, 3].map((i) => w.place(0, "rifle", -8000, -3000 + i * 1500));
    one(w, 0, { c: "order", squads: list.map((s) => s.id), o: { t: "move", x: 0, z: 0 } });
    const goals = list.map((s) => [s.goalX, s.goalZ]);
    for (let i = 0; i < goals.length; i++)
      for (let j = i + 1; j < goals.length; j++) assert.ok(Math.hypot(goals[i][0] - goals[j][0], goals[i][1] - goals[j][1]) > 1000);
    assert.ok(Math.max(...goals.map((g) => Math.abs(g[1]))) <= 3000, "no wider than 60 m");
  });
});

describe("war: victory", () => {
  it("destroying the enemy HQ wins", () => {
    const w = new War();
    const hq = w.structure(1, "hq")!;
    const tanks = [0, 1, 2, 3].map((i) => w.place(0, "mbt", 7000, -2000 + i * 1300));
    one(w, 0, { c: "order", squads: tanks.map((t) => t.id), o: { t: "attack", target: hq.id } });
    run(w, 3000);
    assert.equal(w.phase, "over");
    assert.equal(w.result!.reason, "hq");
    assert.equal(w.result!.winner, 0);
    assert.ok(w.cmd[0].structDmg >= STRUCTS.hq.hp - 1);
  });

  it("losing the barracks, depot and bunkers is not defeat: only the HQ is", () => {
    const w = new War();
    for (const k of ["barracks", "depot", "bunker"] as const) for (const e of w.ents) if (e.side === 1 && e.kind === k) e.alive = false;
    run(w, 10);
    assert.equal(w.phase, "fight");
  });

  it("both HQs lost in the same tick is a draw", () => {
    const w = new War();
    w.structure(0, "hq")!.alive = false;
    w.structure(1, "hq")!.alive = false;
    w.step(NONE);
    assert.deepEqual([w.result!.winner, w.result!.reason], [-1, "hq"]);
  });

  it("surrender: the other side wins; both at once is a draw", () => {
    const w = new War();
    w.step([[], [{ c: "surrender" }]]);
    assert.deepEqual([w.result!.winner, w.result!.reason], [0, "surrender"]);
    const w2 = new War();
    w2.step([[{ c: "surrender" }], [{ c: "surrender" }]]);
    assert.equal(w2.result!.winner, -1);
  });

  it("on time, the higher score wins; equal is a draw", () => {
    const w = new War({ ticks: 50 });
    run(w, 100);
    assert.equal(w.tick, 50);
    assert.deepEqual([w.result!.winner, w.result!.reason], [-1, "time"]);
    const w2 = new War({ ticks: 250 });
    w2.place(0, "rifle", 0, 0); // takes the centre point
    run(w2, 300);
    assert.deepEqual([w2.result!.winner, w2.result!.reason], [0, "time"]);
    assert.ok(w2.result!.score[0] > w2.result!.score[1]);
  });
});

describe("war: determinism", () => {
  it("the same seed and the same commands give the same game", () => {
    const a = aiGame("medium", "hard", 11, undefined, 2500).w.hash();
    const b = aiGame("medium", "hard", 11, undefined, 2500).w.hash();
    const c = aiGame("medium", "hard", 12, undefined, 2500).w.hash();
    assert.equal(a, b);
    assert.notEqual(a, c);
  });
});

describe("war: the computer commander plays by the same rules", () => {
  it("never breaks a limit, never goes into debt, and only asks for what the rules allow", () => {
    const why = new Map<string, number>();
    const built = new Map<UnitKind, number>();
    for (const [a, b, seed] of [["hard", "medium", 21], ["perfect", "easy", 22]] as const) {
      const { w } = aiGame(a, b, seed, (w) => {
        for (const side of [0, 1] as Side[]) {
          assert.ok(within(w.usage(side)), `over a limit at ${w.tick}: ${JSON.stringify(w.usage(side))}`);
          assert.ok(w.cmd[side].funds >= -1e-6, "in debt");
        }
        for (const e of w.events) {
          if (e.e === "reject") why.set(e.why, (why.get(e.why) ?? 0) + 1);
          if (e.e === "spawn") built.set(e.kind, (built.get(e.kind) ?? 0) + 1);
        }
      });
      assert.ok(w.result, "the game ends");
    }
    // the only refusals are the ones a person gets for asking at the wrong moment
    for (const k of why.keys()) assert.ok(["supply limit", "vehicle limit", "infantry limit", "artillery limit", "not enough funds"].includes(k), k);
    // it uses the whole army
    for (const k of UNIT_KINDS) assert.ok((built.get(k) ?? 0) > 0, `never built ${k}`);
  });

  it("takes the capture points and fields a full-size army", () => {
    // real 2-minute matches: evenly matched commanders contest the points; a stronger one takes them
    let captured = 0;
    for (const [a, b, seed] of [["hard", "hard", 31], ["easy", "hard", 9], ["hard", "medium", 12], ["medium", "easy", 3]] as const) {
      const { w } = aiGame(a, b, seed);
      if (w.points.some((p) => p.owner !== -1)) captured++;
      const u = [w.usage(0), w.usage(1)];
      assert.ok(u[0].supply > 500 && u[1].supply > 500, JSON.stringify(u));
    }
    assert.ok(captured >= 2, `points taken in ${captured}/4 matches`);
  });

  it("defends its base against a raid", () => {
    const w = new War({ seed: 41, ticks: LONG });
    const ai = new WarAI(1, "medium", 41);
    for (let i = 0; i < 450; i++) w.step([[], ai.think(w)]); // 45 s in: its army is out in the field
    // a raid on its depot from behind its lines
    const raid = [w.place(0, "light", 9000, 6500), w.place(0, "light", 10000, 6500)];
    const raiders = raid.flatMap((s) => s.members);
    w.command(0, { c: "order", squads: raid.map((s) => s.id), o: { t: "attack", target: w.structure(1, "depot")!.id } });
    let defending = false;
    for (let i = 0; i < 900 && raiders.some((id) => w.ent(id)!.alive); i++) {
      w.step([[], ai.think(w)]);
      if (/defending its base/i.test(ai.intent)) defending = true;
    }
    assert.ok(defending, "noticed the raid");
    assert.ok(raiders.every((id) => !w.ent(id)!.alive), "and destroyed it");
    assert.ok(w.structure(1, "depot"), "the depot survived");
  });

  it("sends damaged vehicles home for repair", () => {
    const w = new War({ seed: 51 });
    const ai = new WarAI(1, "hard", 51);
    const s = w.place(1, "mbt", 0, OPEN_Z);
    w.ent(s.members[0])!.hp = 300;
    for (let i = 0; i < 40; i++) w.step([[], ai.think(w)]);
    assert.ok(["retreat", "return", "move"].includes(s.order.t), s.order.t);
    assert.ok(s.goalX > 7000, `heading home: ${s.goalX}`);
  });

  it("decides from the same information and on the same ticks for both sides", () => {
    const w = new War({ seed: 61 });
    const a = new WarAI(0, "medium", 5);
    const b = new WarAI(1, "medium", 5);
    const c0 = a.think(w);
    const c1 = b.think(w);
    // the first decision is the mirror image
    assert.deepEqual(c0.map((c) => c.c + ("kind" in c ? c.kind : "")), c1.map((c) => c.c + ("kind" in c ? c.kind : "")));
  });

  it("a scripted human against the computer: full loop to a legitimate result", () => {
    // a simple fixed plan through the same commands a person sends: build a mixed army, take the centre, push the HQ
    const w = new War({ seed: 71 });
    const ai = new WarAI(1, "easy", 71);
    const plan: UnitKind[] = ["rifle", "light", "rifle", "at", "mbt", "rifle", "arty", "mbt", "at", "light"];
    let n = 0;
    const refused = new Map<string, number>();
    const seen = new Set<string>();
    while (w.phase === "fight") {
      const mine: unknown[] = [];
      if (w.tick % 20 === 0) {
        const k = plan[n % plan.length];
        if (w.canBuild(0, k) === null) {
          mine.push({ c: "build", kind: k });
          n++;
        }
        const army = w.squadsOf(0).filter((s) => s.kind !== "arty");
        const guns = w.squadsOf(0).filter((s) => s.kind === "arty");
        const hq = w.structure(1, "hq")!;
        if (army.length >= 8) {
          mine.push({ c: "order", squads: army.map((s) => s.id), o: w.tick % 600 < 300 ? { t: "attackMove", x: hq.x, z: hq.z } : { t: "attack", target: hq.id } });
          seen.add("attack");
        } else if (army.length) mine.push({ c: "order", squads: army.map((s) => s.id), o: { t: "attackMove", x: 0, z: 0 } });
        if (guns.length && w.tick % 200 === 0) {
          mine.push({ c: "order", squads: guns.map((s) => s.id), o: { t: "move", x: -5000, z: 0 } });
          seen.add("arty");
        }
      }
      w.step([mine, ai.think(w)]);
      for (const e of w.events) if (e.e === "reject" && e.side === 0) refused.set(e.why, (refused.get(e.why) ?? 0) + 1);
    }
    assert.ok(w.result);
    assert.ok(["hq", "time"].includes(w.result!.reason));
    assert.ok(seen.has("attack") && seen.has("arty"));
    assert.deepEqual([...refused.keys()], []);
    assert.ok(w.cmd[0].destroyed > 0 && w.cmd[1].destroyed > 0, "both sides fought");
  });
});

describe("war: fairness", () => {
  it("with the same luck on both sides, a game between equal commanders stays an exact mirror image", () => {
    // any rule that favours one seat (who acts first, who is shoved, which way round a house) breaks the mirror
    for (const [level, seed] of [["medium", 1], ["hard", 2], ["perfect", 3], ["easy", 4]] as const) {
      const w = new War({ seed, mirrorLuck: true });
      const ai = [new WarAI(0, level, 1), new WarAI(1, level, 1)];
      while (w.phase === "fight" && w.tick < 3000) {
        w.step([ai[0].think(w), ai[1].think(w)]);
        const a = w.ents.filter((e) => e.side === 0);
        const b = w.ents.filter((e) => e.side === 1);
        assert.equal(a.length, b.length, `${level}: unit count at ${w.tick}`);
        for (let i = 0; i < a.length; i++) {
          const p = a[i];
          const q = b[i];
          assert.ok(p.x === -q.x && p.z === q.z && p.hp === q.hp && p.alive === q.alive, `${level}: ${p.kind} #${i} differs at tick ${w.tick}`);
        }
        assert.equal(w.cmd[0].funds, w.cmd[1].funds);
      }
      assert.ok(w.ents.some((e) => !e.alive), `${level}: there was fighting`);
    }
  });

  it("equal commanders win about equally from either side", () => {
    // the bigger runs are in the Stage 3a report; this keeps a guard on it
    const wins = [0, 0, 0];
    for (let g = 0; g < 8; g++) {
      const { w } = aiGame("medium", "medium", 500 + g);
      wins[w.result!.winner === -1 ? 2 : w.result!.winner]++;
    }
    assert.ok(wins[0] <= 7 && wins[1] <= 7, `side 0 ${wins[0]}, side 1 ${wins[1]}`);
  });

  it("a stronger level beats a weaker one", () => {
    let hard = 0;
    for (let g = 0; g < 4; g++) {
      const side: Side = (g % 2) as Side;
      const w = new War({ seed: 600 + g });
      const ai = [new WarAI(0, side === 0 ? "hard" : "easy", g), new WarAI(1, side === 1 ? "hard" : "easy", g + 50)];
      while (w.phase === "fight") w.step([ai[0].think(w), ai[1].think(w)]);
      if (w.result!.winner === side) hard++;
    }
    assert.ok(hard >= 3, `hard won ${hard}/4`);
  });
});

describe("war: 2-minute pacing", () => {
  it("a match is over by 2 minutes, with real fighting and full armies before the whistle", () => {
    for (const [a, b, seed] of [["hard", "hard", 31], ["medium", "medium", 5]] as const) {
      let firstLoss = -1;
      const { w } = aiGame(a, b, seed, (w) => {
        if (firstLoss < 0 && w.ents.some((e) => !e.alive && e.cls !== "struct")) firstLoss = w.tick;
      });
      assert.equal(w.phase, "over");
      assert.ok(w.tick <= 2 * 60 * WAR_HZ, `ended at tick ${w.tick}`);
      assert.ok(firstLoss > 0 && firstLoss < 60 * WAR_HZ, `first loss at ${firstLoss}`);
      assert.ok(w.usage(0).supply > 500 && w.usage(1).supply > 500);
    }
  });
});
