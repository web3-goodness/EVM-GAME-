// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {GameConfig} from "../src/GameConfig.sol";
import {ColonyNFT} from "../src/ColonyNFT.sol";
import {ResourceLedger} from "../src/ResourceLedger.sol";
import {ColonyCore} from "../src/ColonyCore.sol";
import {Barracks} from "../src/Barracks.sol";
import {BattleEngine} from "../src/BattleEngine.sol";
import {IRandomness} from "../src/Randomness.sol";
import {IGems, ICosmetics, IShop, ITreasury} from "../src/interfaces/IEconomy.sol";
import {RawDeploy} from "./RawDeploy.sol";
import {MatchRewards} from "../src/MatchRewards.sol";

/// @notice Deploys and wires every game contract, in four EVM languages:
///   Solidity: GameConfig, ColonyNFT, ResourceLedger, ColonyCore, Barracks, BattleEngine
///   Vyper:    Gems, Cosmetics, Shop, Treasury
///   Yul:      BattleMathYul (battle simulator used by BattleEngine)
///   Huff:     InstantRandomness (dev/testnet seed provider; build first with script/build-huff.sh)
///
/// Local:        forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --private-key <anvil key>
/// Base Sepolia: forge script script/Deploy.s.sol --rpc-url base_sepolia --broadcast --account <keystore name>
contract Deploy is Script {
    struct Deployment {
        GameConfig config;
        ColonyNFT colonies;
        ResourceLedger ledger;
        ColonyCore core;
        Barracks barracks;
        address randomness;
        address simulator;
        BattleEngine battle;
        IGems gems;
        ICosmetics cosmetics;
        IShop shop;
        ITreasury treasury;
        MatchRewards matchRewards;
    }

    uint256 constant DAILY_GEM_MINT_CAP = 1_000_000;
    uint96 constant ROYALTY_BPS = 500; // 5% of secondary cosmetic sales to the treasury
    uint256 constant GEMS_PER_MINUTE = 1; // speed-up price

    function run() external virtual returns (Deployment memory d) {
        vm.startBroadcast();
        d = deploy(msg.sender);
        vm.stopBroadcast();

        console.log("Solidity  GameConfig       ", address(d.config));
        console.log("Solidity  ColonyNFT        ", address(d.colonies));
        console.log("Solidity  ResourceLedger   ", address(d.ledger));
        console.log("Solidity  ColonyCore       ", address(d.core));
        console.log("Solidity  Barracks         ", address(d.barracks));
        console.log("Solidity  BattleEngine     ", address(d.battle));
        console.log("Yul       BattleMathYul    ", d.simulator);
        console.log("Huff      Randomness       ", d.randomness);
        console.log("Vyper     Gems             ", address(d.gems));
        console.log("Vyper     Cosmetics        ", address(d.cosmetics));
        console.log("Vyper     Shop             ", address(d.shop));
        console.log("Vyper     Treasury         ", address(d.treasury));

        // Addresses for the web client and payment server: web/src/config/deployments/<chainId>.json
        string memory key = "deployment";
        vm.serializeAddress(key, "GameConfig", address(d.config));
        vm.serializeAddress(key, "ColonyNFT", address(d.colonies));
        vm.serializeAddress(key, "ResourceLedger", address(d.ledger));
        vm.serializeAddress(key, "ColonyCore", address(d.core));
        vm.serializeAddress(key, "Barracks", address(d.barracks));
        vm.serializeAddress(key, "Randomness", d.randomness);
        vm.serializeAddress(key, "BattleMathYul", d.simulator);
        vm.serializeAddress(key, "BattleEngine", address(d.battle));
        vm.serializeAddress(key, "Gems", address(d.gems));
        vm.serializeAddress(key, "Cosmetics", address(d.cosmetics));
        vm.serializeAddress(key, "Shop", address(d.shop));
        vm.serializeAddress(key, "MatchRewards", address(d.matchRewards));
        string memory json = vm.serializeAddress(key, "Treasury", address(d.treasury));
        vm.writeJson(json, string.concat("../web/src/config/deployments/", vm.toString(block.chainid), ".json"));
    }

    function deploy(address admin) public returns (Deployment memory d) {
        // ---------------------------------------------------------------- Solidity core
        d.config = new GameConfig(admin);
        d.colonies = new ColonyNFT(admin);
        d.ledger = new ResourceLedger(admin);
        d.core = new ColonyCore(admin, d.colonies, d.ledger, d.config);
        d.barracks = new Barracks(admin, d.colonies, d.core, d.ledger, d.config);
        d.colonies.grantRole(d.colonies.MINTER_ROLE(), address(d.core));
        d.ledger.grantRole(d.ledger.GAME_ROLE(), address(d.core));
        d.ledger.grantRole(d.ledger.GAME_ROLE(), address(d.barracks));

        // ---------------------------------------------------------------- raids: Huff randomness + Yul simulator
        d.randomness = RawDeploy.huff("InstantRandomness"); // dev/testnet only; mainnet needs VRF
        d.simulator = RawDeploy.yul("BattleMathYul");
        d.battle = new BattleEngine(admin, d.colonies, d.core, d.ledger, d.barracks, d.config, IRandomness(d.randomness));
        d.battle.setSimulator(d.simulator);
        d.ledger.grantRole(d.ledger.GAME_ROLE(), address(d.battle));
        d.barracks.grantRole(d.barracks.BATTLE_ROLE(), address(d.battle));

        // ---------------------------------------------------------------- Vyper economy
        d.treasury = ITreasury(vm.deployCode("Treasury.vy"));
        d.gems = IGems(vm.deployCode("Gems.vy", abi.encode(DAILY_GEM_MINT_CAP)));
        d.cosmetics = ICosmetics(
            vm.deployCode("Cosmetics.vy", abi.encode("ipfs://empire-wars/cosmetics/", address(d.treasury), ROYALTY_BPS))
        );
        d.shop = IShop(
            vm.deployCode(
                "Shop.vy",
                abi.encode(
                    address(d.gems), address(d.cosmetics), address(d.colonies), address(d.core), address(d.barracks), GEMS_PER_MINUTE
                )
            )
        );

        d.gems.grantRole(d.gems.SPENDER_ROLE(), address(d.shop));
        // The payment server's minting key. On a public network set GEMS_MINTER to a dedicated address that holds
        // only this role (the server's MINTER_PRIVATE_KEY); locally it defaults to the deployer.
        d.gems.grantRole(d.gems.MINTER_ROLE(), vm.envOr("GEMS_MINTER", admin));
        d.cosmetics.set_minter(address(d.shop), true);
        d.core.grantRole(d.core.SHOP_ROLE(), address(d.shop));
        d.barracks.grantRole(d.barracks.SHOP_ROLE(), address(d.shop));

        _seedCatalog(d.shop);
        d.matchRewards = deployMatchRewards(admin, d.colonies, d.ledger, d.gems);
    }

    /// 1v1 match results: the only path by which the game server moves resources and gems after a match.
    /// The settler is the server's key (MATCH_SETTLER; locally the deployer). Caps bound every settlement.
    function deployMatchRewards(address admin, ColonyNFT colonies, ResourceLedger ledger, IGems gems)
        public
        returns (MatchRewards r)
    {
        MatchRewards.Caps memory caps;
        caps.winResources = [uint256(200), 200, 150]; // gold, food, iron
        caps.lossResources = [uint256(100), 100, 80];
        caps.winGems = 30;
        caps.lossGems = 15;
        r = new MatchRewards(admin, colonies, ledger, gems, caps);
        ledger.grantRole(ledger.GAME_ROLE(), address(r));
        gems.grantRole(gems.MINTER_ROLE(), address(r));
        gems.grantRole(gems.SPENDER_ROLE(), address(r));
        r.grantRole(r.SETTLER_ROLE(), vm.envOr("MATCH_SETTLER", admin));
    }

    /// Item ids match web/src/game/cosmetics.ts. Slot: 0 banner, 1 roofs, 2 walls, 3 troops, 255 collectible.
    function _seedCatalog(IShop shop) internal {
        shop.set_item(1, 80, 0, 0, true); // Crimson Banner
        shop.set_item(2, 80, 0, 0, true); // Royal Blue Banner
        shop.set_item(3, 200, 0, 0, true); // Golden Banner
        shop.set_item(11, 150, 1, 0, true); // Frost Roofs
        shop.set_item(12, 150, 1, 0, true); // Jade Roofs
        shop.set_item(13, 300, 1, 500, true); // Obsidian Roofs (limited 500)
        shop.set_item(21, 120, 2, 0, true); // Stone Bastion
        shop.set_item(22, 350, 2, 250, true); // Gilded Walls (limited 250)
        shop.set_item(31, 100, 3, 0, true); // Shadow Legion
        shop.set_item(32, 100, 3, 0, true); // Sunfire Legion
        shop.set_item(100, 500, 255, 0, true); // Season 1 Pass
    }
}
