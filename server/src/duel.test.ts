import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import type { Address } from "viem";
import { WebSocket } from "ws";
import { DuelService } from "./duel.ts";
import type { GemMinter } from "./minter.ts";
import { Store } from "./store.ts";
import { badgeOf, matchRating, searchWindow } from "../../web/src/game/duelRank.ts";

function fakeMinter() {
  const orders = new Set<string>();
  const balances = new Map<string, bigint>();
  const m: GemMinter & { calls: number } = {
    chainId: 31337,
    calls: 0,
    async mint(to: Address, gems: number, ref: string) {
      m.calls++;
      if (orders.has(ref)) return false;
      orders.add(ref);
      balances.set(to, (balances.get(to) ?? 0n) + BigInt(gems));
      return true;
    },
    async balanceOf(a: Address) {
      return balances.get(a) ?? 0n;
    },
  };
  return m;
}

const WALLETS = ["0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", "0x90F79bf6EB2c4f870365E785982E1f101E93b906"];

function player(store: Store, name: string, i: number) {
  const u = store.createUser({ email: `${name}@example.com`, username: name, passwordHash: "x" });
  store.verifyEmailToken(u.id, "000000"); // no token: stays unverified unless we set it below
  store.createEmailToken(u.id, "123456");
  store.verifyEmailToken(u.id, "123456");
  store.setWallet(u.id, WALLETS[i]);
  const token = `tok-${name}`;
  store.createSession(u.id, token);
  return { id: u.id, token, wallet: WALLETS[i] as Address };
}

/** A test client: a real WebSocket connection, like a separate browser. */
class Bot {
  ws: WebSocket;
  msgs: Record<string, unknown>[] = [];
  private waiters: { pred: (m: Record<string, unknown>) => boolean; res: (m: Record<string, unknown>) => void }[] = [];
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("message", (d) => {
      const m = JSON.parse(String(d));
      this.msgs.push(m);
      this.waiters = this.waiters.filter((w) => (w.pred(m) ? (w.res(m), false) : true));
    });
  }
  open() {
    return new Promise((r) => this.ws.once("open", r));
  }
  send(m: unknown) {
    this.ws.send(JSON.stringify(m));
  }
  wait(t: string, pred: (m: Record<string, unknown>) => boolean = () => true, ms = 20000) {
    const hit = this.msgs.find((m) => m.t === t && pred(m));
    if (hit) return Promise.resolve(hit);
    return new Promise<Record<string, unknown>>((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`timed out waiting for ${t}`)), ms);
      this.waiters.push({ pred: (m) => m.t === t && pred(m), res: (m) => (clearTimeout(timer), res(m)) });
    });
  }
  close() {
    this.ws.close();
  }
}

