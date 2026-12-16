# Empire Wars: Smart Contracts

On-chain colony strategy game for EVM chains (target: Base), written in four EVM languages and built and tested with Foundry.

| Language | Used for | Why |
|---|---|---|
| **Solidity 0.8.28** (OpenZeppelin v5.1) | Core game: colonies, resources, buildings, barracks, raids | Large state machines; best tooling and audit coverage |
| **Vyper 0.4.3** (snekmate 0.1.2) | Economy: `Gems`, `Cosmetics`, `Shop`, `Treasury` | Money-handling code: small, readable, no inheritance tricks, built-in reentrancy locks |
| **Yul** | `BattleMathYul`: the raid simulator | Hot path: about 2.3× less gas than the Solidity library, and checked against it by a 512-run differential fuzz |
| **Huff** (huff-neo) | `InstantRandomness`: the dev seed provider | A tiny contract (111 bytes) where hand-written opcodes make sense |

All four share one test suite: Solidity tests deploy the Vyper contracts with `vm.deployCode("X.vy")` and the Yul/Huff bytecode through `script/RawDeploy.sol`.

## Core game (Solidity)

| Contract | Role |
|---|---|
| `Types.sol` | Shared enums: `Building`, `Resource`, `Unit` |
| `GameConfig.sol` | Every balancing number (costs, times, outputs, unit stats). Owner can tune. |
| `ColonyNFT.sol` | ERC-721. Each colony is an NFT; the holder controls the colony. |
| `ResourceLedger.sol` | Gold / Food / Iron per colony. Lazy production (`stored + rate × elapsed`, capped). Only game contracts can move resources. |
| `ColonyCore.sol` | Found a colony (one per wallet), upgrade buildings with timers, one builder at a time. |
| `Barracks.sol` | Train soldiers in timed batches, army capacity. The battle engine removes and returns units. |
| `BattleMath.sol` | Deterministic 5-round raid simulation (counters, towers, walls, garrison, seeded ±10% variance). Mirrored in `web/src/game/battle.ts`. |
| `BattleEngine.sol` | Raids: send troops (costs food), on-chain resolution, stars, loot, trophies, shields, repeat-attack penalty, leaderboard views. |
| `Randomness.sol` | Swappable seed provider. `InstantRandomness` is **dev/testnet only**; mainnet needs an async VRF provider. |

### Economy (Vyper, `src/vyper/`), plus the Yul and Huff contracts

| Contract | Role |
|---|---|
| `Gems.vy` | Premium currency bought by card. **Spend-only**: no transfers or approvals, so no gem trading or cash-out. Only the payment server mints (`MINTER_ROLE`), once per order id (replay-safe), under a daily mint cap. Only the Shop spends (burns) gems. |
| `Cosmetics.vy` | ERC-1155 skins with ERC-2981 royalties (5% to the Treasury). These are tradeable: players own them. They change looks only, never stats. |
| `Shop.vy` | Gem catalog (price, slot, limited supply), `buy`, gem speed-ups (`speed_up_upgrade` / `speed_up_training`), and a per-colony wardrobe (`equip`, `unequip`, `appearance`). |
| `Treasury.vy` | Receives royalties (ETH and tokens). `TREASURER_ROLE` withdraws. Use a Safe as admin on mainnet. |
| `yul/BattleMathYul.yul` | Same input/output as `BattleMath.simulate`. `BattleEngine.setSimulator()` switches raids to it. |
| `huff/InstantRandomness.huff` | Same seeds as the Solidity `InstantRandomness`. **Dev/testnet only.** |

The Solidity core gains `SHOP_ROLE` hooks: `ColonyCore.finishUpgradeNow` and `Barracks.finishTrainingNow`, callable only by the Shop.

### Economy rules
- Gem packs (set by the payment server): 100 for $0.99, 550 for $4.99, 1,200 for $9.99, 2,600 for $19.99.
- Speed-up price: `ceil(secondsLeft / 60) × gems_per_minute` (1 gem per minute by default).
- Catalog (seeded by `Deploy.s.sol`): 3 banners, 3 roof sets (Obsidian limited to 500), 2 wall sets (Gilded limited to 250), 2 troop colors, and the Season 1 Pass collectible.
- A colony shows an equipped item only while its owner still holds the token, so a sold skin disappears from the seller's colony.

