import { randomUUID } from "node:crypto";
import cors from "cors";
import express, { type Request, type Response } from "express";
import type Stripe from "stripe";
import { getAddress, isAddress } from "viem";
import { accountsRouter, requireAuth } from "./accounts.ts";
import { DUEL_REWARDS } from "./duel.ts";
import type { Emailer } from "./email.ts";
import { gameRouter } from "./game.ts";
import { LOCAL_CHAIN_ID, type GemMinter } from "./minter.ts";
import { GEM_PACKS, packById } from "./packs.ts";
import type { GameRelay } from "./relay.ts";
import type { Store } from "./store.ts";
import type { WalletVault } from "./wallet.ts";

export interface AppOptions {
  webUrl: string;
  /** Exact origins allowed by CORS (defaults to [webUrl]). */
  webOrigins?: string[];
  /** Express "trust proxy": the number of proxy hops in front of the server (1 on Fly/Render/Railway). */
  trustProxy?: number | string;
  /** Chain minter for gem purchases. Omit to run an accounts-only server. */
  minter?: GemMinter;
  /** User accounts (auth, profile, progress). Omit to run a payments-only server. */
  store?: Store;
  emailer?: Emailer;
  /** Encrypts players' custodial wallet keys. Required with `store`. */
  vault?: WalletVault;
  /** Signs game actions with players' custodial wallets. Needs a chain; omit to disable on-chain play. */
  relay?: GameRelay;
  stripe?: Stripe;
  stripeWebhookSecret?: string;
  /** Credit gems without payment (local chain only). */
  devFakePayments?: boolean;
  /** Temporary test deployment: no email, payments, or blockchain services. */
  hostedTestMode?: boolean;
}

export function createApp({ minter, store, emailer, vault, relay, webUrl, webOrigins, trustProxy, stripe, stripeWebhookSecret, devFakePayments, hostedTestMode = false }: AppOptions) {
  const fake = Boolean(devFakePayments);
  if (hostedTestMode && (minter || relay || stripe || stripeWebhookSecret || devFakePayments))
    throw new Error("Hosted test mode cannot start with blockchain services or payments enabled.");
  if (fake && !minter) throw new Error("DEV_FAKE_PAYMENTS needs a chain minter.");
  if (fake && minter!.chainId !== LOCAL_CHAIN_ID) {
    throw new Error(`DEV_FAKE_PAYMENTS is only allowed on the local chain (${LOCAL_CHAIN_ID}), not ${minter!.chainId}.`);
  }
  const app = express();
  app.disable("x-powered-by");
  // Trust only the known proxy hop(s): trusting every X-Forwarded-For entry would let clients fake their IP and
  // dodge the rate limits. Locally only loopback proxies are trusted.
  app.set("trust proxy", trustProxy ?? "loopback");
  const origins = webOrigins?.length ? webOrigins : [webUrl];
  app.use(cors({ origin: origins.length === 1 ? origins[0] : origins }));

  // Stripe signs the raw body, so this route must be registered before express.json().
  if (minter)
    app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), async (req: Request, res: Response) => {
    if (!stripe || !stripeWebhookSecret) return void res.status(503).json({ error: "Stripe is not configured" });
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body as Buffer, req.header("stripe-signature") ?? "", stripeWebhookSecret);
    } catch {
      return void res.status(400).json({ error: "Invalid signature" });
    }
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object;
      if (session.payment_status !== "paid") return void res.json({ received: true, pending: true });
      const pack = packById(session.metadata?.pack);
      const to = session.metadata?.address;
      if (!pack || !to || !isAddress(to)) {
        console.error(`Session ${session.id}: bad metadata`, session.metadata);
        return void res.json({ received: true, ignored: true }); // nothing to retry
      }
      if (session.amount_total !== pack.cents || session.currency !== "usd") {
        console.error(`Session ${session.id}: paid ${session.amount_total} ${session.currency}, pack costs ${pack.cents} usd`);
        return void res.json({ received: true, ignored: true });
      }
      try {
        const minted = await minter.mint(getAddress(to), pack.gems, `stripe:${session.id}`);
        console.log(`Session ${session.id}: ${minted ? "minted" : "already minted"} ${pack.gems} gems to ${to}`);
      } catch (e) {
        console.error(`Session ${session.id}: mint failed`, e);
        return void res.status(500).json({ error: "Mint failed" }); // Stripe retries the webhook
      }
    }
    res.json({ received: true });
  });

  app.use(express.json({ limit: "10kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      chainId: relay?.chainId ?? minter?.chainId ?? null,
      stripe: Boolean(stripe),
      devFakePayments: fake,
      accounts: Boolean(store),
      game: Boolean(relay),
      hostedTestMode,
      gemPurchasesAvailable: fake || Boolean(minter && stripe),
      gemRewardsAvailable: Boolean(minter && !hostedTestMode),
    });
  });

  if (store && emailer && vault) app.use("/api/account", accountsRouter({ store, emailer, vault, hostedTestMode }));
  if (store && relay) app.use("/api/game", gameRouter({ store, relay }));

  // Champion Duel (1v1) record and ranking. The fights themselves run over the /ws/duel WebSocket.
  if (store) {
    app.get("/api/duel/profile", requireAuth(store), (req: Request, res: Response) => {
      res.json({ profile: store.duelProfile(req.user!.id), rewards: DUEL_REWARDS });
    });
    app.get("/api/duel/leaderboard", (_req, res) => {
      res.json({ leaders: store.duelLeaderboard(20) });
    });
    app.get("/api/shooter/profile", requireAuth(store), (req: Request, res: Response) => {
      res.json({
        profile: store.shooterProfile(req.user!.id),
        matches: store.shooterMatchHistory(req.user!.id),
      });
    });
  }

  app.get("/api/packs", (_req, res) => {
    res.json(GEM_PACKS);
  });

  app.post("/api/checkout", async (req: Request, res: Response) => {
    if (!minter) return void res.status(503).json({ error: "Gem purchases are not available on this server" });
    const { address, pack: packId, returnUrl } = (req.body ?? {}) as { address?: unknown; pack?: unknown; returnUrl?: unknown };
    const pack = packById(packId);
    if (typeof address !== "string" || !isAddress(address)) return void res.status(400).json({ error: "Invalid wallet address" });
    if (!pack) return void res.status(400).json({ error: "Unknown gem pack" });
    const to = getAddress(address);

    if (fake) {
      try {
        await minter.mint(to, pack.gems, `dev:${randomUUID()}`);
      } catch (e) {
        console.error("Dev mint failed", e);
        return void res.status(500).json({ error: "Mint failed. Is the chain running?" });
      }
      return void res.json({ credited: pack.gems });
    }

    if (!stripe) return void res.status(503).json({ error: "Card payments are not configured on this server" });
    // Only send buyers back to our own site.
    const back = typeof returnUrl === "string" && returnUrl.startsWith(webUrl) ? returnUrl : webUrl;
    const sep = back.includes("?") ? "&" : "?";
    try {
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: pack.cents,
              product_data: { name: `${pack.gems.toLocaleString("en-US")} Gems`, description: "Empire Wars in-game currency" },
            },
          },
        ],
        metadata: { address: to, pack: pack.id },
        success_url: `${back}${sep}checkout=success`,
        cancel_url: `${back}${sep}checkout=cancel`,
      });
      res.json({ url: session.url });
    } catch (e) {
      console.error("Stripe checkout failed", e);
      res.status(502).json({ error: "Could not start checkout" });
    }
  });

  return app;
}
