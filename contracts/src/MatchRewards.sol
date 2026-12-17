// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ResourceLedger} from "./ResourceLedger.sol";
import {IGems} from "./interfaces/IEconomy.sol";

/// @title MatchRewards
/// @notice Settles the result of a completed 1v1 match (Champion Duel or live Modern Warfare): the winner's colony
///         gains resources and gems, the loser's colony loses a smaller amount. The game server decides who won
///         (it runs the match) and calls `settle` with its SETTLER key; this contract is what keeps that key from
///         doing anything else:
///         - each match id settles once, ever (no double claims, even if the server retries);
///         - every amount is limited by caps that only the admin can change;
///         - resources only move between the two players' own colonies (ownership is checked here);
///         - a loser never goes below zero: losses are limited to what they hold.
///         The SETTLER key cannot mint arbitrary gems, set economies or touch any other colony.
contract MatchRewards is AccessControl {
    bytes32 public constant SETTLER_ROLE = keccak256("SETTLER_ROLE");

    IERC721 public immutable colonies;
    ResourceLedger public immutable ledger;
    IGems public immutable gems;

    /// @notice Largest amounts one settlement may move (gold, food, iron; gems).
    struct Caps {
        uint256[3] winResources;
        uint256[3] lossResources;
        uint256 winGems;
        uint256 lossGems;
    }

    Caps internal _caps;
    mapping(bytes32 matchId => bool) public settled;

    event CapsSet(uint256[3] winResources, uint256[3] lossResources, uint256 winGems, uint256 lossGems);
    event MatchSettled(
        bytes32 indexed matchId,
        address indexed winner,
        address indexed loser,
        uint256[3] wonResources,
        uint256[3] lostResources,
        uint256 wonGems,
        uint256 lostGems
    );

    error AlreadySettled(bytes32 matchId);
    error BadPlayers();
    error OverCap();
    error NotColonyOwner(uint256 colonyId, address player);

    constructor(address admin, IERC721 colonies_, ResourceLedger ledger_, IGems gems_, Caps memory caps_) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        colonies = colonies_;
        ledger = ledger_;
        gems = gems_;
        _setCaps(caps_);
    }

    function caps() external view returns (Caps memory) {
        return _caps;
    }

    function setCaps(Caps calldata caps_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setCaps(caps_);
    }

    /// @notice One completed match. A colony id of 0 means that player has no colony (then only gems move).
    ///         lossGems is already limited by the server to gems the loser won in matches; capped and clamped here too.
    struct Result {
        bytes32 matchId;
        address winner;
        uint256 winnerColony;
        address loser;
        uint256 loserColony;
        uint256[3] winResources;
        uint256[3] lossResources;
        uint256 winGems;
        uint256 lossGems;
    }

    function settle(Result calldata r) external onlyRole(SETTLER_ROLE) {
        if (settled[r.matchId]) revert AlreadySettled(r.matchId);
        if (r.winner == address(0) || r.loser == address(0) || r.winner == r.loser) revert BadPlayers();
        _checkCaps(r);
        settled[r.matchId] = true;
        uint256[3] memory lost = _takeResources(r.loser, r.loserColony, r.lossResources);
        uint256[3] memory won = _giveResources(r.winner, r.winnerColony, r.winResources);
        emit MatchSettled(
            r.matchId, r.winner, r.loser, won, lost, _giveGems(r.winner, r.winGems, r.matchId), _takeGems(r.loser, r.lossGems, r.matchId)
        );
    }

    function _checkCaps(Result calldata r) internal view {
        Caps storage c = _caps;
        for (uint256 i; i < 3; ++i) {
            if (r.winResources[i] > c.winResources[i] || r.lossResources[i] > c.lossResources[i]) revert OverCap();
        }
        if (r.winGems > c.winGems || r.lossGems > c.lossGems) revert OverCap();
    }

    function _takeResources(address loser, uint256 colony, uint256[3] calldata amounts) internal returns (uint256[3] memory lost) {
        if (colony == 0) return lost;
        if (colonies.ownerOf(colony) != loser) revert NotColonyOwner(colony, loser);
        uint256[3] memory have = ledger.balancesOf(colony);
        for (uint256 i; i < 3; ++i) lost[i] = amounts[i] < have[i] ? amounts[i] : have[i];
        ledger.spend(colony, lost);
    }

    function _giveResources(address winner, uint256 colony, uint256[3] calldata amounts) internal returns (uint256[3] memory won) {
        if (colony == 0) return won;
        if (colonies.ownerOf(colony) != winner) revert NotColonyOwner(colony, winner);
        won = ledger.credit(colony, amounts); // limited by the winner's storage
    }

    function _takeGems(address loser, uint256 amount, bytes32 matchId) internal returns (uint256 taken) {
        if (amount == 0) return 0;
        uint256 bal = gems.balanceOf(loser);
        taken = amount < bal ? amount : bal;
        if (taken > 0) gems.spend(loser, taken, matchId);
    }

    function _giveGems(address winner, uint256 amount, bytes32 matchId) internal returns (uint256) {
        if (amount == 0) return 0;
        // the daily mint cap may be reached: the resources still settle, the gems are simply not paid
        try gems.mint(winner, amount, matchId) {
            return amount;
        } catch {
            return 0;
        }
    }

    function _setCaps(Caps memory caps_) internal {
        _caps = caps_;
        emit CapsSet(caps_.winResources, caps_.lossResources, caps_.winGems, caps_.lossGems);
    }
}