### Game rules (defaults in `GameConfig`)
- New colony: TownHall 1, GoldMine 1, Farm 1, Storage 1, plus 500 of each resource.
- Upgrade to level L costs `baseCost × L²` and takes `baseTime × L²` seconds.
- No building can be higher level than the TownHall (max 10).
- Producers make `baseOutput × level` per hour. Cap = `1000 × TH² + 2500 × Storage²`.
- Units: Spearman (Barracks 1), Archer (2), Cavalry (4), Catapult (6). Army capacity = `20 × Barracks level`.

### Raid rules (`BattleEngine`)
- Sending troops costs 10 food per housing slot. Survivors come home right after the battle.
- Attackers must beat the defending garrison (which fights at 50% attack) before damaging buildings. The Wall is hit first, then the other buildings in a random order.
- Counters: Spearman > Cavalry > Archer > Spearman (150%). Catapults deal 2× to Tower/Wall and 0.5× to units. The Tower fires every round until destroyed.
- Stars: ★ for ≥50% destruction, ★ for destroying the Town Hall, ★ for 100%.
- Loot = 20% of resources above the protected amount (`500 + 250 × Storage²`) × destruction %, limited by the attacker's free storage.
- Trophies: +30 ± (trophy gap / 20), scaled by stars. A failed raid costs 20 ± gap/20 (defender gains half).
- Shield: 4h per star lost. New colonies are protected for 2h. Attacking someone ends your own shield.
- Can't attack colonies with 300+ fewer trophies. Hitting the same colony again within 24h halves rewards.
- Battles are stored with their seed and snapshot (`getBattle`), so any client can replay them exactly.

## Setup

```bash
# 1. Foundry: https://book.getfoundry.sh/getting-started/installation
git submodule update --init --recursive      # forge-std, OpenZeppelin, snekmate

# 2. Vyper compiler (foundry.toml points [vyper] at .venv/Scripts/vyper.exe; on macOS/Linux use .venv/bin/vyper)
python -m venv .venv
.venv/Scripts/pip install vyper==0.4.3 snekmate==0.1.2

# 3. Huff compiler (huff-neo): https://github.com/cakevm/huff-neo, then build the Huff bytecode into huff-out/
HNC=~/.huff-neo/bin/hnc bash script/build-huff.sh

forge build
forge test -vv      # 84 tests: core, raids, Yul differential fuzz, Huff seeds, Vyper economy
```

## Deploy

`Deploy.s.sol` deploys all four languages, grants every role and seeds the shop catalog. It writes the addresses to
`../web/src/config/deployments/<chainId>.json`, which the web client and the payment server both read.
Run `script/build-huff.sh` first.

```bash
# Local
anvil
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --private-key <anvil key>

# Base Sepolia testnet (store your key with: cast wallet import deployer --interactive)
forge script script/Deploy.s.sol --rpc-url base_sepolia --broadcast --account deployer
```

## Roadmap
1. **On-chain core** ✅
2. **Web client** ✅ demo + local-chain modes (see ../web). Next: 2b embedded wallets, gasless play (ERC-4337 paymaster, session keys)
3. **Raids** ✅ BattleEngine, trophies, shields, leaderboard, replays. Before mainnet: Chainlink VRF provider + indexer
4. **Economy** ✅ Vyper Gems/Cosmetics/Shop/Treasury, Yul battle simulator, Huff randomness, card payment server (../server), web shop and cosmetics. Before real money: Stripe live keys, a dedicated minter key, legal/tax review
5. SeasonRewards (Merkle), Safe treasury, upgradeable proxies + timelock, audit, Base mainnet

> ⚠️ Not audited. Vyper, Yul and Huff contracts need an auditor who covers each language. Do not deploy with real value before a professional security audit.
