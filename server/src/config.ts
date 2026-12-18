
export const isProduction = (env: NodeJS.ProcessEnv) => env.NODE_ENV === "production";
export const isHostedTest = (env: NodeJS.ProcessEnv) =>
  isProduction(env) && env.HOSTED_TEST_MODE === "1";

const HEX32 = /^[0-9a-fA-F]{64}$/;
const PRIVKEY = /^0x[0-9a-fA-F]{64}$/;
const ANVIL_KEYS = new Set([
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
]);
const isLocalUrl = (u: string) =>
  /^(https?|wss?):\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(u);

export function webOrigins(env: NodeJS.ProcessEnv): string[] {
  return (env.WEB_URL ?? "http://localhost:5173")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

export function productionProblems(env: NodeJS.ProcessEnv): string[] {
  const p: string[] = [];
  const hostedTest = isHostedTest(env);

  if (isProduction(env) && env.HOSTED_TEST_MODE && env.HOSTED_TEST_MODE !== "1")
    p.push('HOSTED_TEST_MODE must be "1" or unset.');

  if (!env.WALLET_ENCRYPTION_KEY)
    p.push("WALLET_ENCRYPTION_KEY is missing (64 hex chars).");
  else if (!HEX32.test(env.WALLET_ENCRYPTION_KEY))
    p.push("WALLET_ENCRYPTION_KEY must be exactly 64 hex characters.");

  if (!hostedTest) {
    if (env.EMAIL_PROVIDER !== "resend") {
      p.push('EMAIL_PROVIDER must be "resend".');
    } else {
      if (!env.RESEND_API_KEY) p.push("RESEND_API_KEY is missing.");
      if (!env.EMAIL_FROM) p.push("EMAIL_FROM is missing.");
    }
  }

  const origins = webOrigins(env);
  if (!env.WEB_URL) p.push("WEB_URL is missing (your Vercel domain).");
  if (env.WEB_URL) for (const o of origins) {
    if (!/^https:\/\/[^/*]+$/.test(o))
      p.push(`WEB_URL entry "${o}" must be an exact https origin.`);
  }
  if (hostedTest && origins.length !== 1)
    p.push("Hosted test mode requires exactly one WEB_URL origin.");

  if (!env.DATA_DIR)
    p.push("DATA_DIR is missing: use the persistent volume mount path.");
  if (env.DEV_FAKE_PAYMENTS)
    p.push("DEV_FAKE_PAYMENTS must not be set in production.");

  if (hostedTest) {
    for (const k of [
      "EMAIL_PROVIDER", "RESEND_API_KEY", "EMAIL_FROM",
      "RPC_URL", "GEMS_ADDRESS", "RELAYER_PRIVATE_KEY", "MINTER_PRIVATE_KEY",
      "MATCH_SETTLER_PRIVATE_KEY", "GAS_MIN_ETH", "GAS_TOPUP_ETH", "DEPLOY_BLOCK",
      "MATCH_REWARDS_JSON", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
      "STRIPE_PUBLISHABLE_KEY", "ALLOW_LIVE_PAYMENTS",
    ] as const) {
      if (env[k]) p.push(`${k} must be unset in hosted test mode.`);
    }
    return p;
  }

  if (env.STRIPE_SECRET_KEY) {
    if (!env.STRIPE_SECRET_KEY.startsWith("sk_test_") && env.ALLOW_LIVE_PAYMENTS !== "1")
      p.push("STRIPE_SECRET_KEY is a live key; live payments are disabled.");
    if (!env.STRIPE_WEBHOOK_SECRET)
      p.push("STRIPE_WEBHOOK_SECRET is missing.");
  }

  if (!env.RPC_URL) p.push("RPC_URL is missing.");
  else if (isLocalUrl(env.RPC_URL)) p.push("RPC_URL points at a local chain.");

  for (const k of ["RELAYER_PRIVATE_KEY", "MINTER_PRIVATE_KEY", "MATCH_SETTLER_PRIVATE_KEY"] as const) {
    const v = env[k];
    if (!v) p.push(`${k} is missing.`);
    else if (!PRIVKEY.test(v)) p.push(`${k} must be a 0x-prefixed 32-byte hex key.`);
    else if (ANVIL_KEYS.has(v.toLowerCase()))
      p.push(`${k} is a publicly known Anvil key.`);
  }

  const keys = [env.RELAYER_PRIVATE_KEY, env.MINTER_PRIVATE_KEY, env.MATCH_SETTLER_PRIVATE_KEY]
    .filter(Boolean).map((k) => k!.toLowerCase());
  if (new Set(keys).size !== keys.length)
    p.push("RELAYER_PRIVATE_KEY, MINTER_PRIVATE_KEY and MATCH_SETTLER_PRIVATE_KEY must be different keys.");

  if (env.MATCH_REWARDS_JSON) {
    try { JSON.parse(env.MATCH_REWARDS_JSON); }
    catch { p.push("MATCH_REWARDS_JSON is not valid JSON."); }
  }
  return p;
}

export function assertProductionReady(env: NodeJS.ProcessEnv) {
  if (!isProduction(env)) return;
  const p = productionProblems(env);
  if (p.length) throw new Error(`Refusing to start in production:\n - ${p.join("\n - ")}`);
}