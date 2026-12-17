// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Building, Unit} from "./Types.sol";

/// @title GameConfig
/// @notice All balancing numbers live here so the game can be tuned without redeploying gameplay contracts.
/// @dev Scaling rules:
///      - upgrade cost to level L  = baseCost * L^2
///      - upgrade time to level L  = baseTime * L^2 (seconds)
///      - producers (mines/farm)   = baseOutput * level   resources per hour
///      - TownHall / Storage cap   = baseOutput * level^2 added to every resource cap
///      - Barracks army capacity   = baseOutput * level   housing space
///      - Tower / Wall             = baseOutput * level   defense points (Phase 3)
contract GameConfig is Ownable {
    struct BuildingSpec {
        uint256[3] baseCost; // [gold, food, iron]
        uint32 baseTime;
        uint8 maxLevel;
        uint256 baseOutput;
    }

    struct UnitSpec {
        uint256[3] cost; // per unit, [gold, food, iron]
        uint32 trainTime; // seconds per unit
        uint8 barracksLevel; // barracks level required to train
        uint16 housing; // army capacity used per unit
        uint32 attack;
        uint32 hitpoints;
    }

    mapping(Building => BuildingSpec) internal _buildings;
    mapping(Unit => UnitSpec) internal _units;

    event BuildingSpecSet(Building indexed building);
    event UnitSpecSet(Unit indexed unit);

    error InvalidLevel();
    error InvalidSpec();

    constructor(address owner_) Ownable(owner_) {
        _setDefaults();
    }

    // ------------------------------------------------------------------ views

    function buildingSpec(Building b) external view returns (BuildingSpec memory) {
        return _buildings[b];
    }

    function unitSpec(Unit u) external view returns (UnitSpec memory) {
        return _units[u];
    }

    function maxLevel(Building b) external view returns (uint8) {
        return _buildings[b].maxLevel;
    }

    function upgradeCost(Building b, uint256 toLevel) external view returns (uint256[3] memory cost) {
        if (toLevel == 0) revert InvalidLevel();
        BuildingSpec storage s = _buildings[b];
        uint256 m = toLevel * toLevel;
        for (uint256 i; i < 3; ++i) {
            cost[i] = s.baseCost[i] * m;
        }
    }

    function upgradeTime(Building b, uint256 toLevel) external view returns (uint256) {
        if (toLevel == 0) revert InvalidLevel();
        return uint256(_buildings[b].baseTime) * toLevel * toLevel;
    }

    function armyCapacity(uint256 barracksLevel) external view returns (uint256) {
        return _buildings[Building.Barracks].baseOutput * barracksLevel;
    }

    /// @notice Production rates and storage caps for a colony with the given building levels.
    function economy(uint8[8] calldata levels)
        external
        view
        returns (uint256[3] memory ratePerHour, uint256[3] memory cap)
    {
        ratePerHour[0] = _buildings[Building.GoldMine].baseOutput * levels[uint256(Building.GoldMine)];
        ratePerHour[1] = _buildings[Building.Farm].baseOutput * levels[uint256(Building.Farm)];
        ratePerHour[2] = _buildings[Building.IronMine].baseOutput * levels[uint256(Building.IronMine)];

        uint256 th = levels[uint256(Building.TownHall)];
        uint256 st = levels[uint256(Building.Storage)];
        uint256 c =
            _buildings[Building.TownHall].baseOutput * th * th + _buildings[Building.Storage].baseOutput * st * st;
        cap[0] = c;
        cap[1] = c;
        cap[2] = c;
    }

    // ------------------------------------------------------------------ admin

    function setBuildingSpec(Building b, BuildingSpec calldata spec) external onlyOwner {
        if (spec.maxLevel == 0) revert InvalidSpec();
        _buildings[b] = spec;
        emit BuildingSpecSet(b);
    }

    function setUnitSpec(Unit u, UnitSpec calldata spec) external onlyOwner {
        if (spec.housing == 0 || spec.barracksLevel == 0) revert InvalidSpec();
        _units[u] = spec;
        emit UnitSpecSet(u);
    }

    // ------------------------------------------------------------------ defaults

    function _setDefaults() private {
        // Note: TownHall max level caps every other building's level.
        _b(Building.TownHall, [uint256(500), 500, 150], 60, 10, 1000);
        _b(Building.GoldMine, [uint256(100), 150, 50], 30, 10, 200);
        _b(Building.Farm, [uint256(150), 100, 50], 30, 10, 200);
        _b(Building.IronMine, [uint256(150), 150, 0], 20, 10, 160); // iron was the slow resource: faster to build, more output
        _b(Building.Storage, [uint256(200), 100, 100], 45, 10, 2500);
        _b(Building.Barracks, [uint256(300), 200, 100], 60, 10, 20);
        _b(Building.Tower, [uint256(400), 100, 220], 90, 10, 50);
        _b(Building.Wall, [uint256(100), 0, 180], 40, 10, 30);

        _u(Unit.Spearman, [uint256(0), 50, 20], 20, 1, 1, 10, 60);
        _u(Unit.Archer, [uint256(30), 40, 10], 25, 2, 1, 14, 35);
        _u(Unit.Cavalry, [uint256(60), 80, 40], 45, 4, 3, 30, 140);
        _u(Unit.Catapult, [uint256(100), 40, 120], 90, 6, 5, 80, 90);
    }

    function _b(Building b, uint256[3] memory cost, uint32 time, uint8 maxLvl, uint256 output) private {
        _buildings[b] = BuildingSpec(cost, time, maxLvl, output);
    }

    function _u(Unit u, uint256[3] memory cost, uint32 time, uint8 bl, uint16 housing, uint32 atk, uint32 hp)
        private
    {
        _units[u] = UnitSpec(cost, time, bl, housing, atk, hp);
    }
}
