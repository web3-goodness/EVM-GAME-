// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {BaseTest} from "./BaseTest.sol";
import {IGems} from "../src/interfaces/IEconomy.sol";
import {MatchRewards} from "../src/MatchRewards.sol";

contract MatchRewardsTest is BaseTest {
    IGems gems;
    MatchRewards rewards;
    address server = makeAddr("server");
    address cashier = makeAddr("cashier");
    uint256 a;
    uint256 b;

    function _caps() internal pure returns (MatchRewards.Caps memory c) {
        c.winResources = [uint256(200), 200, 150];
        c.lossResources = [uint256(100), 100, 80];
        c.winGems = 30;
        c.lossGems = 15;
    }

    function setUp() public override {
        super.setUp();
        gems = IGems(vm.deployCode("Gems.vy", abi.encode(uint256(100_000))));
        rewards = new MatchRewards(address(this), colonies, ledger, gems, _caps());
        ledger.grantRole(ledger.GAME_ROLE(), address(rewards));
        gems.grantRole(gems.MINTER_ROLE(), address(rewards));
        gems.grantRole(gems.SPENDER_ROLE(), address(rewards));
        gems.grantRole(gems.MINTER_ROLE(), cashier);
        rewards.grantRole(rewards.SETTLER_ROLE(), server);
        a = _found(alice, "Alicetown");
        b = _found(bob, "Bobton");
    }

    function _settle(bytes32 id, uint256[3] memory win, uint256[3] memory loss, uint256 wg, uint256 lg) internal {
        vm.prank(server);
        rewards.settle(MatchRewards.Result(id, alice, a, bob, b, win, loss, wg, lg));
    }

    function test_WinnerGainsLoserLoses() public {
        vm.prank(cashier);
        gems.mint(bob, 50, keccak256("buy"));
        uint256[3] memory a0 = ledger.balancesOf(a);
        uint256[3] memory b0 = ledger.balancesOf(b);
        _settle(keccak256("m1"), [uint256(60), 60, 40], [uint256(30), 30, 20], 10, 5);
        uint256[3] memory a1 = ledger.balancesOf(a);
        uint256[3] memory b1 = ledger.balancesOf(b);
        assertEq(a1[2], a0[2] + 40, "winner iron");
        assertEq(a1[0], a0[0] + 60, "winner gold");
        assertEq(b1[2], b0[2] - 20, "loser iron");
        assertEq(b1[1], b0[1] - 30, "loser food");
        assertEq(gems.balanceOf(alice), 10);
        assertEq(gems.balanceOf(bob), 45);
    }

    function test_EachMatchSettlesOnce() public {
        _settle(keccak256("m1"), [uint256(60), 60, 40], [uint256(30), 30, 20], 10, 0);
        vm.expectRevert(abi.encodeWithSelector(MatchRewards.AlreadySettled.selector, keccak256("m1")));
        _settle(keccak256("m1"), [uint256(60), 60, 40], [uint256(30), 30, 20], 10, 0);
    }

    function test_CapsBindTheServer() public {
        vm.expectRevert(MatchRewards.OverCap.selector);
        _settle(keccak256("m1"), [uint256(201), 0, 0], [uint256(0), 0, 0], 0, 0);
        vm.expectRevert(MatchRewards.OverCap.selector);
        _settle(keccak256("m2"), [uint256(0), 0, 0], [uint256(0), 0, 81], 0, 0);
        vm.expectRevert(MatchRewards.OverCap.selector);
        _settle(keccak256("m3"), [uint256(0), 0, 0], [uint256(0), 0, 0], 31, 0);
    }

    function test_LossNeverGoesBelowZero() public {
        // bob has 0 gems and his colony holds only its starting resources minus what he spends
        uint256[3] memory b0 = ledger.balancesOf(b);
        vm.prank(server);
        rewards.settle(MatchRewards.Result(keccak256("m1"), alice, a, bob, b, [uint256(0), 0, 0], [uint256(100), 100, 80], 0, 15));
        uint256[3] memory b1 = ledger.balancesOf(b);
        assertEq(b1[2], b0[2] - 80);
        assertEq(gems.balanceOf(bob), 0);
    }

    function test_ColoniesMustBelongToThePlayers() public {
        vm.prank(server);
        vm.expectRevert(abi.encodeWithSelector(MatchRewards.NotColonyOwner.selector, a, bob));
        rewards.settle(MatchRewards.Result(keccak256("m1"), alice, b, bob, a, [uint256(1), 0, 0], [uint256(1), 0, 0], 0, 0));
    }

    function test_OnlyTheSettler() public {
        bytes32 role = rewards.SETTLER_ROLE();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, alice, role));
        rewards.settle(MatchRewards.Result(keccak256("m1"), alice, a, bob, b, [uint256(0), 0, 0], [uint256(0), 0, 0], 0, 0));
    }

    function test_PlayersWithoutColoniesStillGetGems() public {
        address carol = makeAddr("carol");
        vm.prank(server);
        rewards.settle(MatchRewards.Result(keccak256("m1"), carol, 0, bob, 0, [uint256(0), 0, 0], [uint256(0), 0, 0], 12, 0));
        assertEq(gems.balanceOf(carol), 12);
    }

    function test_OnlyAdminChangesCaps() public {
        vm.prank(server);
        vm.expectRevert();
        rewards.setCaps(_caps());
        rewards.setCaps(_caps());
    }
}
