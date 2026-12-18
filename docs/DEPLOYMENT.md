# Deploying Empire Wars

Three parts, deployed in this order. Each step needs your accounts and approval; nothing here has been run.

1. **Contracts** on a public testnet (Base Sepolia, chain 84532).
2. **Game server** (`server/`) on Fly.io: accounts, custodial wallets, gas relay, Champion Duel and live
   Modern Warfare WebSockets, SQLite on a persistent volume.
3. **Web client** (`web/`) on Vercel.

Vercel cannot host the game server: it needs always-on WebSockets and a persistent disk.

## Temporary hosted test deployment (Vercel + Render)

To test accounts and live multiplayer without deploying contracts, connecting to a blockchain, enabling payments,
or configuring an email provider, deploy the backend to Render and frontend to Vercel as below. This mode bypasses
email ownership verification, so it is temporary and unsuitable for a public production launch. Turn it off and
restore the normal production OTP/email settings before making the game public.

Render:

- Root directory: `server`
- Build command: `npm install`
- Start command: `npm start`
- Node.js: 22.13 or newer (the server package declares `engines.node >=22.13`)
- Persistent disk mount path: `/var/data`; keep one backend instance for multiplayer WebSockets.
- Environment variables:

```text
NODE_ENV=production
HOSTED_TEST_MODE=1
WALLET_ENCRYPTION_KEY=<64 hex characters>
DATA_DIR=/var/data
WEB_URL=https://<your-vercel-domain>
TRUST_PROXY=1
```

Render supplies `PORT`. Generate the wallet key once with
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and retain it with the persistent database.
Do not configure email credentials, Stripe, RPC, contract addresses, or blockchain private keys. The backend rejects
these settings while hosted-test mode is enabled. It still provides authentication, profiles, matchmaking, battle
results, rankings, XP, points and MMR; gem rewards and on-chain match settlements are disabled.

Vercel:

- Root directory: `web`
- Build command: `npm run build`
- Output directory: `dist`
- Environment variable:

```text
VITE_PAYMENT_SERVER=https://<your-render-service>.onrender.com
```

`VITE_PAYMENT_SERVER` is the existing frontend variable for its API base; the frontend derives `wss://` multiplayer
URLs from it. Do not configure `VITE_RPC_URL` for this no-blockchain mode. Set `WEB_URL` to the exact Vercel origin.

---

## 1. Contracts (Base Sepolia)

Prepare three separate keys (never reuse the Anvil dev keys):

| Key | Purpose | Funding |
|---|---|---|
| Deployer | deploys and owns admin roles | testnet ETH for deployment |
| Relayer (`RELAYER_PRIVATE_KEY`) | tops up players' wallets with gas | testnet ETH, refilled over time |
| Minter (`MINTER_PRIVATE_KEY`) | holds only Gems `MINTER_ROLE` | a little testnet ETH |
| Settler (`MATCH_SETTLER_PRIVATE_KEY`) | holds only `SETTLER_ROLE` on MatchRewards (1v1 results) | a little testnet ETH |

```sh
cd contracts
sh script/build-huff.sh
forge build
cast wallet import deployer --interactive          # stores the deployer key encrypted, never in a file
GEMS_MINTER=<minter address> MATCH_SETTLER=<settler address> \
  forge script script/Deploy.s.sol --rpc-url base_sepolia --broadcast --account deployer
```

This writes `web/src/config/deployments/84532.json`. The server and the web client both read that file, so
they always use the same addresses. Keep it in the repository; rebuild and redeploy both after any redeploy.

1v1 match results: `MatchRewards` moves resources and gems between the two players' colonies after a completed
Champion Duel or live Modern Warfare match. It settles each match id once, caps every amount (winner at most
200 gold / 200 food / 150 iron / 30 gems, loser at most 100 / 100 / 80 / 15; the admin can change caps with
`setCaps`) and checks colony ownership. The settler key can do nothing else.

Randomness: the deployment uses `InstantRandomness` (Huff), which is acceptable on a testnet only.
A mainnet launch needs a verifiable randomness source (VRF) and an audit.

