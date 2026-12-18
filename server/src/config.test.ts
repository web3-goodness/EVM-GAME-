import { test } from "node:test";
import assert from "node:assert/strict";
import { productionProblems, assertProductionReady, isHostedTest, webOrigins } from "./config.ts";
import { createEmailer } from "./email.ts";
import { WalletVault } from "./wallet.ts";

const good = {
  NODE_ENV: "production",
  WALLET_ENCRYPTION_KEY: "a".repeat(64),
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "Empire Wars <no-reply@example.com>",
  WEB_URL: "https://empire-wars.vercel.app",
  DATA_DIR: "/data",
  RPC_URL: "https://sepolia.base.org",
  RELAYER_PRIVATE_KEY: "0x" + "1".repeat(64),
  MINTER_PRIVATE_KEY: "0x" + "2".repeat(64),
  MATCH_SETTLER_PRIVATE_KEY: "0x" + "5".repeat(64),
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
};

test("production config: a complete configuration passes", () => {
  assert.deepEqual(productionProblems(good), []);
  assert.doesNotThrow(() => assertProductionReady(good));
});

test("hosted test config: production starts without email, payment, or blockchain credentials", () => {
  const hosted = {
    NODE_ENV: "production",
    HOSTED_TEST_MODE: "1",
    WALLET_ENCRYPTION_KEY: "a".repeat(64),
    WEB_URL: "https://empire-wars.vercel.app",
    DATA_DIR: "/var/data",
  };
  assert.deepEqual(productionProblems(hosted), []);
  assert.doesNotThrow(() => assertProductionReady(hosted));
  assert.equal(isHostedTest({ ...hosted, NODE_ENV: "development" }), false);
  assert.match(productionProblems({ ...hosted, HOSTED_TEST_MODE: "true" }).join(), /HOSTED_TEST_MODE/);
  assert.match(productionProblems({ ...hosted, WEB_URL: "https://one.app,https://two.app" }).join(), /exactly one WEB_URL/);
  assert.match(productionProblems({ ...hosted, RESEND_API_KEY: "key" }).join(), /RESEND_API_KEY/);
  assert.match(productionProblems({ ...hosted, RPC_URL: "https://rpc.example" }).join(), /RPC_URL/);
  assert.match(productionProblems({ ...hosted, STRIPE_SECRET_KEY: "sk_test_x" }).join(), /STRIPE_SECRET_KEY/);
  assert.match(productionProblems({ ...hosted, WALLET_ENCRYPTION_KEY: undefined }).join(), /WALLET_ENCRYPTION_KEY/);
  assert.match(productionProblems({ ...hosted, DATA_DIR: undefined }).join(), /DATA_DIR/);
});

test("production config: refuses missing or unsafe settings, without echoing secret values", () => {
  const bad = {
    ...good,
    WALLET_ENCRYPTION_KEY: "",
    EMAIL_PROVIDER: "",
    WEB_URL: "https://*.vercel.app",
    DEV_FAKE_PAYMENTS: "1",
    STRIPE_SECRET_KEY: "sk_live_SECRETVALUE",
    RPC_URL: "http://127.0.0.1:8545",
    RELAYER_PRIVATE_KEY: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  };
  const p = productionProblems(bad).join("\n");
  for (const name of ["WALLET_ENCRYPTION_KEY", "EMAIL_PROVIDER", "WEB_URL", "DEV_FAKE_PAYMENTS", "STRIPE_SECRET_KEY", "RPC_URL", "RELAYER_PRIVATE_KEY"])
    assert.match(p, new RegExp(name));
  assert.doesNotMatch(p, /SECRETVALUE|ac0974bec/);
  assert.throws(() => assertProductionReady(bad), /Refusing to start in production/);
});

test("production config: invalid wallet key and shared relayer/minter key are refused", () => {
  assert.match(productionProblems({ ...good, WALLET_ENCRYPTION_KEY: "abc" }).join(), /64 hex/);
  assert.match(productionProblems({ ...good, MINTER_PRIVATE_KEY: good.RELAYER_PRIVATE_KEY }).join(), /different keys/);
});

test("dev config is untouched: no NODE_ENV=production means no checks", () => {
  assert.doesNotThrow(() => assertProductionReady({}));
  assert.equal(createEmailer({}).dev, true);
});

test("web origins: exact, comma-separated, trailing slash removed", () => {
  assert.deepEqual(webOrigins({ WEB_URL: "https://a.app/, https://b.app" }), ["https://a.app", "https://b.app"]);
});

test("email: production refuses the dev emailer", () => {
  assert.throws(() => createEmailer({ NODE_ENV: "production" }), /No email provider in production/);
});

test("email: hosted test mode cannot log or send verification codes", async () => {
  const emailer = createEmailer({ NODE_ENV: "production", HOSTED_TEST_MODE: "1" });
  assert.equal(emailer.dev, false);
  await assert.rejects(emailer.sendVerification("p@example.com", "123456"), /disabled in hosted test mode/);
});

test("email: resend provider sends through the provider and reports failures", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  const env = { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_k", EMAIL_FROM: "x@example.com" };
  const e = createEmailer(env, fake);
  assert.equal(e.dev, false);
  await e.sendVerification("p@example.com", "123456");
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.match(String(calls[0].init.body), /123456/);
  const failing = (async () => new Response("no", { status: 403 })) as unknown as typeof fetch;
  await assert.rejects(createEmailer(env, failing).sendVerification("p@example.com", "1"), /HTTP 403/);
});

test("wallet: production refuses to fall back to the dev key", () => {
  assert.throws(() => new WalletVault({ NODE_ENV: "production" }), /required in production/);
  assert.equal(new WalletVault({}).dev, true);
});
