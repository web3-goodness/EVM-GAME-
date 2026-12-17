// Production start-up checks. In production (NODE_ENV=production) the server refuses to start unless every
// security-relevant setting is present and sane. Errors name the variable, never its value, so secrets never
// reach the logs. Local development (no NODE_ENV=production) keeps its friendly defaults.

export const isProduction = (env: NodeJS.ProcessEnv) => env.NODE_ENV === "production";

const HEX32 = /^[0-9a-fA-F]{64}$/;
const PRIVKEY = /^0x[0-9a-fA-F]{64}$/;
const ANVIL_KEYS = new Set([
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
]);
const isLocalUrl = (u: string) => /^(https?|wss?):\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(u);

/** Exact origins allowed to call the API (CORS). WEB_URL may list several, comma-separated. */
export function webOrigins(env: NodeJS.ProcessEnv): string[] {
  return (env.WEB_URL ?? "http://localhost:5173")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/** Everything wrong with a production configuration; empty means it may start. */
export function productionProblems(env: NodeJS.ProcessEnv): string[] {
  const p: string[] = [];
  if (!env.WALLET_ENCRYPTION_KEY) p.push("WALLET_ENCRYPTION_KEY is missing (64 hex chars). Without it player wallets would use the insecure dev key.");
  else if (!HEX32.test(env.WALLET_ENCRYPTION_KEY)) p.push("WALLET_ENCRYPTION_KEY must be exactly 64 hex characters.");

  if (env.EMAIL_PROVIDER !== "resend") p.push('EMAIL_PROVIDER must be "resend": production needs real email verification.');
  else {
    if (!env.RESEND_API_KEY) p.push("RESEND_API_KEY is missing.");
    if (!env.EMAIL_FROM) p.push('EMAIL_FROM is missing (e.g. "Empire Wars <no-reply@yourdomain.com>").');
  }

  const origins = webOrigins(env);
  if (!env.WEB_URL) p.push("WEB_URL is missing (your Vercel domain, e.g. https://empire-wars.vercel.app).");
  if (env.WEB_URL) for (const o of origins) {
    if (!/^https:\/\/[^/*]+$/.test(o)) p.push(`WEB_URL entry "${o}" must be an exact https origin (no wildcards, no path).`);
  }

  if (!env.DATA_DIR) p.push("DATA_DIR is missing: point it at the persistent volume so the database survives restarts.");
  if (env.DEV_FAKE_PAYMENTS) p.push("DEV_FAKE_PAYMENTS must not be set in production.");

  if (env.STRIPE_SECRET_KEY) {
    if (!env.STRIPE_SECRET_KEY.startsWith("sk_test_") && env.ALLOW_LIVE_PAYMENTS !== "1")
      p.push("STRIPE_SECRET_KEY is a live key. Live payments stay off until security and legal review; set ALLOW_LIVE_PAYMENTS=1 only after that.");
    if (!env.STRIPE_WEBHOOK_SECRET) p.push("STRIPE_WEBHOOK_SECRET is missing (checkout without signed webhooks would never credit gems).");
  }

  // The public game needs a public chain. Local Anvil and its well-known keys are never allowed.
  if (!env.RPC_URL) p.push("RPC_URL is missing (public testnet RPC endpoint).");
  else if (isLocalUrl(env.RPC_URL)) p.push("RPC_URL points at a local chain; public players need a public network.");
  for (const k of ["RELAYER_PRIVATE_KEY", "MINTER_PRIVATE_KEY", "MATCH_SETTLER_PRIVATE_KEY"] as const) {
    const v = env[k];
    if (!v) p.push(`${k} is missing.`);
    else if (!PRIVKEY.test(v)) p.push(`${k} must be a 0x-prefixed 32-byte hex key.`);
    else if (ANVIL_KEYS.has(v.toLowerCase())) p.push(`${k} is a publicly known Anvil key.`);
  }
  const keys = [env.RELAYER_PRIVATE_KEY, env.MINTER_PRIVATE_KEY, env.MATCH_SETTLER_PRIVATE_KEY].filter(Boolean).map((k) => k!.toLowerCase());
  if (new Set(keys).size !== keys.length)
    p.push("RELAYER_PRIVATE_KEY, MINTER_PRIVATE_KEY and MATCH_SETTLER_PRIVATE_KEY must be different keys (least privilege).");
  if (env.MATCH_REWARDS_JSON) {
    try {
      JSON.parse(env.MATCH_REWARDS_JSON);
    } catch {
      p.push("MATCH_REWARDS_JSON is not valid JSON.");
    }
  }
  return p;
}

/** Throws (listing every problem) if this is production and the configuration is unsafe. */
export function assertProductionReady(env: NodeJS.ProcessEnv) {
  if (!isProduction(env)) return;
  const p = productionProblems(env);
  if (p.length) throw new Error(`Refusing to start in production:\n - ${p.join("\n - ")}`);
}
