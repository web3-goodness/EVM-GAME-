// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Building, Unit} from "./Types.sol";
import {ColonyNFT} from "./ColonyNFT.sol";
import {ColonyCore} from "./ColonyCore.sol";
import {ResourceLedger} from "./ResourceLedger.sol";
import {Barracks} from "./Barracks.sol";
import {GameConfig} from "./GameConfig.sol";
import {BattleMath} from "./BattleMath.sol";
import {IRandomness, IRandomnessConsumer} from "./Randomness.sol";

/// @title BattleEngine
/// @notice Raids between colonies: army deployment, on-chain resolution, loot, trophies and shields.
/// @dev Flow: attack() locks the sent units and requests a seed; fulfillSeed() (same tx or later) resolves.
///      The defender's buildings and garrison are snapshotted at attack time, so a battle can always be replayed
///      from getBattle() + BattleMath.
contract BattleEngine is AccessControl, ReentrancyGuard, IRandomnessConsumer {
    uint256 public constant LOOT_BPS = 2000; // up to 20% of unprotected resources, scaled by destruction
    uint256 public constant PROTECTED_BASE = 500; // never lootable
    uint256 public constant PROTECTED_PER_STORAGE = 250; // * storageLevel^2, never lootable
    uint256 public constant FOOD_PER_HOUSING = 10; // food to send one housing slot into battle
    uint256 public constant MATCH_RANGE = 300; // can't attack colonies with 300+ fewer trophies
    uint256 public constant REPEAT_WINDOW = 24 hours; // hitting the same colony again halves rewards

    ColonyNFT public immutable colonies;
    ColonyCore public immutable core;
    ResourceLedger public immutable ledger;
    Barracks public immutable barracks;
    GameConfig public immutable config;
    IRandomness public randomness;
    /// @notice Optional external simulator (the Yul build of BattleMath). address(0) = Solidity library.
    address public simulator;

    uint64 public shieldPerStar = 4 hours;
    uint64 public newbieProtection = 2 hours;

    enum Status {
        None,
        Pending,
        Resolved
    }

    struct Battle {
        uint256 attackerId;
        uint256 defenderId;
        uint32[4] sent;
        uint32[4] garrison;
        uint8[8] defenderLevels;
        uint64 startedAt;
        Status status;
        bool repeat;
        uint256 seed;
        uint32[4] attackerLosses;
        uint32[4] defenderLosses;
        uint256[3] loot;
        uint16 destructionBps;
        uint8 stars;
        int32 attackerTrophyDelta;
        int32 defenderTrophyDelta;
    }

    struct ColonySummary {
        uint256 id;
        address owner;
        string name;
        uint32 trophies;
        uint64 shieldUntil;
        uint8 townHall;
        bool inBattle;
    }

    uint256 public battleCount;
    mapping(uint256 battleId => Battle) internal _battles;
    mapping(uint256 colonyId => uint32) public trophies;
    mapping(uint256 colonyId => uint64) public shieldUntil;
    mapping(uint256 colonyId => bool) public hasAttacked;
    mapping(uint256 colonyId => uint256 battleId) public activeBattle;
    mapping(uint256 attackerId => mapping(uint256 defenderId => uint64)) public lastAttackAt;

    event BattleStarted(uint256 indexed battleId, uint256 indexed attackerId, uint256 indexed defenderId, uint32[4] sent);
    event BattleResolved(
        uint256 indexed battleId,
        uint256 indexed attackerId,
        uint256 indexed defenderId,
        uint8 stars,
        uint16 destructionBps
    );
    event RandomnessSet(address randomness);
    event SimulatorSet(address simulator);
    event ShieldParamsSet(uint64 shieldPerStar, uint64 newbieProtection);

    error NotColonyOwner();
    error CannotAttackSelf();
    error AlreadyInBattle(uint256 colonyId);
    error TargetShielded(uint64 until);
    error OutOfRange(uint32 attackerTrophies, uint32 defenderTrophies);
    error NoUnitsSent();
    error OnlyRandomness();
    error NotPending(uint256 battleId);
    error UnknownBattle(uint256 battleId);
    error SimulatorFailed();

    constructor(
        address admin,
        ColonyNFT colonies_,
        ColonyCore core_,
        ResourceLedger ledger_,
        Barracks barracks_,
        GameConfig config_,
        IRandomness randomness_
    ) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        colonies = colonies_;
        core = core_;
        ledger = ledger_;
        barracks = barracks_;
        config = config_;
        randomness = randomness_;
    }

    // ------------------------------------------------------------------ actions

    function attack(uint256 attackerId, uint256 defenderId, uint32[4] calldata sent)
        external
        nonReentrant
        returns (uint256 battleId)
    {
        if (colonies.ownerOf(attackerId) != msg.sender) revert NotColonyOwner();
        if (colonies.ownerOf(defenderId) == msg.sender) revert CannotAttackSelf();
        if (activeBattle[attackerId] != 0) revert AlreadyInBattle(attackerId);
        if (activeBattle[defenderId] != 0) revert AlreadyInBattle(defenderId);

        uint64 shield = shieldOf(defenderId);
        if (shield > block.timestamp) revert TargetShielded(shield);
        uint32 at = trophies[attackerId];
        uint32 dt = trophies[defenderId];
        if (uint256(dt) + MATCH_RANGE < at) revert OutOfRange(at, dt);

        core.sync(attackerId);
        core.sync(defenderId);

        uint256 housing;
        for (uint256 i; i < 4; ++i) {
            housing += uint256(sent[i]) * config.unitSpec(Unit(i)).housing;
        }
        if (housing == 0) revert NoUnitsSent();
        ledger.spend(attackerId, [uint256(0), housing * FOOD_PER_HOUSING, 0]);
        barracks.removeUnits(attackerId, sent); // reverts with NotEnoughUnits

        // Attacking ends your own protection.
        shieldUntil[attackerId] = 0;
        hasAttacked[attackerId] = true;

        battleId = ++battleCount;
        Battle storage b = _battles[battleId];
        b.attackerId = attackerId;
        b.defenderId = defenderId;
        b.sent = sent;
        b.garrison = barracks.armyOf(defenderId);
        b.defenderLevels = core.levelsOf(defenderId);
        b.startedAt = uint64(block.timestamp);
        b.status = Status.Pending;
        uint64 last = lastAttackAt[attackerId][defenderId];
        b.repeat = last != 0 && block.timestamp < uint256(last) + REPEAT_WINDOW;
        activeBattle[attackerId] = battleId;
        activeBattle[defenderId] = battleId;

        emit BattleStarted(battleId, attackerId, defenderId, sent);
        randomness.requestSeed(battleId);
    }

    /// @notice Randomness callback. May arrive in the same transaction as attack() or later.
    function fulfillSeed(uint256 battleId, uint256 seed) external {
        if (msg.sender != address(randomness)) revert OnlyRandomness();
        Battle storage b = _battles[battleId];
        if (b.status != Status.Pending) revert NotPending(battleId);
        b.seed = seed;
        _resolve(battleId, b);
    }

    // ------------------------------------------------------------------ resolution

    function _resolve(uint256 battleId, Battle storage b) internal {
        BattleMath.Result memory r = simulate(_input(b));
        uint256 att = b.attackerId;
        uint256 def = b.defenderId;

        // Units: survivors return home; garrison losses are removed (capped by what is still there).
        uint32[4] memory survivors = r.attackerSurvivors;
        uint32[4] memory current = barracks.armyOf(def);
        uint32[4] memory defLosses;
        for (uint256 i; i < 4; ++i) {
            b.attackerLosses[i] = b.sent[i] - survivors[i];
            uint32 lost = b.garrison[i] - r.garrisonSurvivors[i];
            defLosses[i] = lost > current[i] ? current[i] : lost;
        }
        b.defenderLosses = defLosses;
        barracks.addUnits(att, survivors);
        barracks.removeUnits(def, defLosses);

        // Loot.
        uint256[3] memory loot = _lootFor(att, def, r.destructionBps, b.repeat);
        if (loot[0] + loot[1] + loot[2] > 0) {
            ledger.spend(def, loot);
            ledger.credit(att, loot);
        }
        b.loot = loot;

        // Trophies and shield.
        (int32 da, int32 dd) = trophyDelta(trophies[att], trophies[def], r.stars, b.repeat);
        trophies[att] = _addTrophies(trophies[att], da);
        trophies[def] = _addTrophies(trophies[def], dd);
        b.attackerTrophyDelta = da;
        b.defenderTrophyDelta = dd;
        if (r.stars > 0) shieldUntil[def] = uint64(block.timestamp + uint256(shieldPerStar) * r.stars);

        b.destructionBps = r.destructionBps;
        b.stars = r.stars;
        b.status = Status.Resolved;
        lastAttackAt[att][def] = uint64(block.timestamp);
        delete activeBattle[att];
        delete activeBattle[def];
        emit BattleResolved(battleId, att, def, r.stars, r.destructionBps);
    }

    /// @notice Run the battle maths through the configured simulator (Yul) or the Solidity library.
    function simulate(BattleMath.Input memory inp) public view returns (BattleMath.Result memory) {
        address sim = simulator;
        if (sim == address(0)) return BattleMath.simulate(inp);
        (bool ok, bytes memory out) = sim.staticcall(abi.encode(inp));
        if (!ok || out.length != 352) revert SimulatorFailed();
        return abi.decode(out, (BattleMath.Result));
    }

    function _input(Battle storage b) internal view returns (BattleMath.Input memory inp) {
        inp.attackers = b.sent;
        inp.garrison = b.garrison;
        inp.levels = b.defenderLevels;
        for (uint256 i; i < 4; ++i) {
            GameConfig.UnitSpec memory s = config.unitSpec(Unit(i));
            inp.unitAttack[i] = s.attack;
            inp.unitHp[i] = s.hitpoints;
        }
        inp.towerDamagePerLevel = config.buildingSpec(Building.Tower).baseOutput;
        inp.seed = b.seed;
    }

    function _lootFor(uint256 att, uint256 def, uint256 destructionBps, bool repeat)
        internal
        view
        returns (uint256[3] memory loot)
    {
        uint256[3] memory available = lootable(def);
        uint256[3] memory attBal = ledger.balancesOf(att);
        (, uint256[3] memory attCap,) = ledger.economyOf(att);
        for (uint256 i; i < 3; ++i) {
            uint256 l = (available[i] * destructionBps) / 10_000;
            if (repeat) l /= 2;
            uint256 room = attCap[i] > attBal[i] ? attCap[i] - attBal[i] : 0;
            loot[i] = l > room ? room : l;
        }
    }

    function _addTrophies(uint32 t, int32 d) internal pure returns (uint32) {
        if (d >= 0) return t + uint32(d);
        uint32 down = uint32(-d);
        return down > t ? 0 : t - down;
    }

    // ------------------------------------------------------------------ views

    /// @notice Trophy change for attacker and defender. Beating stronger colonies pays more.
    function trophyDelta(uint32 attT, uint32 defT, uint8 stars, bool repeat) public pure returns (int32 da, int32 dd) {
        int256 diff = (int256(uint256(defT)) - int256(uint256(attT))) / 20;
        if (stars > 0) {
            int256 gain = _clamp(30 + diff, 5, 60) * int256(uint256(stars)) / 3;
            if (gain < 1) gain = 1;
            if (repeat) gain /= 2;
            int256 taken = gain > int256(uint256(defT)) ? int256(uint256(defT)) : gain;
            return (int32(gain), -int32(taken));
        }
        int256 loss = _clamp(20 - diff, 5, 40);
        int256 lost = loss > int256(uint256(attT)) ? int256(uint256(attT)) : loss;
        return (-int32(lost), int32(loss / 2));
    }

    /// @notice Resources an attacker could take at 100% destruction (before the attacker's storage limit).
    function lootable(uint256 colonyId) public view returns (uint256[3] memory out) {
        uint256[3] memory bal = ledger.balancesOf(colonyId);
        uint256 st = core.levelOf(colonyId, Building.Storage);
        uint256 protectedAmount = PROTECTED_BASE + PROTECTED_PER_STORAGE * st * st;
        for (uint256 i; i < 3; ++i) {
            out[i] = bal[i] > protectedAmount ? ((bal[i] - protectedAmount) * LOOT_BPS) / 10_000 : 0;
        }
    }

    /// @notice When the colony can next be attacked (shield or new-colony protection).
    function shieldOf(uint256 colonyId) public view returns (uint64) {
        uint64 s = shieldUntil[colonyId];
        if (!hasAttacked[colonyId]) {
            uint64 newbie = core.getColony(colonyId).foundedAt + newbieProtection;
            if (newbie > s) s = newbie;
        }
        return s;
    }

    function getBattle(uint256 battleId) external view returns (Battle memory) {
        if (_battles[battleId].status == Status.None) revert UnknownBattle(battleId);
        return _battles[battleId];
    }

    /// @notice Batch read for target lists and leaderboards.
    function summaries(uint256[] calldata ids) external view returns (ColonySummary[] memory out) {
        out = new ColonySummary[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            ColonyCore.ColonyView memory v = core.getColony(ids[i]);
            out[i] = ColonySummary({
                id: ids[i],
                owner: v.owner,
                name: v.name,
                trophies: trophies[ids[i]],
                shieldUntil: shieldOf(ids[i]),
                townHall: v.levels[uint256(Building.TownHall)],
                inBattle: activeBattle[ids[i]] != 0
            });
        }
    }

    // ------------------------------------------------------------------ admin

    function setRandomness(IRandomness r) external onlyRole(DEFAULT_ADMIN_ROLE) {
        randomness = r;
        emit RandomnessSet(address(r));
    }

    function setSimulator(address s) external onlyRole(DEFAULT_ADMIN_ROLE) {
        simulator = s;
        emit SimulatorSet(s);
    }

    function setShieldParams(uint64 perStar, uint64 newbie) external onlyRole(DEFAULT_ADMIN_ROLE) {
        shieldPerStar = perStar;
        newbieProtection = newbie;
        emit ShieldParamsSet(perStar, newbie);
    }

    function _clamp(int256 x, int256 lo, int256 hi) private pure returns (int256) {
        return x < lo ? lo : x > hi ? hi : x;
    }
}