## 2. Game server (Fly.io)

Requirements: Node 24 (see `Dockerfile.server`), one always-on machine (the matchmaking queues and live
matches are in memory, so do not scale to more than one), a 1 GB volume.

```sh
# from the repository root, after "forge build" (the image copies contracts/out for the ABIs)
fly launch --no-deploy --copy-config --name <app-name>
fly volumes create empire_data --size 1 --region <region>
fly secrets set \
  WEB_URL=https://<your-vercel-domain> \
  WALLET_ENCRYPTION_KEY=<64-hex secret> \
  EMAIL_PROVIDER=resend RESEND_API_KEY=<resend key> EMAIL_FROM="Empire Wars <no-reply@<your-domain>>" \
  RPC_URL=https://sepolia.base.org \
  RELAYER_PRIVATE_KEY=<relayer key> MINTER_PRIVATE_KEY=<minter key> MATCH_SETTLER_PRIVATE_KEY=<settler key> \
  DEPLOY_BLOCK=<block number of the contract deployment> \
  STRIPE_SECRET_KEY=sk_test_<...> STRIPE_WEBHOOK_SECRET=whsec_<...>
fly deploy
curl https://<app-name>.fly.dev/api/health
```

- `NODE_ENV=production`, `PORT=8080`, `DATA_DIR=/data` and `TRUST_PROXY=1` are set in `fly.toml`.
- Generate the wallet key once: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
  Store it in a password manager. **Changing or losing it makes every player wallet unreadable.**
- In production the server refuses to start if any setting is missing or unsafe, and lists what is wrong
  (names only, never values). The checks are in `server/src/config.ts`.
- HTTPS and secure WebSockets (`wss://`) are provided by Fly's proxy (`force_https`).
- Stripe webhook: in the Stripe test dashboard add `https://<app-name>.fly.dev/api/stripe/webhook` for
  `checkout.session.completed` and `checkout.session.async_payment_succeeded`, then set its signing secret
  as `STRIPE_WEBHOOK_SECRET`. Live keys (`sk_live_`) are refused unless `ALLOW_LIVE_PAYMENTS=1`; keep that
  unset until the security and legal review is done.
- Resend: verify your sending domain in Resend first, or verification emails will be refused.

1v1 rewards are tuned in `server/src/matchRewards.ts` (`DEFAULT_MATCH_REWARDS`) or, without a code change, with
`MATCH_REWARDS_JSON` (same shape, e.g. `{"win":{"resources":[80,80,50]},"pairDailyLimit":2}`). They stay inside the
contract caps.

Database: SQLite at `/data/empire-wars.db`. Schema changes are additive and applied at start-up
(`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN`). Back up:

- Fly takes daily volume snapshots (`fly volumes snapshots list`).
- On demand, or before each deploy: `fly ssh console -C "npm run backup --prefix /app/server"`, which writes
  a consistent copy to `/data/backups/` and keeps the newest 14.

## 3. Web client (Vercel)

Project settings (also in `web/vercel.json`):

| Setting | Value |
|---|---|
| Root Directory | `web` |
| Framework | Vite |
| Install Command | `npm ci` |
| Build Command | `npm run build` |
| Output Directory | `dist` |

Environment variables (Production). They are baked into the public bundle, so never put a secret here.

```
VITE_PAYMENT_SERVER=https://<app-name>.fly.dev
VITE_RPC_URL=https://sepolia.base.org
```

The client derives the WebSocket address from `VITE_PAYMENT_SERVER` (`https://` becomes `wss://`).
The server accepts browser requests and game sockets only from the origins in `WEB_URL`, so Vercel preview
URLs will not reach the production server; add a fixed preview domain to `WEB_URL` (comma-separated) if needed.

## Checks after deploying

1. `GET /api/health` shows `chainId: 84532`, `game: true`, `devFakePayments: false`.
2. Register with a real email address; the code arrives by email and is not shown on screen.
3. Enter your empire, found a colony, build the Iron Mine (20 s, then +160 iron/h).
4. Two accounts in two browsers: Modern Warfare PLAY and Champion Duel match each other.
