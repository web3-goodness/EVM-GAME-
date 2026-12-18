import path from "node:path";
import Stripe from "stripe";
import { createApp } from "./app.ts";
import { DuelService } from "./duel.ts";
import { WarLiveService } from "./warlive.ts";
import { ShooterLiveService } from "./shooterLive.ts";
import { createEmailer } from "./email.ts";
import { createChainMinter, type GemMinter } from "./minter.ts";
import { createGameRelay, type GameRelay } from "./relay.ts";
import { Store } from "./store.ts";
import { WalletVault } from "./wallet.ts";
import { assertProductionReady, isHostedTest, isProduction, webOrigins } from "./config.ts";
import { createMatchSettlerChain, MatchSettler, matchRewardRules } from "./matchRewards.ts";

const env = process.env;
// In production, refuse to start with an unsafe configuration (missing keys, dev email, local chain...).
try {
  assertProductionReady(env);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const production = isProduction(env);
const hostedTestMode = isHostedTest(env);
const port = Number(env.PORT ?? 8787);
const origins = webOrigins(env);
const webUrl = origins[0];
const trustProxy = env.TRUST_PROXY ? (/^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY) : production ? 1 : undefined;

// Accounts always run. Gem purchases need a chain; skip them if it isn't reachable, so sign-in still works.
const store = new Store(env.DATA_DIR ? path.join(env.DATA_DIR, "empire-wars.db") : "empire-wars.db");
const emailer = createEmailer(env);
const vault = new WalletVault(env);
let minter: GemMinter | undefined;
if (!hostedTestMode) {
  try {
    minter = await createChainMinter(env);
  } catch (e) {
    console.warn(`Gem purchases disabled: ${(e as Error).message}`);
  }
}
let relay: GameRelay | undefined;
if (!hostedTestMode) {
  try {
    relay = await createGameRelay(env, vault);
  } catch (e) {
    // The public game is unplayable without the chain: fail loudly in production instead of half-starting.
    if (production) {
      console.error(`Refusing to start in production: on-chain play unavailable: ${(e as Error).message}`);
      process.exit(1);
    }
    console.warn(`On-chain play disabled: ${(e as Error).message}`);
  }
}

const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : undefined;
const devFakePayments = !production && env.DEV_FAKE_PAYMENTS === "1" && Boolean(minter);

const app = createApp({ minter, store, emailer, vault, relay, webUrl, webOrigins: origins, trustProxy, stripe, stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET, devFakePayments, hostedTestMode });
const http = app.listen(port, () => {
  console.log(`Empire Wars server on http://localhost:${port}`);
  if (hostedTestMode) console.warn("HOSTED_TEST_MODE is temporary and unsuitable for a public production launch.");
  console.log(`Accounts: on (${hostedTestMode ? "temporary email verification bypass" : emailer.dev ? "dev email: codes are logged" : "email provider configured"})`);
  console.log(relay ? `On-chain play: on (custodial wallets, gas sponsored by ${relay.funder})` : "On-chain play: off (no chain).");
  console.log(
    !minter
      ? "Gem purchases: off (no chain)."
      : devFakePayments
        ? "Gem purchases: DEV_FAKE_PAYMENTS=1, credited without payment (local chain only)."
        : stripe
          ? "Gem purchases: card payments via Stripe."
          : "Gem purchases: no STRIPE_SECRET_KEY, card checkout disabled.",
  );
});

// Champion Duel (1v1): live matches over WebSocket, run and judged by this server.
// 1v1 stakes (resources and gems won and lost), settled on-chain through MatchRewards by a dedicated settler key.
const rules = matchRewardRules(env);
let settlerChain: Awaited<ReturnType<typeof createMatchSettlerChain>> | undefined;
if (!hostedTestMode) {
  try {
    settlerChain = await createMatchSettlerChain(env);
    console.log(`1v1 match rewards: on (settler ${settlerChain.settler})`);
  } catch (e) {
    if (production) {
      console.error(`Refusing to start in production: 1v1 match rewards unavailable: ${(e as Error).message}`);
      process.exit(1);
    }
    console.warn(`1v1 match rewards: off (${(e as Error).message})`);
  }
}
let duelService: DuelService | undefined;
let warService: WarLiveService | undefined;
const settler = new MatchSettler(store, settlerChain, (userId, msg) => {
  duelService?.notifyUser(userId, msg);
  warService?.notifyUser(userId, msg);
});
// pick up anything left pending by a restart or a chain outage
setInterval(() => void settler.run(), 30_000).unref();
void settler.run();
const stakes = { rules, settler, enabled: !hostedTestMode };

// In production only our web origins may open game sockets; locally any origin is fine.
const allowOrigin = production ? (o: string | undefined) => Boolean(o && origins.includes(o)) : undefined;
duelService = new DuelService({ store, minter, gemRewardsEnabled: !hostedTestMode, stakes }).attach(http, "/ws/duel", allowOrigin);
console.log(`Champion duels: /ws/duel`);
// Modern Warfare live 1v1: two real players matched, the battle run and judged here.
warService = new WarLiveService({ store, stakes }).attach(http, "/ws/war", allowOrigin);
console.log(`Modern Warfare live battles: /ws/war`);
new ShooterLiveService({ store }).attach(http, "/ws/shooter", allowOrigin);
console.log(`Modern Warfare shooter matches: /ws/shooter`);
