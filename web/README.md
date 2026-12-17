# Empire Wars: Web Client

React + Phaser (isometric colony view) + viem. Premium "dark war-room" theme (gold on slate, serif display type).

## Onboarding flow

New players don't jump straight into a colony. The app is an account-gated funnel (all backed by the game server in `../server`):

1. **Create account / sign in** — email, username, password (secure login; see the server README).
2. **Verify email** — a 6-digit code (shown on screen in dev).
3. **Set up commander** — display name, crest/avatar, optional country.
4. **Lobby** — your profile and record. Colony creation is **locked**.
5. **First war**: a quick-match 1v1 against a stand-in opponent, fought as a **commanded 3D battle** (see below). Finishing it (win or lose) **unlocks** colony creation.
6. **Your empire** — **Enter your empire** connects to the chain with the account's own invisible wallet: no wallet popups, no gas, no addresses. The HUD shows **Online · @username**. Every move goes through the game server's relay (`POST /api/game/tx`). If no chain is running, you get the offline demo instead.

Account state lives in `src/account/` (`api.ts`, `useAccount.ts`); the screens are in `src/ui/account/`. The intro war reuses `game/battle.ts` + `scene/BattleScene.ts`.

> The web client needs the game server running for sign-in (`cd ../server && npm run dev`). The server provides accounts even when no blockchain is running.

## Commanded 3D battles

The first war is a real-time battle you command, rendered in 3D with three.js (code-split: it loads only when a
battle starts).

- **You command, the simulation decides.** `src/game/tactics.ts` is a deterministic fixed-tick simulation
  (10 ticks/s, integer maths, seeded RNG). Your inputs are recorded: deploy a squad (where, when, how many), and
  orders per squad: **Charge**, **Hold**, **Target** a building, **Retreat** (saves the troops), **War cry**
  (+40% damage, +30% speed for 8 s), or click the ground to **march** there. Same seed + same inputs = same result,
  so a server can replay a recorded battle to verify it (`replay()`). Battles last up to 2 minutes.
- **Rules:** troops deploy beyond the golden line; walls block melee until breached; archers shoot over walls;
  catapults smash walls and towers; the tower shoots back; the garrison defends. Stars: 50% destroyed, Town Hall,
  100%.
- **3D world (`src/three/`):** four battlefields (grassland, forest, snow, desert) with hills, a river or ice,
  forests, rocks and ruins, sky lighting and sun shadows. Buildings change with level: timber and thatch, then
  stone and tile, then a full castle keep with towers; walls go from palisade to stone curtain wall. Smoke, fire,
  collapse, arrows and boulders. Real textures from Poly Haven (CC0), in `public/textures` and `public/hdri`.
- **Soldiers:** stand-in 3D figures (mail, house-colour tabards, helmets, crested shields, spears, bows, mounted
  knights, catapults) with walk, attack, hit and death animations. **Mixamo** characters replace them automatically:
  see `public/models/README.md`.
- **Camera:** Overview, Tactical (follows the selected squad) and Cinematic (follows the action). Drag to rotate,
  right-drag to pan, scroll to zoom, WASD / Q / E on the keyboard.
- **Graphics:** Low / Medium / High (shadows, resolution, grass and tree density), remembered per browser.
- **Hotkeys:** 1–4 troop cards, Tab next squad, C charge, H hold, F target, R retreat, G war cry, Esc cancel.

Dev previews (only in `npm run dev`): `/?preview=battle&biome=forest&level=7` jumps straight into a battle
(`biome`: grassland, forest, snow, desert; `level` sets the enemy base level), `/?preview=crests` shows the crests.

Not yet 3D: the colony view and on-chain raid replays still use the 2D Phaser scenes. Making raids commanded
needs the server-verified replay plus a contract change; that is the next stage.

## Champion Duel (1v1)

A separate mode from colony warfare: **one warrior against one warrior**, third person, in the Royal Castle Arena.
Open it from the lobby ("Enter the arena").

