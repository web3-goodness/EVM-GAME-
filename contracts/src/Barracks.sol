// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Building, Unit} from "./Types.sol";
import {ColonyNFT} from "./ColonyNFT.sol";
import {ColonyCore} from "./ColonyCore.sol";
import {ResourceLedger} from "./ResourceLedger.sol";
import {GameConfig} from "./GameConfig.sol";

/// @title Barracks
/// @notice Training soldiers. One training batch at a time; units finish one by one and join the army lazily.
/// @dev BATTLE_ROLE (the Phase 3 BattleEngine) can remove units lost in combat.
contract Barracks is AccessControl {
    bytes32 public constant BATTLE_ROLE = keccak256("BATTLE_ROLE");
    bytes32 public constant SHOP_ROLE = keccak256("SHOP_ROLE");

    ColonyNFT public immutable colonies;
    ColonyCore public immutable core;
    ResourceLedger public immutable ledger;
    GameConfig public immutable config;

    struct TrainingQueue {
        Unit unit;
        uint32 remaining;
        uint32 timePerUnit;
        uint64 startedAt; // start time of the unit currently in training
    }

    mapping(uint256 colonyId => uint32[4]) internal _army;
    mapping(uint256 colonyId => TrainingQueue) internal _queue;

    event TrainingStarted(uint256 indexed colonyId, Unit indexed unit, uint32 count, uint64 finishesAt);
    event TroopsReady(uint256 indexed colonyId, Unit indexed unit, uint32 count);
    event UnitsRemoved(uint256 indexed colonyId, uint32[4] losses);
    event UnitsAdded(uint256 indexed colonyId, uint32[4] units);

    error NotColonyOwner();
    error ZeroCount();
    error TrainingBusy();
    error BarracksTooLow(uint8 requiredLevel);
    error ArmyFull(uint256 used, uint256 needed, uint256 capacity);
    error NotEnoughUnits(Unit unit);
    error NothingTraining();

    constructor(address admin, ColonyNFT colonies_, ColonyCore core_, ResourceLedger ledger_, GameConfig config_) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        colonies = colonies_;
        core = core_;
        ledger = ledger_;
        config = config_;
    }

    // ------------------------------------------------------------------ actions

    function train(uint256 colonyId, Unit unit, uint32 count) external {
        if (colonies.ownerOf(colonyId) != msg.sender) revert NotColonyOwner();
        if (count == 0) revert ZeroCount();
        core.sync(colonyId);
        _collect(colonyId);

        TrainingQueue storage q = _queue[colonyId];
        if (q.remaining != 0) revert TrainingBusy();

        GameConfig.UnitSpec memory spec = config.unitSpec(unit);
        uint256 barracksLevel = core.levelOf(colonyId, Building.Barracks);
        if (barracksLevel < spec.barracksLevel) revert BarracksTooLow(spec.barracksLevel);

        uint256 used = housingUsed(colonyId);
        uint256 needed = uint256(count) * spec.housing;
        uint256 capacity = config.armyCapacity(barracksLevel);
        if (used + needed > capacity) revert ArmyFull(used, needed, capacity);

        uint256[3] memory cost;
        for (uint256 i; i < 3; ++i) {
            cost[i] = spec.cost[i] * count;
        }
        ledger.spend(colonyId, cost);

        q.unit = unit;
        q.remaining = count;
        q.timePerUnit = spec.trainTime;
        q.startedAt = uint64(block.timestamp);
        emit TrainingStarted(colonyId, unit, count, uint64(block.timestamp + uint256(count) * spec.trainTime));
    }

    /// @notice Move finished units from the queue into the army. Safe for anyone to call.
    function collect(uint256 colonyId) external {
        _collect(colonyId);
    }

    function removeUnits(uint256 colonyId, uint32[4] calldata losses) external onlyRole(BATTLE_ROLE) {
        _collect(colonyId);
        uint32[4] storage army = _army[colonyId];
        for (uint256 i; i < 4; ++i) {
            if (army[i] < losses[i]) revert NotEnoughUnits(Unit(i));
            army[i] -= losses[i];
        }
        emit UnitsRemoved(colonyId, losses);
    }

    /// @notice Finish the whole training batch immediately (paid speed-up). Only the Shop can call this.
    function finishTrainingNow(uint256 colonyId) external onlyRole(SHOP_ROLE) {
        _collect(colonyId);
        TrainingQueue storage q = _queue[colonyId];
        uint32 n = q.remaining;
        if (n == 0) revert NothingTraining();
        Unit unit = q.unit;
        _army[colonyId][uint256(unit)] += n;
        delete _queue[colonyId];
        emit TroopsReady(colonyId, unit, n);
    }

    /// @notice Return units to a colony (survivors coming home from a raid).
    function addUnits(uint256 colonyId, uint32[4] calldata units) external onlyRole(BATTLE_ROLE) {
        _collect(colonyId);
        uint32[4] storage army = _army[colonyId];
        for (uint256 i; i < 4; ++i) {
            army[i] += units[i];
        }
        emit UnitsAdded(colonyId, units);
    }

    // ------------------------------------------------------------------ views

    /// @notice Army including units that finished training but were not collected yet.
    function armyOf(uint256 colonyId) public view returns (uint32[4] memory army) {
        army = _army[colonyId];
        TrainingQueue storage q = _queue[colonyId];
        if (q.remaining != 0) army[uint256(q.unit)] += _finished(q);
    }

    function queueOf(uint256 colonyId)
        external
        view
        returns (Unit unit, uint32 remaining, uint64 finishesAt)
    {
        TrainingQueue storage q = _queue[colonyId];
        uint32 left = q.remaining - _finished(q);
        if (left == 0) return (q.unit, 0, 0);
        return (q.unit, left, uint64(q.startedAt + uint256(q.remaining) * q.timePerUnit));
    }

    function housingUsed(uint256 colonyId) public view returns (uint256 used) {
        uint32[4] memory army = armyOf(colonyId);
        TrainingQueue storage q = _queue[colonyId];
        uint32 inTraining = q.remaining - _finished(q);
        for (uint256 i; i < 4; ++i) {
            uint256 n = army[i];
            if (inTraining != 0 && uint256(q.unit) == i) n += inTraining;
            if (n != 0) used += n * config.unitSpec(Unit(i)).housing;
        }
    }

    // ------------------------------------------------------------------ internal

    function _finished(TrainingQueue storage q) internal view returns (uint32) {
        if (q.remaining == 0) return 0;
        if (q.timePerUnit == 0) return q.remaining;
        uint256 done = (block.timestamp - q.startedAt) / q.timePerUnit;
        return done >= q.remaining ? q.remaining : uint32(done);
    }

    function _collect(uint256 colonyId) internal {
        TrainingQueue storage q = _queue[colonyId];
        uint32 done = _finished(q);
        if (done == 0) return;
        Unit unit = q.unit;
        _army[colonyId][uint256(unit)] += done;
        if (done == q.remaining) {
            delete _queue[colonyId];
        } else {
            q.remaining -= done;
            q.startedAt += uint64(uint256(done) * q.timePerUnit);
        }
        emit TroopsReady(colonyId, unit, done);
    }
}
