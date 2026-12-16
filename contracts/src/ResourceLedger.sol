// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Resource} from "./Types.sol";

/// @title ResourceLedger
/// @notice Gold / Food / Iron balances per colony. Not transferable between players except through
///         game contracts (GAME_ROLE), so resources cannot be farmed and dumped on a market.
/// @dev Production is lazy: balance = stored + rate * elapsed, capped. No server or keeper "tick" is needed.
///      Integer division drops up to 1 unit per resource per settlement; acceptable for gameplay.
contract ResourceLedger is AccessControl {
    bytes32 public constant GAME_ROLE = keccak256("GAME_ROLE");

    struct Account {
        uint256[3] stored;
        uint256[3] ratePerHour;
        uint256[3] cap;
        uint64 lastUpdate;
        bool exists;
    }

    mapping(uint256 colonyId => Account) internal _accounts;

    event AccountOpened(uint256 indexed colonyId, uint256[3] initial);
    event EconomyUpdated(uint256 indexed colonyId, uint256[3] ratePerHour, uint256[3] cap);
    event Spent(uint256 indexed colonyId, uint256[3] amounts);
    event Credited(uint256 indexed colonyId, uint256[3] amounts);

    error AccountExists(uint256 colonyId);
    error UnknownAccount(uint256 colonyId);
    error InsufficientResources(Resource resource, uint256 have, uint256 need);

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    // ------------------------------------------------------------------ game actions

    function open(uint256 colonyId, uint256[3] calldata initial) external onlyRole(GAME_ROLE) {
        Account storage a = _accounts[colonyId];
        if (a.exists) revert AccountExists(colonyId);
        a.exists = true;
        a.stored = initial;
        a.lastUpdate = uint64(block.timestamp);
        emit AccountOpened(colonyId, initial);
    }

    /// @notice Settle production up to `effectiveAt` with the old rates, then switch to the new ones.
    /// @dev `effectiveAt` lets an upgrade that finished in the past start producing from its finish time.
    function updateEconomy(
        uint256 colonyId,
        uint256 effectiveAt,
        uint256[3] calldata ratePerHour,
        uint256[3] calldata cap
    ) external onlyRole(GAME_ROLE) {
        Account storage a = _get(colonyId);
        _accrue(a, effectiveAt > block.timestamp ? block.timestamp : effectiveAt);
        a.ratePerHour = ratePerHour;
        a.cap = cap;
        emit EconomyUpdated(colonyId, ratePerHour, cap);
    }

    function spend(uint256 colonyId, uint256[3] calldata amounts) external onlyRole(GAME_ROLE) {
        Account storage a = _get(colonyId);
        _accrue(a, block.timestamp);
        for (uint256 i; i < 3; ++i) {
            uint256 have = a.stored[i];
            if (have < amounts[i]) revert InsufficientResources(Resource(i), have, amounts[i]);
            a.stored[i] = have - amounts[i];
        }
        emit Spent(colonyId, amounts);
    }

    /// @notice Add resources, limited by storage capacity. Returns the amounts actually added.
    function credit(uint256 colonyId, uint256[3] calldata amounts)
        external
        onlyRole(GAME_ROLE)
        returns (uint256[3] memory credited)
    {
        Account storage a = _get(colonyId);
        _accrue(a, block.timestamp);
        for (uint256 i; i < 3; ++i) {
            uint256 s = a.stored[i];
            uint256 c = a.cap[i];
            if (s >= c) continue;
            uint256 room = c - s;
            credited[i] = amounts[i] > room ? room : amounts[i];
            a.stored[i] = s + credited[i];
        }
        emit Credited(colonyId, credited);
    }

    // ------------------------------------------------------------------ views

    function exists(uint256 colonyId) external view returns (bool) {
        return _accounts[colonyId].exists;
    }

    /// @notice Live balances including production since the last settlement.
    function balancesOf(uint256 colonyId) external view returns (uint256[3] memory bal) {
        Account storage a = _get(colonyId);
        uint256 dt = block.timestamp - a.lastUpdate;
        for (uint256 i; i < 3; ++i) {
            bal[i] = _produced(a.stored[i], a.ratePerHour[i], a.cap[i], dt);
        }
    }

    function economyOf(uint256 colonyId)
        external
        view
        returns (uint256[3] memory ratePerHour, uint256[3] memory cap, uint64 lastUpdate)
    {
        Account storage a = _get(colonyId);
        return (a.ratePerHour, a.cap, a.lastUpdate);
    }

    // ------------------------------------------------------------------ internal

    function _get(uint256 colonyId) internal view returns (Account storage a) {
        a = _accounts[colonyId];
        if (!a.exists) revert UnknownAccount(colonyId);
    }

    function _accrue(Account storage a, uint256 toTime) internal {
        uint256 last = a.lastUpdate;
        if (toTime <= last) return;
        uint256 dt = toTime - last;
        for (uint256 i; i < 3; ++i) {
            a.stored[i] = _produced(a.stored[i], a.ratePerHour[i], a.cap[i], dt);
        }
        a.lastUpdate = uint64(toTime);
    }

    function _produced(uint256 stored, uint256 rate, uint256 cap, uint256 dt) internal pure returns (uint256) {
        if (stored >= cap) return stored; // over-cap balances (e.g. starting gift) are kept but don't grow
        uint256 next = stored + (rate * dt) / 3600;
        return next > cap ? cap : next;
    }
}
