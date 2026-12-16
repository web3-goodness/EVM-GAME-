// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BattleMath} from "../src/BattleMath.sol";

/// Golden vectors produced by web/src/game/battle.ts. If these fail, the client replay and the chain disagree.
contract BattleMathTest is Test {
    function _sim(uint32[4] memory a, uint32[4] memory g, uint8[8] memory l, uint256 seed)
        internal
        pure
        returns (BattleMath.Result memory)
    {
        return BattleMath.simulate(
            BattleMath.Input({
                attackers: a,
                garrison: g,
                levels: l,
                unitAttack: [uint32(10), 14, 30, 80],
                unitHp: [uint32(60), 35, 140, 90],
                towerDamagePerLevel: 50,
                seed: seed
            })
        );
    }

    function _check(BattleMath.Result memory r, uint32[4] memory att, uint32[4] memory gar, uint16 bps, uint8 stars)
        internal
        pure
    {
        for (uint256 i; i < 4; ++i) {
            assertEq(r.attackerSurvivors[i], att[i], "attacker survivors");
            assertEq(r.garrisonSurvivors[i], gar[i], "garrison survivors");
        }
        assertEq(r.destructionBps, bps, "destruction");
        assertEq(r.stars, stars, "stars");
    }

    function test_Golden_Undefended() public pure {
        BattleMath.Result memory r = _sim([uint32(20), 0, 0, 0], [uint32(0), 0, 0, 0], [uint8(1), 1, 1, 0, 1, 0, 0, 0], 1);
        _check(r, [uint32(20), 0, 0, 0], [uint32(0), 0, 0, 0], 10_000, 3);
        assertTrue(r.townHallDestroyed);
    }

    function test_Golden_EqualGarrison() public pure {
        BattleMath.Result memory r = _sim([uint32(20), 0, 0, 0], [uint32(20), 0, 0, 0], [uint8(1), 1, 1, 0, 1, 1, 0, 0], 42);
        _check(r, [uint32(15), 0, 0, 0], [uint32(6), 0, 0, 0], 0, 0);
    }

    function test_Golden_Mixed() public pure {
        BattleMath.Result memory r =
            _sim([uint32(10), 10, 5, 2], [uint32(6), 4, 2, 0], [uint8(3), 2, 2, 1, 2, 2, 2, 3], 123456789);
        _check(r, [uint32(8), 8, 4, 2], [uint32(0), 0, 0, 0], 7715, 2);
        assertTrue(r.townHallDestroyed);
    }

    function test_Golden_Fortress() public pure {
        BattleMath.Result memory r =
            _sim([uint32(5), 0, 0, 0], [uint32(40), 30, 20, 8], [uint8(10), 10, 10, 10, 10, 10, 10, 10], 7);
        _check(r, [uint32(0), 0, 0, 0], [uint32(40), 30, 20, 8], 0, 0);
    }

    function test_Golden_SiegeVsWall() public pure {
        BattleMath.Result memory r = _sim([uint32(0), 0, 0, 4], [uint32(0), 0, 0, 0], [uint8(2), 1, 1, 1, 1, 1, 0, 3], 99);
        _check(r, [uint32(0), 0, 0, 4], [uint32(0), 0, 0, 0], 10_000, 3);
    }

    function test_Golden_TargetOrder() public pure {
        (uint8[8] memory order, uint256 n) = BattleMath.targetOrder([uint8(1), 1, 1, 1, 1, 1, 1, 1], 5);
        uint8[8] memory expected = [uint8(7), 6, 2, 5, 0, 1, 3, 4];
        assertEq(n, 8);
        for (uint256 i; i < 8; ++i) {
            assertEq(order[i], expected[i]);
        }
    }

    function test_WallAlwaysFirst() public pure {
        for (uint256 seed; seed < 20; ++seed) {
            (uint8[8] memory order,) = BattleMath.targetOrder([uint8(1), 1, 1, 0, 1, 0, 1, 2], seed);
            assertEq(order[0], 7);
        }
    }

    function testFuzz_SurvivorsNeverExceedInput(uint32 a0, uint32 a3, uint32 g0, uint32 g1, uint256 seed) public pure {
        uint32[4] memory a = [a0 % 500, 0, 0, a3 % 50];
        uint32[4] memory g = [g0 % 500, g1 % 500, 0, 0];
        BattleMath.Result memory r = _sim(a, g, [uint8(3), 2, 2, 1, 2, 2, 2, 3], seed);
        for (uint256 i; i < 4; ++i) {
            assertLe(r.attackerSurvivors[i], a[i]);
            assertLe(r.garrisonSurvivors[i], g[i]);
        }
        assertLe(r.destructionBps, 10_000);
        assertLe(r.stars, 3);
    }
}
