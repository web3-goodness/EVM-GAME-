// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./BaseTest.sol";
import {ColonyCore} from "../src/ColonyCore.sol";
import {GameConfig} from "../src/GameConfig.sol";
import {ResourceLedger} from "../src/ResourceLedger.sol";
import {Building, Resource} from "../src/Types.sol";

contract ColonyCoreTest is BaseTest {
    // ------------------------------------------------------------------ founding

    function test_FoundColony() public {
        uint256 id = _found(alice, "Alicetown");
        assertEq(id, 1);
        assertEq(colonies.ownerOf(id), alice);
        assertTrue(core.hasFounded(alice));

        ColonyCore.ColonyView memory v = core.getColony(id);
        assertEq(v.name, "Alicetown");
        assertEq(v.levels[uint256(Building.TownHall)], 1);
        assertEq(v.levels[uint256(Building.GoldMine)], 1);
        assertEq(v.levels[uint256(Building.Farm)], 1);
        assertEq(v.levels[uint256(Building.IronMine)], 0);
        assertEq(v.levels[uint256(Building.Storage)], 1);
        assertEq(v.levels[uint256(Building.Barracks)], 0);

        uint256[3] memory bal = ledger.balancesOf(id);
        assertEq(bal[0], 500);
        assertEq(bal[1], 500);
        assertEq(bal[2], 500);
    }

    function test_RevertWhen_FoundingTwice() public {
        _found(alice, "Alicetown");
        vm.expectRevert(ColonyCore.AlreadyFounded.selector);
        _found(alice, "Second");
    }

    function test_RevertWhen_NameTooShortOrLong() public {
        vm.expectRevert(ColonyCore.InvalidName.selector);
        _found(alice, "ab");
        vm.expectRevert(ColonyCore.InvalidName.selector);
        _found(alice, "abcdefghijklmnopqrstuvwxy"); // 25 chars
    }

    // ------------------------------------------------------------------ resources

    function test_ResourcesAccrueOverTime() public {
        uint256 id = _found(alice, "Alicetown");
        vm.warp(block.timestamp + 1 hours);
        uint256[3] memory bal = ledger.balancesOf(id);
        assertEq(bal[0], 700); // GoldMine L1: 200/h
        assertEq(bal[1], 700); // Farm L1: 200/h
        assertEq(bal[2], 500); // no IronMine yet
    }

    function test_ResourcesStopAtCap() public {
        uint256 id = _found(alice, "Alicetown");
        vm.warp(block.timestamp + 1000 hours);
        uint256[3] memory bal = ledger.balancesOf(id);
        // cap = TownHall 1000*1^2 + Storage 2500*1^2
        assertEq(bal[0], 3500);
        assertEq(bal[1], 3500);
    }

    function testFuzz_BalancesNeverExceedCap(uint32 dt) public {
        uint256 id = _found(alice, "Alicetown");
        vm.warp(block.timestamp + dt);
        uint256[3] memory bal = ledger.balancesOf(id);
        (, uint256[3] memory cap,) = ledger.economyOf(id);
        for (uint256 i; i < 3; ++i) {
            assertLe(bal[i], cap[i] > 500 ? cap[i] : 500);
        }
    }

    // ------------------------------------------------------------------ upgrades

    function test_UpgradeFlow() public {
        uint256 id = _found(alice, "Alicetown");
        uint256 t0 = block.timestamp;

        vm.prank(alice);
        core.startUpgrade(id, Building.IronMine); // 0 -> 1: cost [150,150,0], 20s

        uint256[3] memory bal = ledger.balancesOf(id);
        assertEq(bal[0], 350);
        assertEq(bal[1], 350);
        assertEq(bal[2], 500);
        assertEq(core.levelOf(id, Building.IronMine), 0);

        vm.warp(t0 + 20);
        assertEq(core.levelOf(id, Building.IronMine), 1); // effective before sync

        // Sync much later: iron must accrue from the finish time (t0+20), not from the sync time.
        vm.warp(t0 + 20 + 1 hours);
        core.sync(id);
        assertEq(ledger.balancesOf(id)[2], 660); // 500 + 160/h * 1h
    }

    function test_RevertWhen_BuilderBusy() public {
        uint256 id = _found(alice, "Alicetown");
        vm.startPrank(alice);
        core.startUpgrade(id, Building.IronMine);
        vm.expectRevert(abi.encodeWithSelector(ColonyCore.BuilderBusy.selector, uint64(block.timestamp + 20)));
        core.startUpgrade(id, Building.Barracks);
        vm.stopPrank();
    }

    function test_BuilderFreeAfterUpgradeFinishes() public {
        uint256 id = _found(alice, "Alicetown");
        vm.prank(alice);
        core.startUpgrade(id, Building.IronMine);
        vm.warp(block.timestamp + 20);
        vm.prank(alice);
        core.startUpgrade(id, Building.Barracks); // implicit sync frees the builder
        assertEq(core.levelOf(id, Building.IronMine), 1);
    }

    function test_RevertWhen_TownHallTooLow() public {
        uint256 id = _found(alice, "Alicetown");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ColonyCore.TownHallTooLow.selector, 2));
        core.startUpgrade(id, Building.GoldMine);
    }

    function test_RevertWhen_NotEnoughResources() public {
        uint256 id = _found(alice, "Alicetown");
        vm.prank(alice);
        // TownHall 1 -> 2 costs 500 * 2^2 = 2000 gold
        vm.expectRevert(
            abi.encodeWithSelector(ResourceLedger.InsufficientResources.selector, Resource.Gold, 500, 2000)
        );
        core.startUpgrade(id, Building.TownHall);
    }

    function test_RevertWhen_MaxLevelReached() public {
        uint256 id = _found(alice, "Alicetown");
        // Lower TownHall max level to 1 to hit the limit cheaply.
        _setMaxLevel(Building.TownHall, 1);
        vm.prank(alice);
        vm.expectRevert(ColonyCore.MaxLevelReached.selector);
        core.startUpgrade(id, Building.TownHall);
    }

    function test_RevertWhen_NotOwner() public {
        uint256 id = _found(alice, "Alicetown");
        vm.prank(bob);
        vm.expectRevert(ColonyCore.NotColonyOwner.selector);
        core.startUpgrade(id, Building.IronMine);
    }

    function test_NewOwnerControlsTransferredColony() public {
        uint256 id = _found(alice, "Alicetown");
        vm.prank(alice);
        colonies.transferFrom(alice, bob, id);

        vm.prank(alice);
        vm.expectRevert(ColonyCore.NotColonyOwner.selector);
        core.startUpgrade(id, Building.IronMine);

        vm.prank(bob);
        core.startUpgrade(id, Building.IronMine);
    }

    function test_RevertWhen_OutsiderCallsLedger() public {
        uint256 id = _found(alice, "Alicetown");
        vm.prank(alice);
        vm.expectRevert();
        ledger.credit(id, [uint256(1000), 0, 0]);
    }

    // ------------------------------------------------------------------ helpers

    function _setMaxLevel(Building b, uint8 maxLvl) internal {
        GameConfig.BuildingSpec memory s = config.buildingSpec(b);
        s.maxLevel = maxLvl;
        config.setBuildingSpec(b, s);
    }
}
