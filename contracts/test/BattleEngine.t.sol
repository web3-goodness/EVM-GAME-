// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {StdStorage, stdStorage} from "forge-std/Test.sol";
import {BaseTest} from "./BaseTest.sol";
import {BattleEngine} from "../src/BattleEngine.sol";
import {BattleMath} from "../src/BattleMath.sol";
import {Barracks} from "../src/Barracks.sol";
import {GameConfig} from "../src/GameConfig.sol";
import {Building, Unit} from "../src/Types.sol";
import {IRandomness} from "../src/Randomness.sol";
import {RawDeploy} from "../script/RawDeploy.sol";

contract BattleEngineTest is BaseTest {
    using stdStorage for StdStorage;

    address carol = makeAddr("carol");
    uint256 a; // alice's colony (attacker)
    uint256 b; // bob's colony (defender)

    function setUp() public override {
        super.setUp();
        a = _found(alice, "Alicetown");
        b = _found(bob, "Bobville");
        ledger.grantRole(ledger.GAME_ROLE(), address(this));
        barracks.grantRole(barracks.BATTLE_ROLE(), address(this));
        _giveArmy(a, [uint32(20), 0, 0, 0]);
        vm.warp(block.timestamp + 2 hours + 1); // past new-colony protection
    }

    // ------------------------------------------------------------------ helpers

    function _giveArmy(uint256 id, uint32[4] memory units) internal {
        barracks.addUnits(id, units);
    }

    function _setTrophies(uint256 id, uint256 t) internal {
        stdstore.target(address(battle)).sig("trophies(uint256)").with_key(id).checked_write(t);
    }

    function _attack(address who, uint256 att, uint256 def, uint32[4] memory sent) internal returns (uint256 id) {
        vm.prank(who);
        id = battle.attack(att, def, sent);
    }

    // ------------------------------------------------------------------ happy path

    function test_RaidUndefendedColony() public {
        uint256[3] memory bobBefore = ledger.balancesOf(b); // [900, 900, 500]
        uint256[3] memory aliceBefore = ledger.balancesOf(a);
        assertEq(bobBefore[0], 900);

        uint256 id = _attack(alice, a, b, [uint32(20), 0, 0, 0]);
        BattleEngine.Battle memory r = battle.getBattle(id);

        assertEq(uint8(r.status), uint8(BattleEngine.Status.Resolved));
        assertEq(r.stars, 3);
        assertEq(r.destructionBps, 10_000);
        // lootable = (900 - 750 protected) * 20% = 30 gold, 30 food, 0 iron (500 < 750)
        assertEq(r.loot[0], 30);
        assertEq(r.loot[1], 30);
        assertEq(r.loot[2], 0);
        assertEq(ledger.balancesOf(b)[0], bobBefore[0] - 30);
        assertEq(ledger.balancesOf(a)[0], aliceBefore[0] + 30);
        // food: -200 to send 20 housing, +30 loot
        assertEq(ledger.balancesOf(a)[1], aliceBefore[1] - 200 + 30);

        // No defense => no losses; everyone comes home.
        assertEq(barracks.armyOf(a)[0], 20);
        assertEq(r.attackerLosses[0], 0);

        assertEq(battle.trophies(a), 30);
        assertEq(battle.trophies(b), 0);
        assertEq(battle.shieldOf(b), block.timestamp + 12 hours);
        assertEq(battle.activeBattle(a), 0);
        assertEq(battle.activeBattle(b), 0);
    }

    function test_ReplayFromStoredBattleMatches() public {
        _giveArmy(b, [uint32(6), 4, 2, 0]);
        _giveArmy(a, [uint32(0), 10, 5, 0]);
        uint256 id = _attack(alice, a, b, [uint32(20), 10, 5, 0]);
        BattleEngine.Battle memory r = battle.getBattle(id);

        GameConfig.UnitSpec memory s0 = config.unitSpec(Unit.Spearman);
        GameConfig.UnitSpec memory s1 = config.unitSpec(Unit.Archer);
        GameConfig.UnitSpec memory s2 = config.unitSpec(Unit.Cavalry);
        GameConfig.UnitSpec memory s3 = config.unitSpec(Unit.Catapult);
        BattleMath.Result memory replay = BattleMath.simulate(
            BattleMath.Input({
                attackers: r.sent,
                garrison: r.garrison,
                levels: r.defenderLevels,
                unitAttack: [s0.attack, s1.attack, s2.attack, s3.attack],
                unitHp: [s0.hitpoints, s1.hitpoints, s2.hitpoints, s3.hitpoints],
                towerDamagePerLevel: config.buildingSpec(Building.Tower).baseOutput,
                seed: r.seed
            })
        );
        assertEq(replay.stars, r.stars);
        assertEq(replay.destructionBps, r.destructionBps);
        for (uint256 i; i < 4; ++i) {
            assertEq(r.sent[i] - replay.attackerSurvivors[i], r.attackerLosses[i]);
            assertEq(r.garrison[i] - replay.garrisonSurvivors[i], r.defenderLosses[i]);
        }
    }

    function test_DefenderGarrisonFightsAndDies() public {
        _giveArmy(b, [uint32(5), 0, 0, 0]);
        uint256 id = _attack(alice, a, b, [uint32(20), 0, 0, 0]);
        BattleEngine.Battle memory r = battle.getBattle(id);
        assertEq(r.garrison[0], 5);
        assertEq(barracks.armyOf(b)[0], 5 - r.defenderLosses[0]);
        assertEq(barracks.armyOf(a)[0], 20 - r.attackerLosses[0]);
        assertGt(r.defenderLosses[0], 0);
    }

    function test_FailedRaidCostsTrophies() public {
        _setTrophies(a, 100);
        _setTrophies(b, 100);
        _giveArmy(b, [uint32(60), 0, 0, 0]);
        uint256 id = _attack(alice, a, b, [uint32(5), 0, 0, 0]);
        BattleEngine.Battle memory r = battle.getBattle(id);
        assertEq(r.stars, 0);
        assertEq(r.loot[0] + r.loot[1] + r.loot[2], 0);
        assertEq(battle.trophies(a), 80); // -20
        assertEq(battle.trophies(b), 110); // +10
        assertEq(battle.shieldUntil(b), 0); // no shield after a successful defense
    }

    function test_RepeatAttackHalvesRewards() public {
        battle.setShieldParams(0, 0);
        _attack(alice, a, b, [uint32(20), 0, 0, 0]);
        assertEq(battle.trophies(a), 30);
        uint256 id = _attack(alice, a, b, [uint32(20), 0, 0, 0]);
        BattleEngine.Battle memory r = battle.getBattle(id);
        assertTrue(r.repeat);
        // diff = (0 - 30)/20 = -1 => 29 * 3 / 3 = 29, halved = 14
        assertEq(battle.trophies(a), 44);
    }

    function test_AttackingRemovesOwnShield() public {
        _attack(alice, a, b, [uint32(20), 0, 0, 0]);
        assertGt(battle.shieldOf(b), block.timestamp);
        _giveArmy(b, [uint32(10), 0, 0, 0]);
        uint256 c = _found(carol, "Carolburg");
        vm.warp(block.timestamp + 2 hours + 1);
        _attack(bob, b, c, [uint32(10), 0, 0, 0]);
        assertEq(battle.shieldOf(b), 0);
    }

    function test_LootLimitedByAttackerStorage() public {
        ledger.credit(a, [uint256(1e9), 1e9, 1e9]); // fill alice to her cap
        uint256 id = _attack(alice, a, b, [uint32(20), 0, 0, 0]);
        BattleEngine.Battle memory r = battle.getBattle(id);
        assertEq(r.loot[0], 0);
        // food: alice spent 200 to attack, so 200 of room opened up
        assertEq(r.loot[1], 30);
    }

    function test_RaidWithYulSimulatorAndHuffRandomness() public {
        battle.setSimulator(RawDeploy.yul("BattleMathYul"));
        battle.setRandomness(IRandomness(RawDeploy.huff("InstantRandomness")));
        _giveArmy(b, [uint32(6), 4, 0, 0]);
        _giveArmy(a, [uint32(0), 10, 5, 0]);

        uint256 id = _attack(alice, a, b, [uint32(20), 10, 5, 0]);
        BattleEngine.Battle memory r = battle.getBattle(id);
        assertEq(uint8(r.status), uint8(BattleEngine.Status.Resolved));
        assertTrue(r.seed != 0);

        // The Solidity library replays the Yul-resolved battle identically.
        battle.setSimulator(address(0));
        BattleMath.Result memory replay = battle.simulate(_inputOf(r));
        assertEq(replay.stars, r.stars);
        assertEq(replay.destructionBps, r.destructionBps);
        for (uint256 i; i < 4; ++i) {
            assertEq(r.sent[i] - replay.attackerSurvivors[i], r.attackerLosses[i]);
        }
    }

    function test_RevertWhen_SimulatorBroken() public {
        battle.setSimulator(address(0xdead)); // no code: returns empty data
        vm.prank(alice);
        vm.expectRevert(BattleEngine.SimulatorFailed.selector);
        battle.attack(a, b, [uint32(20), 0, 0, 0]);
    }

    function _inputOf(BattleEngine.Battle memory r) internal view returns (BattleMath.Input memory inp) {
        inp.attackers = r.sent;
        inp.garrison = r.garrison;
        inp.levels = r.defenderLevels;
        for (uint256 i; i < 4; ++i) {
            GameConfig.UnitSpec memory s = config.unitSpec(Unit(i));
            inp.unitAttack[i] = s.attack;
            inp.unitHp[i] = s.hitpoints;
        }
        inp.towerDamagePerLevel = config.buildingSpec(Building.Tower).baseOutput;
        inp.seed = r.seed;
    }

    // ------------------------------------------------------------------ rules

    function test_RevertWhen_NewColonyProtected() public {
        uint256 c = _found(carol, "Carolburg");
        uint64 until = uint64(block.timestamp + 2 hours);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BattleEngine.TargetShielded.selector, until));
        battle.attack(a, c, [uint32(20), 0, 0, 0]);
    }

    function test_RevertWhen_TargetShieldedAfterDefeat() public {
        _attack(alice, a, b, [uint32(20), 0, 0, 0]);
        uint256 c = _found(carol, "Carolburg");
        _giveArmy(c, [uint32(10), 0, 0, 0]);
        vm.warp(block.timestamp + 2 hours + 1);
        vm.prank(carol);
        vm.expectRevert();
        battle.attack(c, b, [uint32(10), 0, 0, 0]);
    }

    function test_RevertWhen_TargetTooWeak() public {
        _setTrophies(a, 400);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BattleEngine.OutOfRange.selector, uint32(400), uint32(0)));
        battle.attack(a, b, [uint32(20), 0, 0, 0]);
    }

    function test_RevertWhen_NotOwner() public {
        vm.prank(bob);
        vm.expectRevert(BattleEngine.NotColonyOwner.selector);
        battle.attack(a, b, [uint32(20), 0, 0, 0]);
    }

    function test_RevertWhen_AttackingOwnColony() public {
        vm.prank(bob);
        colonies.transferFrom(bob, alice, b);
        vm.prank(alice);
        vm.expectRevert(BattleEngine.CannotAttackSelf.selector);
        battle.attack(a, b, [uint32(20), 0, 0, 0]);
    }

    function test_RevertWhen_NoUnitsSent() public {
        vm.prank(alice);
        vm.expectRevert(BattleEngine.NoUnitsSent.selector);
        battle.attack(a, b, [uint32(0), 0, 0, 0]);
    }

    function test_RevertWhen_SendingUnitsYouDontHave() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Barracks.NotEnoughUnits.selector, Unit.Spearman));
        battle.attack(a, b, [uint32(21), 0, 0, 0]);
    }

    function test_RevertWhen_OutsiderFulfillsSeed() public {
        vm.expectRevert(BattleEngine.OnlyRandomness.selector);
        battle.fulfillSeed(1, 123);
    }

    function test_TrophyDelta() public view {
        (int32 da, int32 dd) = battle.trophyDelta(0, 0, 3, false);
        assertEq(da, 30);
        assertEq(dd, 0);
        (da, dd) = battle.trophyDelta(100, 400, 3, false); // beat a stronger colony
        assertEq(da, 45);
        assertEq(dd, -45);
        (da, dd) = battle.trophyDelta(400, 100, 1, false); // beat a weaker colony, 1 star
        assertEq(da, 5);
        assertEq(dd, -5);
        (da, dd) = battle.trophyDelta(100, 100, 0, false); // failed raid
        assertEq(da, -20);
        assertEq(dd, 10);
    }
}
