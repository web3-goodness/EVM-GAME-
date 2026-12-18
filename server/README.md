# Empire Wars: Game Server

Three jobs: **player accounts** (sign-up, email verification, profile, progress), **invisible on-chain play** (a custodial wallet per account, gas paid by the server) and **card payments → on-chain gems**.
Accounts always run. On-chain play and gem purchases need a chain, and are skipped automatically if none is reachable (so sign-in still works offline).

## Accounts

Secure email/username login with a SQLite users database (`node:sqlite`, no native build step).

- **Passwords**: hashed with scrypt (`node:crypto`), never stored in the clear; constant-time compare.
- **Sessions**: opaque Bearer tokens (sent as `Authorization: Bearer …`, kept in the browser's localStorage). 30-day expiry.
- **Email verification**: a 6-digit code. In dev there's no SMTP, so the code is logged and returned to the UI (`devCode`); set `EMAIL_PROVIDER` and wire a real sender in `email.ts` for production.
- **Onboarding/progress**: the client plays the intro 1v1 war locally and reports the result; the server records it and unlocks colony creation.
- **Protection**: per-IP rate limits on register/login/verify; reserved usernames; input validation; login never reveals whether an account exists.

| Endpoint | |
|---|---|
| `POST /api/account/register` `{email,username,password}` | create account → `{token, user, devCode?}` |
| `POST /api/account/verify` `{code}` · `POST /api/account/resend` | email verification (auth) |
| `POST /api/account/login` `{identifier,password}` · `POST /api/account/logout` | identifier = email or username |
| `GET /api/account/me` | current user (auth) |
| `PATCH /api/account/profile` `{displayName,avatar,country}` | profile (auth) |
| `POST /api/account/intro-war` `{won}` | record the gated first war, unlock colony (auth) |

> Dev storage is a local SQLite file (`DATA_DIR/empire-wars.db`, default `./`). For production, run behind HTTPS, move to a managed database and a KMS-held minter key, and plug a real email provider. Sessions are Bearer tokens in localStorage (fine pre-launch); same-origin httpOnly cookies are the hardening step.

## Invisible wallets (custodial play)

Players never see a wallet, seed phrase or gas fee, like a normal online game. Every account gets its own on-chain wallet when it is created. The server holds that wallet and sends the player's moves for them.

```
browser ─▶ POST /api/game/tx {contract, data} ─▶ allowlist ─▶ dry run ─▶ top up gas ─▶ sign with the player's key ─▶ chain
```

- **Keys**: one key per account, encrypted with AES-256-GCM under `WALLET_ENCRYPTION_KEY` and stored in SQLite. Each key is decrypted only to sign that player's transaction.
- **Allowlist**: the relay signs only game moves: `ColonyCore` foundColony/startUpgrade/sync, `Barracks` train/collect, `BattleEngine` attack, `Shop` buy/speed-ups/equip/unequip. Admin calls, `Gems` minting and unknown calldata are refused with 403.
- **Gates**: you must be signed in with a verified email and have finished the first war. Each user is limited to 120 moves a minute.
- **Errors**: each move is dry-run first, so a failure costs no gas. Solidity custom errors and Vyper revert strings come back as `{errorName, args}`, and the client shows them as friendly messages.
- **Gas**: a funder key (`RELAYER_PRIVATE_KEY`; Anvil account #1 locally) tops a player's wallet up with `GAS_TOPUP_ETH` when it falls below `GAS_MIN_ETH`. Gas is sent with 30% headroom over the estimate, because raids resolve with fresh randomness.
- **Ordering**: transactions run one at a time per key, so double clicks or two open tabs never cause nonce clashes.

| Endpoint | |
|---|---|
| `GET /api/game/info` | the signed-in player's game address and chain id (auth) |
| `POST /api/game/tx` `{contract, data}` | relay one allowed game move → `{hash, status, logs}` (auth) |

> Custody means **we hold players' keys**. Set a real 64-hex `WALLET_ENCRYPTION_KEY` before storing anything real; without it, an insecure built-in dev key is used and a warning is printed. In production, keep the master key in a KMS/HSM, back up the database and key separately, and get a security audit and legal advice on custody before real money is involved.

## Payments

Turns card payments into on-chain gems. This server is the only holder of the `Gems.vy` `MINTER_ROLE` key; the browser never mints.

```
player ─▶ POST /api/checkout ─▶ Stripe Checkout (card) ─▶ webhook ─▶ Gems.mint(player, gems, keccak(session id))
```

- **Replay-safe**: each Stripe session becomes one on-chain order id. `Gems.vy` rejects a second mint for the same order,
  so webhook retries and duplicates never double-credit.
- **Verified**: webhooks must carry a valid Stripe signature. The paid amount and currency must match the pack exactly.
- **Retries**: if the mint fails (RPC down, for example), the webhook answers 500 and Stripe retries it later.
- **Capped**: `Gems.vy` enforces a daily mint cap, which limits the damage if this server's key leaks.

## Run locally (no real payments)

```bash
npm install
cp .env.example .env        # DEV_FAKE_PAYMENTS=1: packs are credited at once, only allowed on chain 31337
npm run dev                 # http://localhost:8787
```
Needs Anvil running with the contracts deployed (see ../contracts). The Gems address is read from
`../web/src/config/deployments/<chainId>.json`, and the minter defaults to Anvil's deployer key on the local chain.

## Temporary Vercel + Render hosted test mode

For a hosted game test without contracts, RPC, email, payments, or blockchain keys, set `NODE_ENV=production` and
`HOSTED_TEST_MODE=1`. This mode skips all blockchain service initialization and match settlement. Ranked duel points,
XP and MMR still work; gem rewards and blockchain match rewards are unavailable. Registration and login remain
password-hashed and session-authenticated, but email ownership is not verified. **This bypass is temporary and is
not suitable for a public production launch. Disable it and restore the normal email verification configuration
before opening the game to the public.**

Render settings (root directory `server`): build command `npm install`, start command `npm start`, one instance, and a
persistent disk mounted at `/var/data`. Set:

```text
NODE_ENV=production
HOSTED_TEST_MODE=1
WALLET_ENCRYPTION_KEY=<64 hex characters>
DATA_DIR=/var/data
WEB_URL=https://<your-vercel-domain>
TRUST_PROXY=1
```

Generate `WALLET_ENCRYPTION_KEY` once with
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and keep it safe. Render supplies `PORT`.
Do not set `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM`, Stripe variables, `RPC_URL`, contract addresses, or
blockchain keys. Production configuration rejects email, payment and blockchain settings in this mode. Keep one
backend instance because live multiplayer matchmaking and sockets are in memory.

Vercel settings (root directory `web`): framework Vite, build command `npm run build`, output directory `dist`.
Set this public environment variable to the Render service origin:

```text
VITE_PAYMENT_SERVER=https://<your-render-service>.onrender.com
```

The frontend reads API requests from `VITE_PAYMENT_SERVER` and derives secure WebSocket URLs from that same origin.
Do not set `VITE_RPC_URL` for this no-blockchain test deployment. The exact Vercel origin must match the backend's
`WEB_URL`.

## Real card payments (Stripe test mode first)

1. Create a Stripe account and copy the **test** secret key to `STRIPE_SECRET_KEY`. Remove `DEV_FAKE_PAYMENTS`.
2. Forward webhooks: `stripe listen --forward-to localhost:8787/api/stripe/webhook`, then put the printed `whsec_…` in `STRIPE_WEBHOOK_SECRET`.
3. Pay with test card `4242 4242 4242 4242`.
4. For Base Sepolia or mainnet, set `RPC_URL`, a **dedicated** `MINTER_PRIVATE_KEY` (grant it only `MINTER_ROLE`), and `WEB_URL`.

| Endpoint | |
|---|---|
| `GET /api/health` | chain id, whether Stripe and dev payments are on |
| `GET /api/packs` | gem packs and prices (cents) |
| `POST /api/checkout` `{address, pack, returnUrl}` | `{url}` (Stripe) or `{credited}` (dev) |
| `POST /api/stripe/webhook` | Stripe events (raw body, signed) |

```bash
npm test         # 27 tests: accounts (hashing, rate limit, register/verify/login/onboarding) + custody (key encryption, relay allowlist, revert decoding, game gates) + payments (webhook signature, idempotency, amount checks, retry, dev-mode guard) — all offline
npm run typecheck
```

> Before taking real money: use Stripe live keys, keep the minter key in a KMS or HSM, add rate limiting and a database
> of orders for support/refunds, and get legal and tax advice on selling virtual currency in your markets.