describe("champion duel service", () => {
  const store = new Store();
  const minter = fakeMinter();
  const http = createServer();
  const svc = new DuelService({ store, minter, tickMs: 2, log: () => undefined }).attach(http);
  let url = "";
  const a = player(store, "alice", 0);
  const b = player(store, "bruno", 1);
  const c = player(store, "carla", 2);

  after(() => {
    svc.close();
    http.close();
    store.close();
  });

  it("pairs exactly two players and the server decides the fight", async () => {
    await new Promise<void>((r) => http.listen(0, r));
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/ws/duel`;
    const A = new Bot(url);
    const B = new Bot(url);
    await Promise.all([A.open(), B.open()]);

    A.send({ t: "queue", main: "sword" });
    assert.equal((await A.wait("error")).code, "auth", "must sign in before queueing");

    A.send({ t: "hello", token: "forged" });
    assert.equal((await A.wait("error", (m) => m.code === "auth")).code, "auth");

    A.send({ t: "hello", token: a.token });
    B.send({ t: "hello", token: b.token });
    await Promise.all([A.wait("welcome"), B.wait("welcome")]);

    // The same player twice in the queue is never matched against themselves.
    A.send({ t: "queue", main: "sword" });
    A.send({ t: "queue", main: "sword" });
    await A.wait("queued");
    assert.equal(A.msgs.filter((m) => m.t === "match").length, 0);

    B.send({ t: "queue", main: "nuke" });
    const [ma, mb] = await Promise.all([A.wait("match"), B.wait("match")]);
    assert.equal(ma.id, mb.id);
    assert.equal(ma.you, 0);
    assert.equal(mb.you, 1);
    const players = ma.players as { username: string; arsenal: string[] }[];
    assert.deepEqual(players.map((p) => p.username), ["alice", "bruno"]);
    assert.equal(players[0].arsenal[0], "sword", "main weapon first");
    assert.equal(players[0].arsenal.length, 5, "every other weapon to switch to");
    assert.equal(players[1].arsenal[0], "sword", "an unknown weapon falls back to the sword");
    // The fight doesn't start until both arenas have loaded.
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(A.msgs.filter((m) => m.t === "s").length, 0, "no clock before both are ready");
    A.send({ t: "ready" });
    B.send({ t: "ready" });

    // A third player can't get into a running match: they just wait in the queue.
    const C = new Bot(url);
    await C.open();
    C.send({ t: "hello", token: c.token });
    await C.wait("welcome");
    C.send({ t: "queue", main: "hammer" });
    await C.wait("queued");

    // A client claiming victory, or sending junk, changes nothing.
    A.send({ t: "end", winner: 0 });
    A.send({ t: "in", mx: 99, mz: "x", hold: 9999, pick: 77, acts: ["light", "nuke", "light", "light", "light", "light"] });
    B.send("not json");

    // Alice walks in and attacks; Bruno stands still. The server runs the fight to a knockout.
    // She holds the attack button down (no repeated presses): the server keeps her swinging.
    let fighting = true;
    let seq = 0;
    const drive = (async () => {
      while (fighting) {
        const last = [...A.msgs].reverse().find((m) => m.t === "s") as { f: number[][] } | undefined;
        if (last) {
          const [ax, az] = last.f[0];
          const [bx, bz] = last.f[1];
          const d = Math.hypot(bx - ax, bz - az) || 1;
          A.send({ t: "in", seq: ++seq, mx: d > 1.6 ? (bx - ax) / d : 0, mz: d > 1.6 ? (bz - az) / d : 0, block: false, lock: true, hold: 1, acts: [] });
        }
        await new Promise((r) => setTimeout(r, 4));
      }
    })();
    const [ea, eb] = await Promise.all([A.wait("end", () => true, 60000), B.wait("end", () => true, 60000)]);
    fighting = false;
    await drive;

    const ra = ea.result as { winner: number; reason: string };
    assert.equal(ra.reason, "ko");
    assert.equal(ra.winner, 0);
    assert.equal((ea.rewards as { outcome: string }).outcome, "win");
    assert.equal((eb.rewards as { outcome: string }).outcome, "loss");
    assert.equal((ea.rewards as { gems: number }).gems, 15);

    // Every snapshot came from the server's own simulation; both players saw the same state (each is told which of
    // their own inputs has been used).
    const lastA = [...A.msgs].reverse().find((m) => m.t === "s") as { tick: number; ack: number };
    const sameB = B.msgs.find((m) => m.t === "s" && m.tick === lastA.tick) as { ack: number };
    assert.ok(lastA.ack > 0, "alice's inputs acknowledged");
    assert.equal(sameB.ack, 0, "bruno sent none");
    assert.deepEqual({ ...sameB, ack: 0 }, { ...lastA, ack: 0 });
    // The hidden rating moved: up for the winner, down for the loser.
    assert.ok(store.duelRating(a.id).mmr > 1000);
    assert.ok(store.duelRating(b.id).mmr < 1000);

    // Gems are minted on-chain once.
    await A.wait("gems");
    assert.equal(await minter.balanceOf(a.wallet), 15n);
    assert.equal(await minter.balanceOf(b.wallet), 0n);
    const pa = store.duelProfile(a.id);
    const pb = store.duelProfile(b.id);
    assert.equal(pa.wins, 1);
    assert.equal(pa.points, 30);
    assert.equal(pa.gemsEarned, 15);
    assert.equal(pb.losses, 1);
    assert.equal(pb.points, 0, "points never go below zero");
    assert.equal(pb.xp, 25);

    // Settling again (e.g. after a restart) mints nothing more.
    await svc.settleGems();
    assert.equal(await minter.balanceOf(a.wallet), 15n);

    A.close();
    B.close();
    C.close();
  });

  it("can't record the same match twice", () => {
    const m = { id: "dup-1", a: a.id, b: b.id, winner: a.id, reason: "ko", ticks: 900, aHp: 50, bHp: 0, startedAt: 1, endedAt: 2 };
    const r = [{ userId: a.id, outcome: "win" as const, points: 30, xp: 60, gems: 15, note: null }];
    assert.equal(store.recordDuel(m, r), true);
    assert.equal(store.recordDuel(m, r), false);
  });

  it("hosted test mode preserves duel progression but skips gem rewards and minting", async () => {
    const hostedHttp = createServer();
    const hostedService = new DuelService({ store, minter, gemRewardsEnabled: false, tickMs: 2, log: () => undefined }).attach(hostedHttp);
    await new Promise<void>((r) => hostedHttp.listen(0, r));
    const hostedUrl = `ws://127.0.0.1:${(hostedHttp.address() as AddressInfo).port}/ws/duel`;
    const d = player(store, "dora", 0);
    const e = player(store, "elena", 1);
    const A = new Bot(hostedUrl);
    const B = new Bot(hostedUrl);
    await Promise.all([A.open(), B.open()]);
    A.send({ t: "hello", token: d.token });
    B.send({ t: "hello", token: e.token });
    await Promise.all([A.wait("welcome"), B.wait("welcome")]);
    A.send({ t: "queue" });
    B.send({ t: "queue" });
    await Promise.all([A.wait("match"), B.wait("match")]);
    A.send({ t: "ready" });
    B.send({ t: "ready" });

    let fighting = true;
    let seq = 0;
    const drive = (async () => {
      while (fighting) {
        const last = [...A.msgs].reverse().find((m) => m.t === "s") as { f: number[][] } | undefined;
        if (last) {
          const [ax, az] = last.f[0];
          const [bx, bz] = last.f[1];
          const distance = Math.hypot(bx - ax, bz - az) || 1;
          A.send({ t: "in", seq: ++seq, mx: distance > 1.6 ? (bx - ax) / distance : 0, mz: distance > 1.6 ? (bz - az) / distance : 0, block: false, lock: true, hold: 1, acts: [] });
        }
        await new Promise((r) => setTimeout(r, 4));
      }
    })();
    try {
      const [ea, eb] = await Promise.all([A.wait("end", () => true, 60000), B.wait("end", () => true, 60000)]);
      fighting = false;
      await drive;
      const reward = ea.rewards as { outcome: string; points: number; xp: number; gems: number; note: string };
      assert.equal(reward.outcome, "win");
      assert.equal(reward.points, 30);
      assert.equal(reward.xp, 60);
      assert.equal(reward.gems, 0);
      assert.match(reward.note, /unavailable on this hosted test server/);
      assert.equal((eb.rewards as { gems: number }).gems, 0);
      assert.equal(store.duelProfile(d.id).gemsEarned, 0);
      assert.equal(store.pendingDuelGems().some((p) => p.userId === d.id || p.userId === e.id), false);
      const calls = minter.calls;
      await hostedService.settleGems();
      assert.equal(minter.calls, calls);
    } finally {
      fighting = false;
      A.close();
      B.close();
      hostedService.close();
      await new Promise<void>((resolve) => hostedHttp.close(() => resolve()));
    }
  });

  it("leaving a match forfeits it, and an early walkover pays nothing", async () => {
    const A = new Bot(url);
    const B = new Bot(url);
    await Promise.all([A.open(), B.open()]);
    A.send({ t: "hello", token: a.token });
    B.send({ t: "hello", token: b.token });
    await Promise.all([A.wait("welcome"), B.wait("welcome")]);
    A.send({ t: "queue", main: "sword" });
    B.send({ t: "queue", main: "hammer" });
    await Promise.all([A.wait("match"), B.wait("match")]);
    A.send({ t: "ready" });
    B.send({ t: "ready" });
    await B.wait("s", (m) => m.phase === "fight");
    B.close();
    const end = await A.wait("end");
    assert.equal((end.result as { reason: string }).reason, "forfeit");
    assert.equal((end.result as { winner: number }).winner, 0);
    assert.equal((end.rewards as { gems: number }).gems, 0);
    assert.equal((end.rewards as { points: number }).points, 0);
    A.close();
  });

  it("matches same-badge players first and widens the search over time", async () => {
    // Fake time for the matchmaker's waiting clock.
    let clock = 1_000_000_000_000;
    const st = new Store();
    const http2 = createServer();
    const svc2 = new DuelService({ store: st, tickMs: 2, now: () => clock, log: () => undefined }).attach(http2);
    await new Promise<void>((r) => http2.listen(0, r));
    const url2 = `ws://127.0.0.1:${(http2.address() as AddressInfo).port}/ws/duel`;
    const vet = player(st, "veteran", 0);
    const n1 = player(st, "newbie1", 1);
    const n2 = player(st, "newbie2", 2);
    // the veteran: Diamond badge and a high hidden rating
    st.recordDuel({ id: "hist-1", a: vet.id, b: n1.id, winner: vet.id, reason: "ko", ticks: 900, aHp: 1, bHp: 0, startedAt: 1, endedAt: 2 }, [
      { userId: vet.id, outcome: "win", points: 1900, xp: 0, gems: 0, note: null, mmr: 1700 },
    ]);
    assert.equal(badgeOf(st.duelProfile(vet.id).points).tier, "diamond");
    const [V, N1, N2] = [new Bot(url2), new Bot(url2), new Bot(url2)];
    await Promise.all([V.open(), N1.open(), N2.open()]);
    for (const [b, p] of [[V, vet], [N1, n1], [N2, n2]] as const) b.send({ t: "hello", token: p.token });
    await Promise.all([V.wait("welcome"), N1.wait("welcome"), N2.wait("welcome")]);

    V.send({ t: "queue", main: "longsword" });
    await V.wait("queued");
    N1.send({ t: "queue", main: "spear" });
    await N1.wait("queued");
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(V.msgs.filter((m) => m.t === "match").length, 0, "a Diamond is not thrown at a beginner");
    // another beginner arrives: the two beginners are paired straight away
    N2.send({ t: "queue", main: "axe" });
    const [m1, m2] = await Promise.all([N1.wait("match"), N2.wait("match")]);
    assert.equal(m1.id, m2.id);
    assert.equal(V.msgs.filter((m) => m.t === "match").length, 0);
    // the waiting veteran is told the search is widening
    clock += 25_000;
    await V.wait("queued", (m) => m.band !== "your division", 3000);
    N1.close();
    N2.close();
    V.close();
    svc2.close();
    http2.close();
    st.close();
  });

  it("puts players who keep leaving on a short cooldown", async () => {
    const st = new Store();
    const http3 = createServer();
    const svc3 = new DuelService({ store: st, tickMs: 2, log: () => undefined }).attach(http3);
    await new Promise<void>((r) => http3.listen(0, r));
    const url3 = `ws://127.0.0.1:${(http3.address() as AddressInfo).port}/ws/duel`;
    const q = player(st, "quitter", 0);
    const o = player(st, "other", 1);
    for (let i = 0; i < 3; i++)
      st.recordDuel({ id: `left-${i}`, a: q.id, b: o.id, winner: o.id, reason: "forfeit", ticks: 100, aHp: 150, bHp: 150, startedAt: Date.now() - 1000, endedAt: Date.now() - 500 }, []);
    assert.equal(st.duelProfile(q.id).leaves, 3);
    const Q = new Bot(url3);
    await Q.open();
    Q.send({ t: "hello", token: q.token });
    await Q.wait("welcome");
    Q.send({ t: "queue", main: "sword" });
    assert.equal((await Q.wait("error")).code, "cooldown");
    Q.close();
    svc3.close();
    http3.close();
    st.close();
  });
});

describe("duel ranks", () => {
  it("badges go up through the divisions", () => {
    assert.equal(badgeOf(0).name, "Bronze III");
    assert.equal(badgeOf(299).name, "Bronze I");
    assert.equal(badgeOf(300).name, "Silver III");
    assert.equal(badgeOf(2600).name, "Legendary");
    assert.ok(badgeOf(800).rank > badgeOf(500).rank);
  });
  it("losing on purpose doesn't drop your matchmaking rating far", () => {
    assert.equal(matchRating({ mmr: 600, peak: 1500, streak: -10 }), 1250);
    assert.ok(matchRating({ mmr: 1000, peak: 1000, streak: 6 }) > 1000, "a hot streak is matched up");
  });
  it("the search starts narrow and widens", () => {
    assert.equal(searchWindow(0).divisions, 0);
    assert.ok(searchWindow(30).rating > searchWindow(0).rating);
    assert.ok(searchWindow(90).divisions >= 17);
  });
});
