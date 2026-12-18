import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { createApp } from "./app.ts";
import type { Emailer } from "./email.ts";
import { RateLimiter, hashPassword, validatePassword, validateUsername, verifyPassword } from "./auth.ts";
import { Store, TakenError } from "./store.ts";
import { WalletVault } from "./wallet.ts";

// ------------------------------------------------------------------ unit: auth helpers

describe("auth helpers", () => {
  it("hashes and verifies passwords, rejecting wrong ones", async () => {
    const h = await hashPassword("coranthorse7");
    assert.ok(h.startsWith("scrypt$"));
    assert.equal(await verifyPassword("coranthorse7", h), true);
    assert.equal(await verifyPassword("coranthorse8", h), false);
    assert.notEqual(h, await hashPassword("coranthorse7")); // random salt
  });

  it("validates usernames and passwords", () => {
    assert.equal(validateUsername("dagr_01"), null);
    assert.ok(validateUsername("ab"));
    assert.ok(validateUsername("has space"));
    assert.ok(validateUsername("admin"));
    assert.equal(validatePassword("letters1"), null);
    assert.ok(validatePassword("short1"));
    assert.ok(validatePassword("allletters"));
  });

  it("rate limiter blocks past the max within the window", () => {
    const rl = new RateLimiter(2, 1000);
    assert.equal(rl.take("a", 0), true);
    assert.equal(rl.take("a", 10), true);
    assert.equal(rl.take("a", 20), false);
    assert.equal(rl.take("a", 1100), true); // window passed
  });
});

// ------------------------------------------------------------------ unit: store

describe("store", () => {
  let store: Store;
  beforeEach(() => (store = new Store(":memory:")));
  after(() => store.close());

  it("rejects duplicate email and username, case-insensitively", async () => {
    const h = await hashPassword("letters1x");
    store.createUser({ email: "a@b.com", username: "Dagr", passwordHash: h });
    assert.throws(() => store.createUser({ email: "A@B.com", username: "other", passwordHash: h }), (e) => e instanceof TakenError && e.field === "email");
    assert.throws(() => store.createUser({ email: "c@d.com", username: "dagr", passwordHash: h }), (e) => e instanceof TakenError && e.field === "username");
  });

  it("verifies email only with the right, unexpired code", async () => {
    const u = store.createUser({ email: "a@b.com", username: "dagr", passwordHash: await hashPassword("letters1x") });
    store.createEmailToken(u.id, "123456", 0);
    assert.equal(store.verifyEmailToken(u.id, "000000", 1), false);
    assert.equal(store.verifyEmailToken(u.id, "123456", 99_999_999), false); // expired
    store.createEmailToken(u.id, "654321", 0);
    assert.equal(store.verifyEmailToken(u.id, "654321", 1), true);
    assert.equal(store.getUserById(u.id)!.emailVerified, true);
  });
});

// ------------------------------------------------------------------ HTTP flow