- **Ranked 1v1 (online):** the **server runs the fight** (`server/src/duel.ts`, WebSocket `/ws/duel`, 30 ticks/s)
  using the shared simulation in `src/game/duel.ts`. Clients send numbered inputs; the server applies one per tick
  and acknowledges it. The client **predicts its own warrior** (replays unacknowledged inputs on top of the newest
  server snapshot and eases in corrections) and shows the rival 2 ticks behind, smoothed. The fight starts only
  when both players have loaded the arena (or after 20 s). Leaving forfeits; 3 leaves in a day pause ranked for
  2 minutes.
- **Badges and matchmaking:** Bronze, Silver, Gold, Platinum, Diamond, Legendary (III / II / I divisions) from battle
  points (`src/game/duelRank.ts`), plus a hidden Elo rating. The queue pairs the same division first, then widens
  (about ±1 division after 8 s, ±3 after 20 s, ±6 after 40 s, anyone after 60 s); latency also counts.
  Repeat pairings and early walkovers don't change ratings.
- **Movement:** free, anywhere in a 15 m-radius arena (walls stop you). The stick is analogue (walk, jog, run) and
  speed changes through acceleration, not snaps. Movement is relative to the camera. **Lock-on is optional and off
  by default**: it turns you and the camera toward the rival but never holds you near them; running while locked
  turns you to run. When the free camera loses the rival, an arrow at the screen edge points to them.
- **Training (practice):** six opponents, each a real fighting style: the Swordsman (balanced), Berserker
  (aggressive, axe), Guardian (defensive, walks in behind the shield), Duelist (fast, dodges), Spearman (keeps
  range, hit and run) and Champion (adapts, switches weapons). Pick one, then Easy / Medium / Hard / Perfect. There is
  no clock: a session ends when someone falls or you leave. The result screen shows damage, accuracy, blocks,
  parries, dodges, combos and duration, plus your record against that opponent this visit. Every bot obeys the same
  rules and sees only what a player sees. Runs in the browser; no rewards.
