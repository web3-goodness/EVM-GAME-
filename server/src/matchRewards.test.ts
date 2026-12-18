import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Store, type User } from "./store.ts";
import { DEFAULT_MATCH_REWARDS as R, decideStakes, MatchSettler, matchRewardRules, type MatchEnd, type MatchSettlerChain } from "./matchRewards.ts";

function setup() {
  const store = new Store(":memory:");
  const mk = (n: string) => {
    const u = store.createUser({ email: `${n}@x.test`, username: n, passwordHash: "x" });
    return store.setWallet(u.id, `0x${n.padEnd(40, "0").slice(0, 40).replace(/[^0-9a-f]/g, "1")}`);
  };
  const a = mk("alice");
  const b = mk("bob");
  return { store, a, b };
}
const end = (users: [User, User], o: Partial<MatchEnd> = {}): MatchEnd => ({
  mode: "war",
  matchId: "m1",
  users,
  winner: 0,
  walkover: false,
  fought: 120,
  complete: true,
  ...o,
});

describe("1v1 stakes: who gains and loses what", () => {
  it("a completed match: the winner gains, the loser loses (smaller), recorded once", () => {
    const { store, a, b } = setup();
    const [w, l] = decideStakes(store, R, end([a, b]));
    assert.equal(w.status, "pending");
    assert.deepEqual(w.resources, R.win.resources);
    assert.equal(w.gems, R.win.gems);
    assert.equal(l.status, "pending");
    assert.deepEqual(l.resources, R.loss.resources);
    for (let i = 0; i < 3; i++) assert.ok(R.loss.resources[i] < R.win.resources[i], "losing costs less than winning pays");
    assert.equal(store.pendingSettlements().length, 1);
    // the same match again (a retry, a replayed message): nothing new
    const again = decideStakes(store, R, end([a, b]));
    assert.equal(again[0].status, "none");
    assert.equal(store.pendingSettlements().length, 1);
  });

  it("draws, unfinished matches and early walkovers move nothing", () => {
    const { store, a, b } = setup();
    assert.equal(decideStakes(store, R, end([a, b], { matchId: "d", winner: -1 }))[0].status, "none");
    assert.equal(decideStakes(store, R, end([a, b], { matchId: "u", complete: false }))[0].status, "none");
    const early = decideStakes(store, R, end([a, b], { matchId: "e", walkover: true, fought: R.minSeconds.war - 1 }));
    assert.equal(early[0].status, "none");
    assert.match(early[0].note!, /left early/);
    assert.equal(store.pendingSettlements().length, 0);
    // a surrender / disconnect after a real fight does count
    assert.equal(decideStakes(store, R, end([a, b], { matchId: "late", walkover: true, fought: R.minSeconds.war + 1 }))[0].status, "pending");
  });

  it("hosted test mode reports unavailable rewards without creating pending settlements", () => {
    const { store, a, b } = setup();
    const stakes = decideStakes(store, R, end([a, b]), 1234, false);
    assert.equal(stakes[0].status, "none");
    assert.equal(stakes[0].outcome, "win");
    assert.equal(stakes[1].status, "none");
    assert.equal(stakes[1].outcome, "loss");
    assert.match(stakes[0].note!, /unavailable on this hosted test server/);
    assert.equal(store.pendingSettlements().length, 0);
    assert.equal(store.settlement("m1"), undefined);
  });

  it("bought gems are never at stake: a loser only risks gems won in matches", () => {
    const { store, a, b } = setup();
    const [, l] = decideStakes(store, R, end([a, b]));
    assert.equal(l.gems, 0, "bob has won nothing yet");
    assert.match(l.note!, /bought gems are never at stake/);
    // bob wins a settled match: those gems can now be lost
    decideStakes(store, R, end([b, a], { matchId: "m2" }));
    store.markSettlement("m2", "settled", { won: [60, 60, 40], lost: [30, 30, 20], wonGems: 10, lostGems: 0, tx: "0x" });
    assert.equal(store.matchGemsAtStake(b.id), 10);
    assert.equal(decideStakes(store, R, end([a, b], { matchId: "m3" }))[1].gems, R.loss.gems);
  });

  it("repeat matches between the same two players stop paying (no win trading)", () => {
    const { store, a, b } = setup();
    for (let i = 0; i < R.pairDailyLimit; i++) assert.equal(decideStakes(store, R, end([a, b], { matchId: `p${i}`, winner: (i % 2) as 0 | 1 }))[0].outcome !== "draw", true);
    const capped = decideStakes(store, R, end([a, b], { matchId: "p-extra" }));
    assert.equal(capped[0].status, "none");
    assert.match(capped[0].note!, /a lot today/);
  });

  it("rules are configurable", () => {
    const r = matchRewardRules({ MATCH_REWARDS_JSON: JSON.stringify({ win: { resources: [10, 10, 10] }, pairDailyLimit: 1 }) });
    assert.deepEqual(r.win.resources, [10, 10, 10]);
    assert.equal(r.win.gems, R.win.gems);
    assert.equal(r.pairDailyLimit, 1);
  });
});

describe("1v1 stakes: settling", () => {
  it("settles pending rows once, stores what actually moved, and tells both players", async () => {
    const { store, a, b } = setup();
    decideStakes(store, R, end([a, b]));
    const calls: string[] = [];
    const chain: MatchSettlerChain = {
      settler: "0x0000000000000000000000000000000000000001",
      colonyOf: async () => 1n,
      settle: async (s) => {
        calls.push(s.matchId);
        return { won: [60, 60, 40], lost: [30, 30, 12], wonGems: 10, lostGems: 0, tx: "0xabc" };
      },
    };
    const told: string[] = [];
    const settler = new MatchSettler(store, chain, (u, m) => told.push(`${u === a.id ? "a" : "b"}:${m.outcome}:${m.resources[2]}`));
    await settler.run();
    await settler.run();
    assert.deepEqual(calls, ["m1"], "sent to the chain once");
    assert.equal(store.settlement("m1")!.status, "settled");
    assert.deepEqual(store.settlement("m1")!.actual!.lost, [30, 30, 12]);
    assert.deepEqual(told.sort(), ["a:win:40", "b:loss:12"]);
  });

  it("chain trouble: stays pending and is retried", async () => {
    const { store, a, b } = setup();
    decideStakes(store, R, end([a, b]));
    let fail = true;
    const chain: MatchSettlerChain = {
      settler: "0x0000000000000000000000000000000000000001",
      colonyOf: async () => 0n,
      settle: async () => {
        if (fail) throw new Error("rpc down");
        return { won: [0, 0, 0], lost: [0, 0, 0], wonGems: 10, lostGems: 0, tx: "0x1" };
      },
    };
    const settler = new MatchSettler(store, chain);
    await settler.run();
    assert.equal(store.settlement("m1")!.status, "pending");
    fail = false;
    await settler.run();
    assert.equal(store.settlement("m1")!.status, "settled");
  });
});
