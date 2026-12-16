// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./BaseTest.sol";
import {IGems, ICosmetics, IShop, ITreasury} from "../src/interfaces/IEconomy.sol";
import {ColonyCore} from "../src/ColonyCore.sol";
import {Building, Unit} from "../src/Types.sol";

/// Phase 4: the Vyper economy (Gems, Cosmetics, Shop, Treasury) wired to the Solidity game.
contract EconomyTest is BaseTest {
    IGems gems;
    ICosmetics cosmetics;
    IShop shop;
    ITreasury treasury;

    address cashier = makeAddr("cashier"); // payment backend's minter key
    uint256 a;

    uint256 constant BANNER = 1;
    uint256 constant ROOFS = 11;
    uint256 constant PASS = 100;

    function setUp() public override {
        super.setUp();
        gems = IGems(vm.deployCode("Gems.vy", abi.encode(uint256(100_000))));
        treasury = ITreasury(vm.deployCode("Treasury.vy"));
        cosmetics = ICosmetics(
            vm.deployCode("Cosmetics.vy", abi.encode("ipfs://cosmetics/", address(treasury), uint96(500)))
        );
        shop = IShop(
            vm.deployCode(
                "Shop.vy", abi.encode(address(gems), address(cosmetics), address(colonies), address(core), address(barracks), uint256(1))
            )
        );

        gems.grantRole(gems.MINTER_ROLE(), cashier);
        gems.grantRole(gems.SPENDER_ROLE(), address(shop));
        cosmetics.set_minter(address(shop), true);
        core.grantRole(core.SHOP_ROLE(), address(shop));
        barracks.grantRole(barracks.SHOP_ROLE(), address(shop));

        shop.set_item(BANNER, 80, 0, 0, true);
        shop.set_item(ROOFS, 150, 1, 2, true); // limited edition: 2
        shop.set_item(PASS, 500, 255, 0, true); // collectible, not equippable

        a = _found(alice, "Alicetown");
    }

    function _buyGems(address to, uint256 amount, string memory order) internal {
        vm.prank(cashier);
        gems.mint(to, amount, keccak256(bytes(order)));
    }

    // ------------------------------------------------------------------ Gems (Vyper)

    function test_GemsMetadata() public view {
        assertEq(gems.name(), "Empire Wars Gems");
        assertEq(gems.symbol(), "GEMS");
        assertEq(gems.decimals(), 0);
    }

    function test_CashierMintsForPayment() public {
        _buyGems(alice, 550, "cs_test_1");
        assertEq(gems.balanceOf(alice), 550);
        assertEq(gems.totalSupply(), 550);
        assertTrue(gems.order_fulfilled(keccak256("cs_test_1")));
    }

    function test_RevertWhen_PaymentOrderReplayed() public {
        _buyGems(alice, 100, "cs_test_1");
        vm.prank(cashier);
        vm.expectRevert(bytes("Gems: order already fulfilled"));
        gems.mint(alice, 100, keccak256("cs_test_1"));
    }

    function test_RevertWhen_OutsiderMints() public {
        vm.prank(alice);
        vm.expectRevert();
        gems.mint(alice, 1_000_000, keccak256("free"));
    }

    function test_DailyMintCap() public {
        _buyGems(alice, 99_000, "big");
        vm.prank(cashier);
        vm.expectRevert(bytes("Gems: daily mint cap reached"));
        gems.mint(bob, 1_001, keccak256("too-much"));
        vm.warp(block.timestamp + 1 days);
        _buyGems(bob, 1_001, "next-day");
        assertEq(gems.balanceOf(bob), 1_001);
    }

    function test_GemsAreNotTransferable() public {
        _buyGems(alice, 100, "o1");
        vm.startPrank(alice);
        vm.expectRevert(bytes("Gems: not transferable"));
        gems.transfer(bob, 10);
        vm.expectRevert(bytes("Gems: not transferable"));
        gems.approve(bob, 10);
        vm.expectRevert(bytes("Gems: not transferable"));
        gems.transferFrom(alice, bob, 10);
        vm.stopPrank();
        assertEq(gems.allowance(alice, bob), 0);
    }

    function test_RevertWhen_OutsiderSpends() public {
        _buyGems(alice, 100, "o1");
        vm.prank(bob);
        vm.expectRevert();
        gems.spend(alice, 100, bytes32(0));
    }

    // ------------------------------------------------------------------ Shop: cosmetics

    function test_BuyCosmetic() public {
        _buyGems(alice, 200, "o1");
        vm.prank(alice);
        shop.buy(BANNER);
        assertEq(gems.balanceOf(alice), 120);
        assertEq(cosmetics.balanceOf(alice, BANNER), 1);
        IShop.CatalogEntry[] memory cat = shop.catalog();
        assertEq(cat.length, 3);
        assertEq(cat[0].id, BANNER);
        assertEq(cat[0].sold, 1);
    }

    function test_RevertWhen_NotEnoughGems() public {
        _buyGems(alice, 50, "o1");
        vm.prank(alice);
        vm.expectRevert(bytes("Gems: not enough gems"));
        shop.buy(BANNER);
        assertEq(cosmetics.balanceOf(alice, BANNER), 0);
    }

    function test_RevertWhen_AlreadyOwned() public {
        _buyGems(alice, 500, "o1");
        vm.startPrank(alice);
        shop.buy(BANNER);
        vm.expectRevert(bytes("Shop: already owned"));
        shop.buy(BANNER);
        vm.stopPrank();
    }

    function test_LimitedEditionSellsOut() public {
        address carol = makeAddr("carol");
        _buyGems(alice, 150, "o1");
        _buyGems(bob, 150, "o2");
        _buyGems(carol, 150, "o3");
        vm.prank(alice);
        shop.buy(ROOFS);
        vm.prank(bob);
        shop.buy(ROOFS);
        vm.prank(carol);
        vm.expectRevert(bytes("Shop: sold out"));
        shop.buy(ROOFS);
    }

    function test_RevertWhen_ItemInactive() public {
        shop.set_item(BANNER, 80, 0, 0, false);
        _buyGems(alice, 100, "o1");
        vm.prank(alice);
        vm.expectRevert(bytes("Shop: not for sale"));
        shop.buy(BANNER);
    }

    function test_RevertWhen_OutsiderEditsCatalog() public {
        vm.prank(alice);
        vm.expectRevert();
        shop.set_item(BANNER, 1, 0, 0, true);
    }

    function test_CosmeticsAreTradeableWithRoyalties() public {
        _buyGems(alice, 100, "o1");
        vm.prank(alice);
        shop.buy(BANNER);
        vm.prank(alice);
        cosmetics.safeTransferFrom(alice, bob, BANNER, 1, "");
        assertEq(cosmetics.balanceOf(bob, BANNER), 1);
        (address receiver, uint256 fee) = cosmetics.royaltyInfo(BANNER, 1 ether);
        assertEq(receiver, address(treasury));
        assertEq(fee, 0.05 ether);
        assertTrue(cosmetics.supportsInterface(0xd9b67a26)); // ERC-1155
        assertTrue(cosmetics.supportsInterface(0x2a55205a)); // ERC-2981
    }

    function test_RevertWhen_OutsiderMintsCosmetic() public {
        vm.prank(alice);
        vm.expectRevert();
        cosmetics.safe_mint(alice, BANNER, 1, "");
    }

    // ------------------------------------------------------------------ Shop: speed-ups

    function test_SpeedUpUpgrade() public {
        vm.prank(alice);
        core.startUpgrade(a, Building.Barracks); // 60s
        vm.warp(block.timestamp + 10); // 50s left -> 1 minute -> 1 gem
        assertEq(shop.speed_up_cost(50), 1);
        _buyGems(alice, 10, "o1");
        vm.prank(alice);
        shop.speed_up_upgrade(a);
        assertEq(gems.balanceOf(alice), 9);
        assertEq(core.levelOf(a, Building.Barracks), 1);
        (bool upgrading,,) = core.upgradeInfo(a);
        assertFalse(upgrading);
    }

    function test_SpeedUpCostScalesWithTime() public view {
        assertEq(shop.speed_up_cost(0), 0);
        assertEq(shop.speed_up_cost(1), 1);
        assertEq(shop.speed_up_cost(60), 1);
        assertEq(shop.speed_up_cost(61), 2);
        assertEq(shop.speed_up_cost(2 hours), 120);
    }

    function test_SpeedUpTraining() public {
        vm.prank(alice);
        core.startUpgrade(a, Building.Barracks);
        vm.warp(block.timestamp + 60);
        vm.prank(alice);
        barracks.train(a, Unit.Spearman, 5); // 100s
        _buyGems(alice, 10, "o1");
        vm.prank(alice);
        shop.speed_up_training(a);
        assertEq(gems.balanceOf(alice), 8); // 100s -> 2 minutes
        assertEq(barracks.armyOf(a)[0], 5);
        (, uint32 remaining,) = barracks.queueOf(a);
        assertEq(remaining, 0);
    }

    function test_RevertWhen_NothingToSpeedUp() public {
        _buyGems(alice, 10, "o1");
        vm.prank(alice);
        vm.expectRevert(bytes("Shop: nothing to speed up"));
        shop.speed_up_upgrade(a);
    }

    function test_RevertWhen_SpeedingUpSomeoneElsesColony() public {
        vm.prank(alice);
        core.startUpgrade(a, Building.Barracks);
        _buyGems(bob, 10, "o1");
        vm.prank(bob);
        vm.expectRevert(bytes("Shop: not your colony"));
        shop.speed_up_upgrade(a);
    }

    function test_RevertWhen_FinishUpgradeCalledDirectly() public {
        vm.prank(alice);
        core.startUpgrade(a, Building.Barracks);
        vm.prank(alice);
        vm.expectRevert();
        core.finishUpgradeNow(a);
    }

    // ------------------------------------------------------------------ Wardrobe

    function test_EquipAndAppearance() public {
        _buyGems(alice, 300, "o1");
        vm.startPrank(alice);
        shop.buy(BANNER);
        shop.buy(ROOFS);
        shop.equip(a, BANNER);
        shop.equip(a, ROOFS);
        vm.stopPrank();
        uint256[4] memory look = shop.appearance(a);
        assertEq(look[0], BANNER);
        assertEq(look[1], ROOFS);
        assertEq(look[2], 0);

        // Selling the banner removes it from the colony's look.
        vm.prank(alice);
        cosmetics.safeTransferFrom(alice, bob, BANNER, 1, "");
        look = shop.appearance(a);
        assertEq(look[0], 0);
        assertEq(look[1], ROOFS);
    }

    function test_RevertWhen_EquippingUnownedItem() public {
        vm.prank(alice);
        vm.expectRevert(bytes("Shop: you don't own this"));
        shop.equip(a, BANNER);
    }

    function test_RevertWhen_EquippingCollectible() public {
        _buyGems(alice, 500, "o1");
        vm.startPrank(alice);
        shop.buy(PASS);
        vm.expectRevert(bytes("Shop: not equippable"));
        shop.equip(a, PASS);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ Treasury (Vyper)

    function test_TreasuryReceivesAndPaysOut() public {
        vm.deal(address(this), 2 ether);
        (bool ok,) = address(treasury).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(treasury).balance, 1 ether);

        address multisig = makeAddr("multisig");
        treasury.grantRole(treasury.TREASURER_ROLE(), multisig);
        vm.prank(multisig);
        treasury.withdraw(bob, 0.4 ether, "season 1 prize");
        assertEq(bob.balance, 0.4 ether);

        vm.prank(alice);
        vm.expectRevert();
        treasury.withdraw(alice, 0.1 ether, "nope");
    }
}