describe("accounts HTTP", () => {
  let store: Store;
  const codes: string[] = [];
  const emailer: Emailer = { dev: true, async sendVerification(_to, code) { codes.push(code); } };
  let s: { base: string; close: () => Promise<unknown> };

  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${s.base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const patch = (path: string, body: unknown, token: string) =>
    fetch(`${s.base}${path}`, { method: "PATCH", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const get = (path: string, token?: string) => fetch(`${s.base}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

  before(async () => {
    store = new Store(":memory:");
    const app = createApp({ store, emailer, vault: new WalletVault({}), webUrl: "http://localhost:5173" });
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    s = { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((r) => server.close(r)) };
  });
  after(() => s.close());

  const register = (over: Record<string, unknown> = {}) =>
    post("/api/account/register", { email: "player@empire.gg", username: "Conqueror", password: "letters1x", ...over });

  it("registers, returns a session and a dev code, and starts unverified", async () => {
    const r = await register();
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.ok(body.token && body.devCode);
    assert.equal(body.user.emailVerified, false);
    assert.equal(body.user.colonyUnlocked, false);
    assert.equal(body.user.username, "Conqueror");
    assert.match(body.user.walletAddress, /^0x[0-9a-fA-F]{40}$/); // custodial wallet made at sign-up
  });

  it("rejects duplicate email/username and bad input", async () => {
    assert.equal((await register()).status, 409);
    assert.equal((await register({ email: "x@y.gg", password: "short" })).status, 400);
    assert.equal((await register({ email: "not-an-email", username: "newname" })).status, 400);
  });

  it("does not log in with the wrong password, but does with the right one", async () => {
    assert.equal((await post("/api/account/login", { identifier: "player@empire.gg", password: "WRONG" })).status, 401);
    const r = await post("/api/account/login", { identifier: "Conqueror", password: "letters1x" }); // username also works
    assert.equal(r.status, 200);
    assert.ok((await r.json()).token);
  });

  it("walks the full onboarding: verify -> profile -> intro war unlocks colony", async () => {
    const reg = await (await register({ email: "hero@empire.gg", username: "Hero" })).json();
    const token: string = reg.token;
    const code: string = reg.devCode;

    assert.equal((await get("/api/account/me", token)).status, 200);
    assert.equal((await get("/api/account/me")).status, 401); // no token

    // Intro war is blocked until the email is verified.
    assert.equal((await post("/api/account/intro-war", { won: true }, token)).status, 403);

    assert.equal((await post("/api/account/verify", { code: "000000" }, token)).status, 400);
    assert.equal((await post("/api/account/verify", { code }, token)).status, 200);

    const prof = await (await patch("/api/account/profile", { displayName: "The Hero", avatar: "wolf", country: "Nigeria" }, token)).json();
    assert.equal(prof.user.displayName, "The Hero");
    assert.equal(prof.user.avatar, "wolf");
    assert.equal((await patch("/api/account/profile", { avatar: "unicorn" }, token)).status, 400);

    const war = await (await post("/api/account/intro-war", { won: false }, token)).json();
    assert.equal(war.user.colonyUnlocked, true);
    assert.equal(war.user.stats.introWars, 1);
    assert.equal(war.user.stats.losses, 1);

    // The custodial address can't be overwritten from the client.
    assert.equal((await patch("/api/account/wallet", { address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" }, token)).status, 404);
    assert.equal(war.user.walletAddress, reg.user.walletAddress);
  });

  it("logs out and invalidates the session", async () => {
    const reg = await (await register({ email: "bye@empire.gg", username: "Byebye" })).json();
    assert.equal((await post("/api/account/logout", {}, reg.token)).status, 200);
    assert.equal((await get("/api/account/me", reg.token)).status, 401);
  });

  it("reports accounts on, chain off in health", async () => {
    const h = await (await get("/api/health")).json();
    assert.equal(h.accounts, true);
    assert.equal(h.chainId, null);
  });
});

describe("hosted test account mode", () => {
  const store = new Store(":memory:");
  let base = "";
  let close: () => Promise<unknown>;
  let emailCalls = 0;
  const emailer: Emailer = {
    dev: false,
    async sendVerification() {
      emailCalls++;
      throw new Error("email must not be used in hosted test mode");
    },
  };
  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });

  before(async () => {
    const app = createApp({
      store,
      emailer,
      vault: new WalletVault({ WALLET_ENCRYPTION_KEY: "11".repeat(32) }),
      webUrl: "https://game.example",
      hostedTestMode: true,
    });
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((r) => server.close(r));
  });
  after(async () => {
    await close();
    store.close();
  });

  it("registers and logs in without sending or exposing OTP codes", async () => {
    const registered = await (await post("/api/account/register", {
      email: "hosted@example.test",
      username: "Hosted",
      password: "letters1x",
    })).json();
    assert.ok(registered.token);
    assert.equal(registered.user.emailVerified, true);
    assert.equal(registered.devCode, undefined);
    assert.equal(registered.emailSent, false);
    assert.equal(emailCalls, 0);

    const login = await (await post("/api/account/login", {
      identifier: "hosted",
      password: "letters1x",
    })).json();
    assert.ok(login.token);
    assert.equal(login.user.emailVerified, true);
    assert.equal(emailCalls, 0);
    assert.equal((await post("/api/account/verify", { code: "123456" }, registered.token)).status, 410);
    assert.equal((await post("/api/account/resend", {}, registered.token)).status, 410);
  });

  it("upgrades existing unverified accounts on successful hosted-test login", async () => {
    store.createUser({ email: "legacy@example.test", username: "Legacy", passwordHash: await hashPassword("letters1x") });
    const response = await post("/api/account/login", { identifier: "legacy@example.test", password: "letters1x" });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.emailVerified, true);
    assert.equal(store.getUserByEmail("legacy@example.test")?.emailVerified, true);
  });

  it("reports hosted-test capabilities and rejects blockchain services", async () => {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.hostedTestMode, true);
    assert.equal(health.gemPurchasesAvailable, false);
    assert.equal(health.gemRewardsAvailable, false);
    assert.equal((await post("/api/checkout", { address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", pack: "sack" })).status, 503);
    assert.throws(() => createApp({
      store,
      emailer,
      vault: new WalletVault({ WALLET_ENCRYPTION_KEY: "11".repeat(32) }),
      webUrl: "https://game.example",
      hostedTestMode: true,
      minter: { chainId: 1, mint: async () => true, balanceOf: async () => 0n },
    }), /cannot start with blockchain services or payments enabled/);
  });
});
