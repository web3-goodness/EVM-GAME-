import { Router, type Request, type Response } from "express";
import { requireAuth } from "./accounts.ts";
import { RateLimiter } from "./auth.ts";
import { RelayError, type GameRelay } from "./relay.ts";
import type { Store } from "./store.ts";

// JSON can't carry bigints (revert args such as amounts), so send them as strings.
const jsonSafe = (args: unknown[]) => args.map((a) => (typeof a === "bigint" ? a.toString() : a));

/** Game actions signed by the player's custodial wallet. The browser builds calldata; the server checks and signs it. */
export function gameRouter({ store, relay }: { store: Store; relay: GameRelay }): Router {
  const router = Router();
  const txLimit = new RateLimiter(120, 60 * 1000); // per player per minute

  router.get("/info", requireAuth(store), (req: Request, res: Response) => {
    res.json({ address: req.user!.walletAddress, chainId: relay.chainId });
  });

  router.post("/tx", requireAuth(store), async (req: Request, res: Response) => {
    const user = req.user!;
    if (!txLimit.take(user.id)) return void res.status(429).json({ error: "Slow down a little, commander." });
    if (!user.emailVerified) return void res.status(403).json({ error: "Verify your email first." });
    // The onboarding gate, enforced here and not only in the UI: no colony until the first war is fought.
    if (!user.colonyUnlocked) return void res.status(403).json({ error: "Win or finish your first war to unlock your colony." });
    const enc = store.walletEncFor(user.id);
    if (!enc) return void res.status(409).json({ error: "Your account has no wallet yet. Sign in again." });

    const { contract, data } = (req.body ?? {}) as { contract?: unknown; data?: unknown };
    try {
      res.json(await relay.send(enc, contract as string, data as `0x${string}`));
    } catch (e) {
      if (e instanceof RelayError) {
        return void res.status(e.status).json({ error: e.message, errorName: e.errorName, args: jsonSafe(e.args) });
      }
      console.error("Relay failure", e);
      res.status(502).json({ error: "The network didn't accept that action. Try again." });
    }
  });

  return router;
}
