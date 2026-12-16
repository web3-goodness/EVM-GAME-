import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import Stripe from "stripe";
import type { Address } from "viem";
import { createApp } from "./app.ts";
import type { GemMinter } from "./minter.ts";

const USER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const SECRET = "whsec_test_secret";

function fakeMinter(chainId = 31337) {
  const orders = new Set<string>();
  const balances = new Map<string, bigint>();
  const m: GemMinter & { fail: boolean } = {
    chainId,
    fail: false,
    async mint(to: Address, gems: number, ref: string) {
      if (m.fail) throw new Error("rpc down");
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

async function serve(app: ReturnType<typeof createApp>) {
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("dev fake payments", () => {
  const minter = fakeMinter();
  let s: Awaited<ReturnType<typeof serve>>;
  before(async () => (s = await serve(createApp({ minter, webUrl: "http://localhost:5173", devFakePayments: true }))));
  after(() => s.close());

  it("credits the pack's gems", async () => {
    const r = await post(`${s.base}/api/checkout`, { address: USER, pack: "sack" });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { credited: 550 });
    assert.equal(await minter.balanceOf(USER), 550n);
  });

  it("rejects bad input", async () => {
    assert.equal((await post(`${s.base}/api/checkout`, { address: "0x123", pack: "sack" })).status, 400);
    assert.equal((await post(`${s.base}/api/checkout`, { address: USER, pack: "free-gems" })).status, 400);
  });

  it("is refused on a non-local chain", () => {
    assert.throws(() => createApp({ minter: fakeMinter(8453), webUrl: "x", devFakePayments: true }), /only allowed on the local chain/);
  });
});

describe("stripe webhook", () => {
  const minter = fakeMinter(84532);
  // Pointed at a closed local port: tests never reach Stripe. Webhook verification is offline anyway.
  const stripe = new Stripe("sk_test_dummy", { host: "127.0.0.1", port: 9, protocol: "http", maxNetworkRetries: 0 });
  let s: Awaited<ReturnType<typeof serve>>;
  before(async () => (s = await serve(createApp({ minter, webUrl: "http://localhost:5173", stripe, stripeWebhookSecret: SECRET }))));
  after(() => s.close());

  const event = (session: Record<string, unknown>, type = "checkout.session.completed") =>
    JSON.stringify({ id: "evt_1", object: "event", type, data: { object: { object: "checkout.session", currency: "usd", ...session } } });

  const send = (payload: string, secret = SECRET) =>
    fetch(`${s.base}/api/stripe/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret }),
      },
      body: payload,
    });

  const paid = { id: "cs_1", payment_status: "paid", amount_total: 999, metadata: { address: USER, pack: "chest" } };

  it("mints once for a paid session, even if Stripe delivers it twice", async () => {
    assert.equal((await send(event(paid))).status, 200);
    assert.equal((await send(event(paid))).status, 200);
    assert.equal(await minter.balanceOf(USER), 1200n);
  });

  it("rejects a forged signature", async () => {
    assert.equal((await send(event({ ...paid, id: "cs_2" }), "whsec_wrong")).status, 400);
    assert.equal(await minter.balanceOf(USER), 1200n);
  });

  it("ignores unpaid sessions and amount mismatches", async () => {
    await send(event({ ...paid, id: "cs_3", payment_status: "unpaid" }));
    await send(event({ ...paid, id: "cs_4", amount_total: 1 }));
    assert.equal(await minter.balanceOf(USER), 1200n);
  });

  it("returns 500 when minting fails, so Stripe retries", async () => {
    minter.fail = true;
    assert.equal((await send(event({ ...paid, id: "cs_5" }))).status, 500);
    minter.fail = false;
    assert.equal((await send(event({ ...paid, id: "cs_5" }))).status, 200);
    assert.equal(await minter.balanceOf(USER), 2400n);
  });

  it("does not credit gems without payment when fake payments are off", async () => {
    // Stripe is unreachable here, so checkout creation fails; the point is that nothing is minted.
    const r = await post(`${s.base}/api/checkout`, { address: USER, pack: "vault" });
    assert.notEqual(r.status, 200);
    assert.equal(await minter.balanceOf(USER), 2400n);
  });
});
