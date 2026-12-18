import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { WebSocket } from "ws";
import { createApp } from "./app.ts";
import { Store } from "./store.ts";
import { SHOOTER_GRACE_MS, SHOOTER_READY_TIMEOUT_MS, ShooterLiveService } from "./shooterLive.ts";

class Client {
  ws: WebSocket;
  messages: Record<string, unknown>[] = [];
  private waiters: { test: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }[] = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("message", (data) => {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      this.messages.push(message);
      this.waiters = this.waiters.filter((waiter) => (waiter.test(message) ? (waiter.resolve(message), false) : true));
    });
  }

  open() {
    return new Promise<void>((resolve) => this.ws.once("open", resolve));
  }

  send(message: unknown) {
    this.ws.send(JSON.stringify(message));
  }

  wait(type: string, test: (message: Record<string, unknown>) => boolean = () => true, timeout = 3000) {
    const previous = this.messages.find((message) => message.t === type && test(message));
    if (previous) return Promise.resolve(previous);
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${type}: ${this.messages.map((message) => message.t).join(", ")}`)), timeout);
      this.waiters.push({
        test: (message) => message.t === type && test(message),
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      });
    });
  }

  close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) this.ws.close();
  }
}

function player(store: Store, username: string, verified = true) {
  const user = store.createUser({ email: `${username}@example.com`, username, passwordHash: "test", emailVerified: verified });
  const token = `shooter-${username}`;
  store.createSession(user.id, token);
  return token;
}

describe("Modern Warfare shooter matchmaking service", () => {
  const store = new Store();
  const http = createServer();
  const service = new ShooterLiveService({ store }).attach(http);
  const alice = player(store, "shooter-alice");
  const bob = player(store, "shooter-bob");
  const unverified = player(store, "shooter-unverified", false);
  let url = "";

  before(async () => {
    await new Promise<void>((resolve) => http.listen(0, resolve));
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/ws/shooter`;
  });

  after(async () => {
    service.close();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    store.close();
  });

  it("requires a verified account before shooter matchmaking", async () => {
    const client = new Client(url);
    try {
      await client.open();
      client.send({ t: "hello", token: unverified });
      await client.wait("welcome");
      client.send({ t: "queue", mapId: "frontline" });
      assert.equal((await client.wait("error")).code, "verify");
      assert.equal(client.messages.some((message) => message.t === "match"), false);
    } finally {
      client.close();
    }
  });

  it("cancels an unready match without recording or awarding it", async () => {
    let now = 100_000;
    const testHttp = createServer();
    const testService = new ShooterLiveService({ store, now: () => now }).attach(testHttp);
    const first = player(store, "shooter-unready-a");
    const second = player(store, "shooter-unready-b");
    const clients: Client[] = [];
    try {
      await new Promise<void>((resolve) => testHttp.listen(0, resolve));
      const url = `ws://127.0.0.1:${(testHttp.address() as AddressInfo).port}/ws/shooter`;
      const a = new Client(url);
      const b = new Client(url);
      clients.push(a, b);
      await Promise.all([a.open(), b.open()]);
      a.send({ t: "hello", token: first });
      b.send({ t: "hello", token: second });
      await Promise.all([a.wait("welcome"), b.wait("welcome")]);
      a.send({ t: "queue", mapId: "frontline" });
      b.send({ t: "queue", mapId: "frontline" });
      const match = await a.wait("match");
      await b.wait("match", (message) => message.id === match.id);

      now += SHOOTER_READY_TIMEOUT_MS + 1;
      const over = await a.wait("over", (message) => (message.result as { reason?: string })?.reason === "cancelled");
      assert.deepEqual(over.result, { winner: -1, reason: "cancelled" });
      const firstId = store.userForSession(first)!.id;
      assert.equal(store.shooterMatchHistory(firstId).length, 0);
    } finally {
      clients.forEach((client) => client.close());
      testService.close();
      await new Promise<void>((resolve) => testHttp.close(() => resolve()));
    }
  });

  it("settles an abandoned fight after reconnect grace expires", async () => {
    let now = 500_000;
    const testHttp = createServer();
    const testService = new ShooterLiveService({ store, now: () => now }).attach(testHttp);
    const first = player(store, "shooter-disconnect-a");
    const second = player(store, "shooter-disconnect-b");
    const clients: Client[] = [];
    try {
      await new Promise<void>((resolve) => testHttp.listen(0, resolve));
      const url = `ws://127.0.0.1:${(testHttp.address() as AddressInfo).port}/ws/shooter`;
      const a = new Client(url);
      const b = new Client(url);
      clients.push(a, b);
      await Promise.all([a.open(), b.open()]);
      a.send({ t: "hello", token: first });
      b.send({ t: "hello", token: second });
      await Promise.all([a.wait("welcome"), b.wait("welcome")]);
      a.send({ t: "queue", mapId: "dustline" });
      b.send({ t: "queue", mapId: "dustline" });
      const [matchA, matchB] = await Promise.all([a.wait("match"), b.wait("match")]);
      a.send({ t: "ready" });
      b.send({ t: "ready" });
      await Promise.all([a.wait("ready"), b.wait("ready")]);
      await a.wait("state", (message) => {
        const snapshot = message.snapshot as { phase?: string; tick?: number } | undefined;
        return snapshot?.phase === "fight" && (snapshot.tick ?? 0) > 0;
      }, 12000);

      a.close();
      await b.wait("opponent", (message) => message.connected === false);
      now += SHOOTER_GRACE_MS + 1;
      const over = await b.wait("over", (message) => (message.result as { reason?: string })?.reason === "disconnect");
      assert.deepEqual(over.result, { winner: 1 - (matchA.seat as number), reason: "disconnect" });
      assert.equal(matchA.id, matchB.id);
      const winnerId = store.userForSession(second)!.id;
      assert.equal(store.shooterMatchHistory(winnerId)[0].reason, "disconnect");
      assert.equal(store.shooterMatchHistory(winnerId)[0].points, 0, "an early abandonment cannot farm ranking points");
    } finally {
      clients.forEach((client) => client.close());
      testService.close();
      await new Promise<void>((resolve) => testHttp.close(() => resolve()));
    }
  });

  it("pairs two authenticated humans, syncs one server match, reconnects, and decides a forfeit", async () => {
    const a = new Client(url);
    const b = new Client(url);
    const clients: Client[] = [a, b];
    try {
      await Promise.all([a.open(), b.open()]);
      a.send({ t: "queue", mapId: "ironclad-yard" });
      assert.equal((await a.wait("error")).code, "auth");

      a.send({ t: "hello", token: "invalid-token" });
      assert.equal((await a.wait("error", (message) => message.code === "auth")).code, "auth");
      a.send({ t: "hello", token: alice });
      b.send({ t: "hello", token: bob });
      await Promise.all([a.wait("welcome"), b.wait("welcome")]);

      a.send({ t: "queue", mapId: "ironclad-yard" });
      await a.wait("queued");
      assert.equal(a.messages.some((message) => message.t === "match"), false, "a queued player is not paired with a bot");
      b.send({ t: "queue", mapId: "ironclad-yard" });
      const [matchA, matchB] = await Promise.all([a.wait("match"), b.wait("match")]);
      assert.equal(matchA.id, matchB.id);
      assert.equal(matchA.mapId, "ironclad-yard");
      assert.notEqual(matchA.seat, matchB.seat);

      a.send({ t: "voice", signal: { type: "ready" } });
      assert.deepEqual((await b.wait("voice")).signal, { type: "ready" });
      a.send({ t: "ready" });
      b.send({ t: "ready" });
      const stateA = await a.wait("state", (message) => {
        const snapshot = message.snapshot as { phase?: string; tick?: number } | undefined;
        return snapshot?.phase === "fight" && (snapshot.tick ?? 0) > 0;
      }, 12000);
      const stateTick = (stateA.snapshot as { tick: number }).tick;
      const stateB = await b.wait("state", (message) => (message.snapshot as { phase: string; tick: number }).phase === "fight" && (message.snapshot as { tick: number }).tick === stateTick);
      assert.deepEqual(stateB.snapshot, stateA.snapshot, "both clients receive the identical server snapshot");

      b.close();
      await a.wait("opponent", (message) => message.connected === false);
      const reconnected = new Client(url);
      clients.push(reconnected);
      await reconnected.open();
      reconnected.send({ t: "hello", token: bob });
      const resumed = await reconnected.wait("match", (message) => message.rejoin === true);
      assert.equal(resumed.id, matchA.id);
      assert.ok((resumed.snapshot as { tick: number }).tick > 0);
      await a.wait("opponent", (message) => message.connected === true);

      reconnected.send({ t: "leave" });
      const over = await a.wait("over");
      assert.deepEqual(over.result, { winner: 0, reason: "surrender" });
      const aliceId = store.userForSession(alice)!.id;
      const bobId = store.userForSession(bob)!.id;
      assert.equal(store.shooterProfile(aliceId).wins, 1);
      assert.equal(store.shooterProfile(bobId).losses, 1);
      assert.equal(store.shooterProfile(aliceId).xp, 0, "an early walkover grants no progression");
      assert.equal(store.shooterMatchHistory(aliceId)[0].reason, "surrender");
      assert.equal(store.duelProfile(aliceId).wins, 0, "shooter results do not alter Champion Duel progression");
    } finally {
      clients.forEach((client) => client.close());
    }
  });

  it("records shooter rewards atomically and never awards one match twice", () => {
    const winnerToken = player(store, "shooter-reward-winner");
    const loserToken = player(store, "shooter-reward-loser");
    const winnerId = store.userForSession(winnerToken)!.id;
    const loserId = store.userForSession(loserToken)!.id;
    const match = {
      id: "shooter-reward-idempotency",
      a: winnerId,
      b: loserId,
      winner: winnerId,
      reason: "score" as const,
      mapId: "ironclad-yard" as const,
      killsA: 5,
      killsB: 2,
      ticks: 1200,
      startedAt: 1,
      endedAt: 40_001,
    };
    const rewards = [
      { userId: winnerId, outcome: "win" as const, points: 30, xp: 60, mmr: 1024, note: null },
      { userId: loserId, outcome: "loss" as const, points: -12, xp: 25, mmr: 976, note: null },
    ];
    assert.equal(store.recordShooterMatch(match, rewards), true);
    assert.equal(store.recordShooterMatch(match, rewards), false);
    assert.deepEqual(store.shooterProfile(winnerId), { points: 30, xp: 60, level: 1, wins: 1, losses: 0, draws: 0, games: 1 });
    assert.deepEqual(store.shooterProfile(loserId), { points: 0, xp: 25, level: 1, wins: 0, losses: 1, draws: 0, games: 1 });
    assert.equal(store.shooterMatchHistory(winnerId).length, 1);
    assert.equal(store.duelProfile(winnerId).wins, 0);
    assert.equal(store.shooterReward(match.id, winnerId)?.points, 30);
  });

  it("serves shooter progression only to the authenticated account", async () => {
    const appServer = createApp({ store, webUrl: "http://localhost:5173" }).listen(0);
    await new Promise<void>((resolve) => appServer.once("listening", resolve));
    const base = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
    try {
      assert.equal((await fetch(`${base}/api/shooter/profile`)).status, 401);
      const response = await fetch(`${base}/api/shooter/profile`, { headers: { authorization: `Bearer ${alice}` } });
      assert.equal(response.status, 200);
      const body = await response.json() as { profile: Record<string, unknown>; matches: { reason: string }[] };
      assert.equal(body.profile.wins, 1);
      assert.equal("mmr" in body.profile, false, "the hidden shooter rating is not exposed");
      assert.equal(body.matches.length, 1);
      assert.equal(body.matches[0].reason, "surrender");
    } finally {
      await new Promise<void>((resolve, reject) => appServer.close((error) => error ? reject(error) : resolve()));
    }
  });
});
