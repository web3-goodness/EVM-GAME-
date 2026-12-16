// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./BaseTest.sol";
import {Barracks} from "../src/Barracks.sol";
import {Building, Unit} from "../src/Types.sol";

contract BarracksTest is BaseTest {
    uint256 id;

    function setUp() public override {
        super.setUp();
        id = _found(alice, "Alicetown");
        _upgrade(alice, id, Building.Barracks); // level 1: capacity 20, unlocks Spearman
    }

    function test_TrainSpearmen() public {
        uint256 foodBefore = ledger.balancesOf(id)[1];
        vm.prank(alice);
        barracks.train(id, Unit.Spearman, 5); // 5 x [0,50,20], 20s each
        assertEq(ledger.balancesOf(id)[1], foodBefore - 250);

        (, uint32 remaining, uint64 finishesAt) = barracks.queueOf(id);
        assertEq(remaining, 5);
        assertEq(finishesAt, block.timestamp + 100);

        vm.warp(block.timestamp + 45); // 2 done, 3rd in progress
        assertEq(barracks.armyOf(id)[uint256(Unit.Spearman)], 2);

        vm.warp(block.timestamp + 55);
        assertEq(barracks.armyOf(id)[uint256(Unit.Spearman)], 5);
        barracks.collect(id);
        (, remaining,) = barracks.queueOf(id);
        assertEq(remaining, 0);
        assertEq(barracks.housingUsed(id), 5);
    }

    function test_PartialCollectKeepsProgress() public {
        vm.prank(alice);
        barracks.train(id, Unit.Spearman, 3);
        vm.warp(block.timestamp + 30); // 1 done, 10s into the 2nd
        barracks.collect(id);
        assertEq(barracks.armyOf(id)[0], 1);
        vm.warp(block.timestamp + 10); // 2nd finishes exactly now
        assertEq(barracks.armyOf(id)[0], 2);
    }

    function test_RevertWhen_TrainingBusy() public {
        vm.startPrank(alice);
        barracks.train(id, Unit.Spearman, 2);
        vm.expectRevert(Barracks.TrainingBusy.selector);
        barracks.train(id, Unit.Spearman, 1);
        vm.stopPrank();
    }

    function test_RevertWhen_BarracksLevelTooLow() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Barracks.BarracksTooLow.selector, uint8(2)));
        barracks.train(id, Unit.Archer, 1);
    }

    function test_RevertWhen_NoBarracks() public {
        uint256 bobId = _found(bob, "Bobville");
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Barracks.BarracksTooLow.selector, uint8(1)));
        barracks.train(bobId, Unit.Spearman, 1);
    }

    function test_RevertWhen_ArmyFull() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Barracks.ArmyFull.selector, 0, 21, 20));
        barracks.train(id, Unit.Spearman, 21);
    }

    function test_RevertWhen_ZeroCount() public {
        vm.prank(alice);
        vm.expectRevert(Barracks.ZeroCount.selector);
        barracks.train(id, Unit.Spearman, 0);
    }

    function test_RevertWhen_NotOwner() public {
        vm.prank(bob);
        vm.expectRevert(Barracks.NotColonyOwner.selector);
        barracks.train(id, Unit.Spearman, 1);
    }

    function test_RemoveUnitsOnlyBattleRole() public {
        vm.prank(alice);
        barracks.train(id, Unit.Spearman, 4);
        vm.warp(block.timestamp + 80);

        uint32[4] memory losses = [uint32(3), 0, 0, 0];
        vm.prank(alice);
        vm.expectRevert();
        barracks.removeUnits(id, losses);

        address engine = makeAddr("battleEngine");
        barracks.grantRole(barracks.BATTLE_ROLE(), engine);
        vm.prank(engine);
        barracks.removeUnits(id, losses);
        assertEq(barracks.armyOf(id)[0], 1);

        vm.prank(engine);
        vm.expectRevert(abi.encodeWithSelector(Barracks.NotEnoughUnits.selector, Unit.Spearman));
        barracks.removeUnits(id, losses);
    }
}
