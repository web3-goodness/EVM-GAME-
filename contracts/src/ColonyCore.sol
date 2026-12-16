// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Building} from "./Types.sol";
import {ColonyNFT} from "./ColonyNFT.sol";
import {ResourceLedger} from "./ResourceLedger.sol";
import {GameConfig} from "./GameConfig.sol";

/// @title ColonyCore
/// @notice Founding colonies and upgrading buildings. One builder per colony: one upgrade at a time.
/// @dev Upgrades finish lazily: any call to `sync` (anyone may call it) after the finish time applies the
///      new level, and resource production switches to the new rates from the exact finish time.
contract ColonyCore is AccessControl {
    bytes32 public constant SHOP_ROLE = keccak256("SHOP_ROLE");

    uint256 public constant MIN_NAME_LENGTH = 3;
    uint256 public constant MAX_NAME_LENGTH = 24;
    uint256 public constant STARTING_RESOURCES = 500;

    ColonyNFT public immutable colonies;
    ResourceLedger public immutable ledger;
    GameConfig public immutable config;

    struct Colony {
        string name;
        uint8[8] levels;
        uint64 foundedAt;
        bool upgrading;
        Building upgradeTarget;
        uint64 upgradeEndsAt;
    }

    struct ColonyView {
        address owner;
        string name;
        uint8[8] levels; // effective levels (finished-but-unsynced upgrades included)
        uint64 foundedAt;
        bool upgrading;
        Building upgradeTarget;
        uint64 upgradeEndsAt;
    }

    mapping(uint256 colonyId => Colony) internal _colonies;
    mapping(address founder => bool) public hasFounded;

    event ColonyFounded(uint256 indexed colonyId, address indexed founder, string name);
    event UpgradeStarted(uint256 indexed colonyId, Building indexed building, uint8 toLevel, uint64 endsAt);
    event UpgradeCompleted(uint256 indexed colonyId, Building indexed building, uint8 newLevel);

    error NotColonyOwner();
    error UnknownColony();
    error AlreadyFounded();
    error InvalidName();
    error BuilderBusy(uint64 endsAt);
    error MaxLevelReached();
    error TownHallTooLow(uint256 requiredLevel);
    error NotUpgrading();

    constructor(address admin, ColonyNFT colonies_, ResourceLedger ledger_, GameConfig config_) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        colonies = colonies_;
        ledger = ledger_;
        config = config_;
    }

    // ------------------------------------------------------------------ actions

    function foundColony(string calldata name) external returns (uint256 colonyId) {
        if (hasFounded[msg.sender]) revert AlreadyFounded();
        uint256 len = bytes(name).length;
        if (len < MIN_NAME_LENGTH || len > MAX_NAME_LENGTH) revert InvalidName();
        hasFounded[msg.sender] = true;

        colonyId = colonies.mint(msg.sender);
        Colony storage c = _colonies[colonyId];
        c.name = name;
        c.foundedAt = uint64(block.timestamp);
        c.levels[uint256(Building.TownHall)] = 1;
        c.levels[uint256(Building.GoldMine)] = 1;
        c.levels[uint256(Building.Farm)] = 1;
        c.levels[uint256(Building.Storage)] = 1;

        uint256 s = STARTING_RESOURCES;
        ledger.open(colonyId, [s, s, s]);
        _pushEconomy(colonyId, c.levels, block.timestamp);
        emit ColonyFounded(colonyId, msg.sender, name);
    }

    function startUpgrade(uint256 colonyId, Building building) external {
        _onlyOwner(colonyId);
        Colony storage c = _colonies[colonyId];
        _sync(colonyId, c);
        if (c.upgrading) revert BuilderBusy(c.upgradeEndsAt);

        uint256 toLevel = uint256(c.levels[uint256(building)]) + 1;
        if (toLevel > config.maxLevel(building)) revert MaxLevelReached();
        if (building != Building.TownHall && toLevel > c.levels[uint256(Building.TownHall)]) {
            revert TownHallTooLow(toLevel);
        }

        ledger.spend(colonyId, config.upgradeCost(building, toLevel));
        uint64 endsAt = uint64(block.timestamp + config.upgradeTime(building, toLevel));
        c.upgrading = true;
        c.upgradeTarget = building;
        c.upgradeEndsAt = endsAt;
        emit UpgradeStarted(colonyId, building, uint8(toLevel), endsAt);
    }

    /// @notice Apply a finished upgrade. Safe for anyone to call.
    function sync(uint256 colonyId) external {
        Colony storage c = _colonies[colonyId];
        if (c.foundedAt == 0) revert UnknownColony();
        _sync(colonyId, c);
    }

    /// @notice Finish the running upgrade immediately (paid speed-up). Only the Shop can call this.
    function finishUpgradeNow(uint256 colonyId) external onlyRole(SHOP_ROLE) {
        Colony storage c = _colonies[colonyId];
        if (!c.upgrading || block.timestamp >= c.upgradeEndsAt) revert NotUpgrading();
        c.upgradeEndsAt = uint64(block.timestamp);
        _sync(colonyId, c);
    }

    // ------------------------------------------------------------------ views

    /// @notice Raw upgrade state, for the Shop's speed-up pricing.
    function upgradeInfo(uint256 colonyId) external view returns (bool upgrading, Building target, uint64 endsAt) {
        Colony storage c = _colonies[colonyId];
        return (c.upgrading && block.timestamp < c.upgradeEndsAt, c.upgradeTarget, c.upgradeEndsAt);
    }

    function levelOf(uint256 colonyId, Building building) external view returns (uint8) {
        return _effectiveLevels(_colonies[colonyId])[uint256(building)];
    }

    function levelsOf(uint256 colonyId) external view returns (uint8[8] memory) {
        return _effectiveLevels(_colonies[colonyId]);
    }

    function getColony(uint256 colonyId) external view returns (ColonyView memory v) {
        Colony storage c = _colonies[colonyId];
        if (c.foundedAt == 0) revert UnknownColony();
        bool done = c.upgrading && block.timestamp >= c.upgradeEndsAt;
        v = ColonyView({
            owner: colonies.ownerOf(colonyId),
            name: c.name,
            levels: _effectiveLevels(c),
            foundedAt: c.foundedAt,
            upgrading: c.upgrading && !done,
            upgradeTarget: c.upgradeTarget,
            upgradeEndsAt: c.upgradeEndsAt
        });
    }

    // ------------------------------------------------------------------ internal

    function _onlyOwner(uint256 colonyId) internal view {
        if (colonies.ownerOf(colonyId) != msg.sender) revert NotColonyOwner();
    }

    function _sync(uint256 colonyId, Colony storage c) internal {
        if (!c.upgrading || block.timestamp < c.upgradeEndsAt) return;
        uint256 b = uint256(c.upgradeTarget);
        uint8 newLevel = c.levels[b] + 1;
        c.levels[b] = newLevel;
        c.upgrading = false;
        _pushEconomy(colonyId, c.levels, c.upgradeEndsAt);
        emit UpgradeCompleted(colonyId, c.upgradeTarget, newLevel);
    }

    function _pushEconomy(uint256 colonyId, uint8[8] storage levels, uint256 effectiveAt) internal {
        uint8[8] memory lv = levels;
        (uint256[3] memory rate, uint256[3] memory cap) = config.economy(lv);
        ledger.updateEconomy(colonyId, effectiveAt, rate, cap);
    }

    function _effectiveLevels(Colony storage c) internal view returns (uint8[8] memory lv) {
        lv = c.levels;
        if (c.upgrading && block.timestamp >= c.upgradeEndsAt) lv[uint256(c.upgradeTarget)] += 1;
    }
}
