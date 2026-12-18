import { Router, type NextFunction, type Request, type Response } from "express";
import {
  RateLimiter,
  hashPassword,
  randomToken,
  sixDigitCode,
  validateEmail,
  validatePassword,
  validateUsername,
  verifyPassword,
} from "./auth.ts";
import type { Emailer } from "./email.ts";
import { Store, TakenError, type User } from "./store.ts";
import type { WalletVault } from "./wallet.ts";

/** Public shape sent to the browser. */
const publicUser = (u: User) => ({
  id: u.id,
  email: u.email,
  username: u.username,
  emailVerified: u.emailVerified,
  displayName: u.displayName,
  avatar: u.avatar,
  country: u.country,
  walletAddress: u.walletAddress,
  stats: { introWars: u.introWars, wins: u.wins, losses: u.losses },
  colonyUnlocked: u.colonyUnlocked,
});

// Extend Express' Request with the fields requireAuth attaches.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
      token?: string;
    }
  }
}

export const AVATARS = ["raven", "lion", "wolf", "dragon", "bear", "eagle", "stag", "boar"];

export interface AccountsOptions {
  store: Store;
  emailer: Emailer;
  vault: WalletVault;
  hostedTestMode?: boolean;
}

export function accountsRouter({ store, emailer, vault, hostedTestMode = false }: AccountsOptions): Router {
  const router = Router();
  const ip = (req: Request) => req.ip ?? "unknown";

  /** Every account owns a server-held wallet. Accounts made before custody existed get one on next sign-in. */
  const ensureWallet = (user: User): User => {
    if (store.walletEncFor(user.id)) return user;
    const w = vault.create();
    return store.setCustodialWallet(user.id, w.address, w.enc);
  };

  // Brute-force protection on the sensitive routes.
  const registerLimit = new RateLimiter(10, 60 * 60 * 1000); // 10 sign-ups / hour / IP
  const loginLimit = new RateLimiter(10, 15 * 60 * 1000); // 10 attempts / 15 min / IP
  const codeLimit = new RateLimiter(20, 15 * 60 * 1000); // verify + resend
  const userCodeLimit = new RateLimiter(8, 15 * 60 * 1000); // wrong-code guesses per account, whatever the IP

  const sendCode = async (user: User) => {
    const code = sixDigitCode();
    store.createEmailToken(user.id, code);
    try {
      await emailer.sendVerification(user.email, code);
      return { code, sent: true };
    } catch (e) {
      console.error(`Verification email to user ${user.id} failed: ${(e as Error).message}`);
      return { code, sent: false };
    }
  };

  // -------------------------------------------------------- register
  router.post("/register", async (req: Request, res: Response) => {
    if (!registerLimit.take(ip(req))) return void res.status(429).json({ error: "Too many sign-ups from here. Try again later." });
    const { email, username, password } = (req.body ?? {}) as Record<string, unknown>;
    const problem = validateEmail(email) ?? validateUsername(username) ?? validatePassword(password);
    if (problem) return void res.status(400).json({ error: problem });

    let user: User;
    try {
      user = store.createUser({
        email: (email as string).trim(),
        username: (username as string).trim(),
        passwordHash: await hashPassword(password as string),
        emailVerified: hostedTestMode,
      });
    } catch (e) {
      if (e instanceof TakenError) {
        return void res.status(409).json({ error: e.field === "email" ? "An account with this email already exists." : "That username is taken." });
      }
      throw e;
    }

    user = ensureWallet(user);
    const verification = hostedTestMode ? undefined : await sendCode(user);
    const token = randomToken();
    store.createSession(user.id, token);
    // In dev we return the code so the UI can show it; a real deployment emails it and never returns it.
    res.status(201).json({
      token,
      user: publicUser(user),
      emailSent: verification?.sent ?? false,
      ...(!hostedTestMode && emailer.dev && verification ? { devCode: verification.code } : {}),
    });
  });

  // -------------------------------------------------------- email verification
  router.post("/verify", requireAuth(store), (req: Request, res: Response) => {
    if (hostedTestMode) return void res.status(410).json({ error: "Email verification is disabled in hosted test mode." });
    if (!codeLimit.take(ip(req))) return void res.status(429).json({ error: "Too many attempts. Try again later." });
    const { code } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) return void res.status(400).json({ error: "Enter the 6-digit code." });
    if (!userCodeLimit.take(`u:${req.user!.id}`)) return void res.status(429).json({ error: "Too many attempts. Try again later." });
    if (!store.verifyEmailToken(req.user!.id, code)) return void res.status(400).json({ error: "That code is wrong or expired." });
    res.json({ user: publicUser(store.getUserById(req.user!.id)!) });
  });

  router.post("/resend", requireAuth(store), async (req: Request, res: Response) => {
    if (hostedTestMode) return void res.status(410).json({ error: "Email verification is disabled in hosted test mode." });
    if (!codeLimit.take(ip(req))) return void res.status(429).json({ error: "Too many requests. Try again later." });
    if (req.user!.emailVerified) return void res.status(400).json({ error: "Your email is already verified." });
    const { code, sent } = await sendCode(req.user!);
    if (!sent) return void res.status(502).json({ error: "We couldn't send the email. Try again in a minute." });
    res.json({ ok: true, ...(emailer.dev ? { devCode: code } : {}) });
  });

  // -------------------------------------------------------- login / logout
  router.post("/login", async (req: Request, res: Response) => {
    if (!loginLimit.take(ip(req))) return void res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    const { identifier, password } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof identifier !== "string" || typeof password !== "string") return void res.status(400).json({ error: "Enter your email/username and password." });

    const found = store.passwordHashFor(identifier);
    // Always run a hash comparison so timing doesn't reveal whether the account exists.
    const ok = await verifyPassword(password, found?.hash ?? "scrypt$16384$00$00");
    if (!found || !ok) return void res.status(401).json({ error: "Wrong email/username or password." });

    if (hostedTestMode) store.markEmailVerified(found.id);
    const token = randomToken();
    store.createSession(found.id, token);
    loginLimit.reset(ip(req));
    res.json({ token, user: publicUser(ensureWallet(store.getUserById(found.id)!)) });
  });

  router.post("/logout", requireAuth(store), (req: Request, res: Response) => {
    store.deleteSession(req.token!);
    res.json({ ok: true });
  });

  // -------------------------------------------------------- profile & progress (all require a session)
  router.get("/me", requireAuth(store), (req: Request, res: Response) => {
    res.json({ user: publicUser(ensureWallet(req.user!)) });
  });

  router.patch("/profile", requireAuth(store), (req: Request, res: Response) => {
    const { displayName, avatar, country } = (req.body ?? {}) as Record<string, unknown>;
    if (displayName !== undefined && (typeof displayName !== "string" || displayName.trim().length < 2 || displayName.length > 30))
      return void res.status(400).json({ error: "Display name must be 2–30 characters." });
    if (avatar !== undefined && (typeof avatar !== "string" || !AVATARS.includes(avatar)))
      return void res.status(400).json({ error: "Pick one of the available avatars." });
    if (country !== undefined && country !== null && (typeof country !== "string" || country.length > 56))
      return void res.status(400).json({ error: "Invalid country." });
    const user = store.updateProfile(req.user!.id, {
      displayName: displayName === undefined ? undefined : (displayName as string).trim(),
      avatar: avatar as string | undefined,
      country: country as string | null | undefined,
    });
    res.json({ user: publicUser(user) });
  });

  /** The client simulates the intro war (same engine as the game) and reports the outcome; this unlocks colony creation. */
  router.post("/intro-war", requireAuth(store), (req: Request, res: Response) => {
    if (!req.user!.emailVerified) return void res.status(403).json({ error: "Verify your email first." });
    const { won } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof won !== "boolean") return void res.status(400).json({ error: "Missing result." });
    res.json({ user: publicUser(store.recordIntroWar(req.user!.id, won)) });
  });

  router.get("/avatars", (_req, res) => res.json({ avatars: AVATARS }));

  return router;
}

/** Express middleware: requires a valid Bearer session token and attaches req.user. */
export function requireAuth(store: Store) {
  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const user = token ? store.userForSession(token) : undefined;
    if (!user) return void res.status(401).json({ error: "Please sign in." });
    req.user = user;
    req.token = token;
    next();
  };
}
