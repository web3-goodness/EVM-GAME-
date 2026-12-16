// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title BattleMath
/// @notice Deterministic raid simulation. Same inputs + seed => same result, so clients can replay any battle.
/// @dev Mirrored exactly in web/src/game/battle.ts. Change both together.
///
/// Model (5 rounds, both sides act simultaneously each round):
///  - Units are HP pools per type; alive = ceil(pool / unitHp).
///  - Attackers must defeat the defending garrison before touching buildings. Leftover damage spills over.
///  - Buildings are hit in order: Wall first, then the rest in a seed-shuffled order.
///  - Catapults deal 2x damage to Tower and Wall, and 0.5x to units.
///  - Counters: Spearman > Cavalry > Archer > Spearman (150%).
///  - Defenders: Tower (while standing) + garrison at 50% attack.
///  - Each side's damage is scaled by 90-110% per round from the seed.
library BattleMath {
    uint256 internal constant ROUNDS = 5;
    uint256 internal constant GARRISON_ATTACK_PCT = 50;
    uint256 internal constant TOWER = 6;
    uint256 internal constant WALL = 7;
    uint256 internal constant CATAPULT = 3;

    struct Input {
        uint32[4] attackers;
        uint32[4] garrison;
        uint8[8] levels;
        uint32[4] unitAttack;
        uint32[4] unitHp;
        uint256 towerDamagePerLevel;
        uint256 seed;
    }

    struct Result {
        uint32[4] attackerSurvivors;
        uint32[4] garrisonSurvivors;
        uint16 destructionBps;
        bool townHallDestroyed;
        uint8 stars;
    }

    /// @dev Building HP per level: TownHall, GoldMine, Farm, IronMine, Storage, Barracks, Tower, Wall.
    function hpPerLevel(uint256 b) internal pure returns (uint256) {
        if (b == 0) return 250;
        if (b <= 3) return 80;
        if (b <= 5) return 120;
        if (b == TOWER) return 150;
        return 200;
    }

    /// @dev Damage % of unit type i against unit type j.
    function counterPct(uint256 i, uint256 j) internal pure returns (uint256) {
        if (i == CATAPULT) return 50;
        if ((i == 0 && j == 2) || (i == 2 && j == 1) || (i == 1 && j == 0)) return 150;
        return 100;
    }

    function roundRandom(uint256 seed, uint256 k) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(seed, k)));
    }

    struct State {
        uint256[4] att; // attacker HP pools
        uint256[4] def; // garrison HP pools
        uint256[8] hp; // building HP
        uint8[8] order;
        uint256 n;
        uint256 towerDmg;
    }

    function simulate(Input memory inp) internal pure returns (Result memory r) {
        State memory s;
        uint256 totalHp;
        for (uint256 i; i < 4; ++i) {
            s.att[i] = uint256(inp.attackers[i]) * inp.unitHp[i];
            s.def[i] = uint256(inp.garrison[i]) * inp.unitHp[i];
        }
        for (uint256 b; b < 8; ++b) {
            s.hp[b] = uint256(inp.levels[b]) * hpPerLevel(b);
            totalHp += s.hp[b];
        }
        (s.order, s.n) = targetOrder(inp.levels, inp.seed);
        s.towerDmg = uint256(inp.levels[TOWER]) * inp.towerDamagePerLevel;

        for (uint256 round; round < ROUNDS; ++round) {
            if (!playRound(s, inp, round)) break;
        }

        uint256[4] memory attEnd = alive(s.att, inp.unitHp);
        uint256[4] memory defEnd = alive(s.def, inp.unitHp);
        for (uint256 i; i < 4; ++i) {
            r.attackerSurvivors[i] = uint32(attEnd[i]);
            r.garrisonSurvivors[i] = uint32(defEnd[i]);
        }
        uint256 remaining = sum8(s.hp);
        r.destructionBps = totalHp == 0 ? 10_000 : uint16(((totalHp - remaining) * 10_000) / totalHp);
        r.townHallDestroyed = inp.levels[0] > 0 && s.hp[0] == 0;
        r.stars = (r.destructionBps >= 5000 ? 1 : 0) + (r.townHallDestroyed ? 1 : 0) + (r.destructionBps == 10_000 ? 1 : 0);
    }

    /// @dev One simultaneous round. Returns false when the battle is already over.
    function playRound(State memory s, Input memory inp, uint256 round) internal pure returns (bool) {
        uint256[4] memory attAlive = alive(s.att, inp.unitHp);
        if (sum(attAlive) == 0 || sum8(s.hp) == 0) return false;
        uint256[4] memory defAlive = alive(s.def, inp.unitHp);

        uint256 rnd = roundRandom(inp.seed, round);
        uint256 varA = 90 + (rnd % 21);
        uint256 varD = 90 + ((rnd >> 128) % 21);

        // Defender damage, from the start-of-round state.
        uint256 dDmg = s.hp[TOWER] > 0 ? s.towerDmg : 0;
        dDmg += (unitDamage(defAlive, s.att, inp.unitAttack) * GARRISON_ATTACK_PCT) / 100;
        dDmg = (dDmg * varD) / 100;

        uint256 frac = strikeGarrison(s, inp, attAlive, varA);
        if (frac > 0) strikeBuildings(s, inp, attAlive, varA, frac);

        applyDamage(s.att, dDmg);
        return true;
    }

    /// @dev Attackers hit the garrison. Returns the share of their damage (bps) left for buildings.
    function strikeGarrison(State memory s, Input memory inp, uint256[4] memory attAlive, uint256 varA)
        internal
        pure
        returns (uint256 frac)
    {
        uint256 defTotal = sum(s.def);
        if (defTotal == 0) return 10_000;
        uint256 g = (unitDamage(attAlive, s.def, inp.unitAttack) * varA) / 100;
        if (g >= defTotal && g > 0) {
            for (uint256 j; j < 4; ++j) {
                s.def[j] = 0;
            }
            return ((g - defTotal) * 10_000) / g;
        }
        applyDamage(s.def, g);
        return 0;
    }

    /// @dev Attackers hit buildings in target order with `frac` bps of their full damage.
    function strikeBuildings(State memory s, Input memory inp, uint256[4] memory attAlive, uint256 varA, uint256 frac)
        internal
        pure
    {
        uint256 normal;
        for (uint256 i; i < 3; ++i) {
            normal += attAlive[i] * inp.unitAttack[i];
        }
        uint256 siege = (attAlive[CATAPULT] * inp.unitAttack[CATAPULT] * varA) / 100;
        normal = (normal * varA) / 100;
        for (uint256 k; k < s.n && frac > 0; ++k) {
            uint256 b = s.order[k];
            if (s.hp[b] == 0) continue;
            uint256 power = (b == TOWER || b == WALL) ? normal + 2 * siege : normal + siege;
            power = (power * frac) / 10_000;
            if (power == 0) break;
            if (power >= s.hp[b]) {
                frac = (frac * (power - s.hp[b])) / power;
                s.hp[b] = 0;
            } else {
                s.hp[b] -= power;
                frac = 0;
            }
        }
    }

    /// @notice Wall first (if built), then every other built building in a seed-shuffled order.
    function targetOrder(uint8[8] memory levels, uint256 seed) internal pure returns (uint8[8] memory order, uint256 n) {
        if (levels[WALL] > 0) order[n++] = uint8(WALL);
        uint256 start = n;
        for (uint256 b; b < 7; ++b) {
            if (levels[b] > 0) order[n++] = uint8(b);
        }
        uint256 m = n - start;
        for (uint256 i = m; i > 1; --i) {
            uint256 j = roundRandom(seed, 1000 + i) % i;
            (order[start + i - 1], order[start + j]) = (order[start + j], order[start + i - 1]);
        }
    }

    /// @dev Damage a group of alive units deals to target pools, with counters weighted by target HP share.
    function unitDamage(uint256[4] memory aliveCounts, uint256[4] memory targets, uint32[4] memory attack)
        internal
        pure
        returns (uint256 dmg)
    {
        uint256 total = sum(targets);
        if (total == 0) return 0;
        for (uint256 i; i < 4; ++i) {
            if (aliveCounts[i] == 0) continue;
            uint256 m;
            for (uint256 j; j < 4; ++j) {
                m += targets[j] * counterPct(i, j);
            }
            dmg += (aliveCounts[i] * attack[i] * m) / (total * 100);
        }
    }

    /// @dev Spread damage across pools in proportion to their HP.
    function applyDamage(uint256[4] memory pools, uint256 dmg) internal pure {
        uint256 total = sum(pools);
        if (total == 0 || dmg == 0) return;
        if (dmg >= total) {
            for (uint256 j; j < 4; ++j) {
                pools[j] = 0;
            }
            return;
        }
        for (uint256 j; j < 4; ++j) {
            pools[j] -= (dmg * pools[j]) / total;
        }
    }

    function alive(uint256[4] memory pools, uint32[4] memory unitHp) internal pure returns (uint256[4] memory a) {
        for (uint256 i; i < 4; ++i) {
            if (unitHp[i] != 0) a[i] = (pools[i] + unitHp[i] - 1) / unitHp[i];
        }
    }

    function sum(uint256[4] memory a) internal pure returns (uint256 s) {
        s = a[0] + a[1] + a[2] + a[3];
    }

    function sum8(uint256[8] memory a) internal pure returns (uint256 s) {
        for (uint256 i; i < 8; ++i) {
            s += a[i];
        }
    }
}
