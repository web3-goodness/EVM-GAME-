// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Shared enums for Empire Wars. Arrays indexed by these use the enum's integer value.

/// @dev Each colony has one of each building; progress is measured in levels.
enum Building {
    TownHall, // gates the max level of every other building, adds storage
    GoldMine, // produces Gold
    Farm, // produces Food
    IronMine, // produces Iron
    Storage, // raises resource caps
    Barracks, // unlocks units and sets army capacity
    Tower, // defense (used by the battle engine in Phase 3)
    Wall // defense (used by the battle engine in Phase 3)
}

enum Resource {
    Gold,
    Food,
    Iron
}

/// @dev Counter loop for Phase 3 battles: Spearman > Cavalry > Archer > Spearman; Catapult hits buildings.
enum Unit {
    Spearman,
    Archer,
    Cavalry,
    Catapult
}

uint256 constant BUILDING_COUNT = 8;
uint256 constant RESOURCE_COUNT = 3;
uint256 constant UNIT_COUNT = 4;
