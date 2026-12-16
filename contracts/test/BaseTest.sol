// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {GameConfig} from "../src/GameConfig.sol";
import {ColonyNFT} from "../src/ColonyNFT.sol";
import {ResourceLedger} from "../src/ResourceLedger.sol";
import {ColonyCore} from "../src/ColonyCore.sol";
import {Barracks} from "../src/Barracks.sol";
import {BattleEngine} from "../src/BattleEngine.sol";
import {InstantRandomness} from "../src/Randomness.sol";
import {Building} from "../src/Types.sol";

abstract contract BaseTest is Test {
    GameConfig config;
    ColonyNFT colonies;
    ResourceLedger ledger;
    ColonyCore core;
    Barracks barracks;
    InstantRandomness randomness;
    BattleEngine battle;

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    function setUp() public virtual {
        vm.warp(1_700_000_000);
        config = new GameConfig(address(this));
        colonies = new ColonyNFT(address(this));
        ledger = new ResourceLedger(address(this));
        core = new ColonyCore(address(this), colonies, ledger, config);
        barracks = new Barracks(address(this), colonies, core, ledger, config);

        colonies.grantRole(colonies.MINTER_ROLE(), address(core));
        ledger.grantRole(ledger.GAME_ROLE(), address(core));
        ledger.grantRole(ledger.GAME_ROLE(), address(barracks));

        randomness = new InstantRandomness();
        battle = new BattleEngine(address(this), colonies, core, ledger, barracks, config, randomness);
        ledger.grantRole(ledger.GAME_ROLE(), address(battle));
        barracks.grantRole(barracks.BATTLE_ROLE(), address(battle));
    }

    function _found(address who, string memory name) internal returns (uint256 id) {
        vm.prank(who);
        id = core.foundColony(name);
    }

    /// Start an upgrade and fast-forward until it is done.
    function _upgrade(address who, uint256 id, Building b) internal {
        vm.prank(who);
        core.startUpgrade(id, b);
        (,,,,, , uint64 endsAt) = _colonyRaw(id);
        vm.warp(endsAt);
        core.sync(id);
    }

    function _colonyRaw(uint256 id)
        internal
        view
        returns (address, string memory, uint8[8] memory, uint64, bool, Building, uint64)
    {
        ColonyCore.ColonyView memory v = core.getColony(id);
        return (v.owner, v.name, v.levels, v.foundedAt, v.upgrading, v.upgradeTarget, v.upgradeEndsAt);
    }
}
