import path from "node:path";
import Stripe from "stripe";
import { createApp } from "./app.ts";
import { DuelService } from "./duel.ts";
import { createEmailer } from "./email.ts";
import { createChainMinter, type GemMinter } from "./minter.ts";
import { createGameRelay, type GameRelay } from "./relay.ts";
import { Store } from "./store.ts";
import { WalletVault } from "./wallet.ts";

const env = process.env;
const port = Number(env.PORT ?? 8787);
const webUrl = env.WEB_URL ?? "http://localhost:5173";

// Accounts always run. Gem purchases need a chain; skip them if it isn't reachable, so sign-in still works.
const store = new Store(env.DATA_DIR ? path.join(env.DATA_DIR, "empire-wars.db") : "empire-wars.db");
const emailer = createEmailer(env);
const vault = new WalletVault(env);
let minter: GemMinter | undefined;
try {
  minter = await createChainMinter(env);
} catch (e) {
  console.warn(`Gem purchases disabled: ${(e as Error).message}`);
}
let relay: GameRelay | undefined;
try {
  relay = await createGameRelay(env, vault);
} catch (e) {
  console.warn(`On-chain play disabled: ${(e as Error).message}`);
}

const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : undefined;
const devFakePayments = env.DEV_FAKE_PAYMENTS === "1" && Boolean(minter);

const app = createApp({ minter, store, emailer, vault, relay, webUrl, stripe, stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET, devFakePayments });
const http = app.listen(port, () => {
  console.log(`Empire Wars server on http://localhost:${port}`);
  console.log(`Accounts: on (${emailer.dev ? "dev email: codes are logged" : "email provider configured"})`);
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
new DuelService({ store, minter }).attach(http);
console.log(`Champion duels: ws://localhost:${port}/ws/duel`);