- **Fight length and balance:** health 280; unanswered hits in a row do less each (down to 55%), so a string can't
  delete you before you react; heavies recover slowly (punishable); holding the shield up slows stamina recovery,
  and a fresh guard can only parry once per 0.8 s (mashing the shield doesn't keep a parry window open). Ranked
  rounds are **5 minutes**; if nobody falls, more health left wins (within 1% is a draw). In simulation, skilled
  bot-vs-bot fights last 2-2.5 minutes and every weapon wins 44-52% against the others.
- **Weapons:** pick **one main weapon** (arming sword, longsword, bearded axe, war spear, war hammer); in the fight
  switch to any other with Switch / E / 1-5 (a draw-and-sheathe animation). Each has its own combo, reach, speed,
  guard and heavy attack. **Every champion carries a shield** on the left arm: hold to block (stamina per blow,
  axes drain more), tap just before a blow to **parry**.
- **Controls (hold, don't tap):** hold Attack to keep swinging (combos continue while stamina lasts), hold Heavy to
  charge (up to +50%) and release to strike, hold Shield to guard, hold Sprint to run (drains stamina).
  Desktop: WASD, left click / J attack, F / K heavy, right click shield, Shift sprint, C slide, Space jump, E or 1-5
  switch, Q lock-on, R camera reset, middle-drag camera. Touch: a round joystick (push further to walk, jog, run),
  buttons on the right, drag the screen to look around. Buttons use pointer capture and release on blur.
- **Rewards (ranked only, decided by the server):** win +30 battle points, +15 gems, +60 XP; loss -12 points, +25 XP;
  draw +5 points, +35 XP. Gems are minted on-chain to the player's custodial wallet with an order id derived from the
  match, so a match can't pay twice. Limits: gems for 10 wins a day; after 3 duels between the same two players in
  a day only XP is given; a walkover before 20 s pays nothing.
- **Performance:** no real-time point lights (glow sprites and floor light pools instead), only the two warriors
  cast shadows into a tight box that follows them, warrior meshes merged per material, shaders compiled before the
  fight, resolution adapts to hold 60 fps, Phaser loaded only for colony scenes. Graphics preset Low / Medium / High
  in the settings.

Dev previews: `/?preview=duel&weapon=sword&bot=perfect&opp=berserker` (straight into a training fight; `bot` is easy,
medium, hard or perfect; `opp` one of swordsman, berserker, guardian, duelist, spearman, champion), `/?preview=duelhub`.
To inspect a fight in a production build, set `localStorage["empire-wars:debug"] = "1"`: `window.__duel` then holds the
view and session.

## Credits

- Textures and skies: [Poly Haven](https://polyhaven.com) (CC0).
- Crests and UI icons: [game-icons.net](https://game-icons.net), licensed
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), by Lorc, Delapouite, Skoll, Felbrigg, HeavenlyDog
  and Caro Asercion.
- Soldier models (when added): [Mixamo](https://www.mixamo.com) by Adobe.

## Run the demo (no blockchain)

```bash
npm install
npm run dev
```
Open http://localhost:5173 and choose **Play demo**. The demo engine (`src/game/demoClient.ts`) follows the same
rules as the Solidity contracts and saves your colony in the browser. It includes 8 AI colonies to raid,
from *Mossy Hollow* (undefended) to *The Obsidian Crown* (a max-level fortress).
Demo mode starts you with 250 gems, and "buying" gem packs is free, so the shop can be tried end to end.

## Run against the real contracts (local chain)

Needs [Foundry](https://book.getfoundry.sh/getting-started/installation).

```bash
# terminal 1
anvil

# terminal 2
cd ../contracts
forge build
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80   # Anvil's public test key #0
cd ../web && npm run sync-abi    # refresh ABIs if contracts changed
npm run dev

# terminal 3: payment server, so the 💎 shop can sell gems (free on the local chain)
cd ../server && npm install && cp .env.example .env && npm run dev
```
Sign in, finish the first war, and press **Enter your empire**: you play on-chain through your account's custodial wallet, and the server pays the gas.
Developers can still pick **Developer: local chain, browser wallet** (shown if the online connection fails), which gives the browser a burner wallet funded by Anvil.
Deployment addresses are written to `src/config/deployments/<chainId>.json`.

> Restarting Anvil wipes the chain: redeploy and click **Leave**, then reconnect.

## Layout

| Path | What |
|---|---|
| `src/game/rules.ts` | Game formulas, a TypeScript mirror of `GameConfig.sol` / `ResourceLedger.sol` |
| `src/game/client.ts` | `GameClient` interface shared by demo and chain modes |
| `src/game/demoClient.ts` | In-browser engine |
| `src/game/chainClient.ts` | viem client: reads views; sends moves through the server relay (custodial) or a local burner key (dev); decodes custom errors |
| `src/game/battle.ts` | Exact mirror of `BattleMath.sol` + raid economy rules, with per-round frames for replays |
| `src/scene/ColonyScene.ts` | Phaser isometric scene with procedurally drawn buildings |
| `src/scene/BattleScene.ts` | Animated battle replay on the defender's base |
| `src/game/cosmetics.ts` | Cosmetic names/colors (ids match the on-chain catalog), gem packs, speed-up price formula |
| `src/ui/Shop.tsx` | Shop: cosmetics, wardrobe (equip per slot), gem packs; plus the "Finish now 💎" button |
| `src/ui/*` | HUD, building, barracks, attack (with scout odds), replay/report, leaderboard, battle log |

### Shop and gems
- 💎 in the HUD opens the shop. Building and barracks panels show **Finish now · 💎N** while a timer runs.
- Equipped cosmetics change the banner (Town Hall and Barracks flags), roofs, walls and your troops' color in battle replays.
- Chain mode: gem purchases go to the payment server (`VITE_PAYMENT_SERVER`, default `http://localhost:8787`).
  With Stripe configured, it returns a hosted checkout URL. The browser goes there and comes back with
  `?checkout=success`, and the game polls until the gems are minted. Buying items, speed-ups and equipping are
  normal transactions to `Shop.vy`. Vyper revert strings show as friendly messages, just like Solidity custom errors.

## Next
- Deploy to Base Sepolia (relay + funder on testnet), then a real email provider
- Real multiplayer world: live matchmaking against real players' colonies, event subscriptions instead of polling
