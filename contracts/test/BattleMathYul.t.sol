// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {BattleMath} from "../src/BattleMath.sol";
import {RawDeploy} from "../script/RawDeploy.sol";

/// Differential tests: the Yul simulator must return exactly what the Solidity library returns.
contract BattleMathYulTest is Test {
    address yul;

    function setUp() public {
        yul = RawDeploy.yul("BattleMathYul");
    }

    function _input(uint32[4] memory a, uint32[4] memory g, uint8[8] memory l, uint256 seed)
        internal
        pure
        returns (BattleMath.Input memory)
    {
        return BattleMath.Input({
            attackers: a,
            garrison: g,
            levels: l,
            unitAttack: [uint32(10), 14, 30, 80],
            unitHp: [uint32(60), 35, 140, 90],
            towerDamagePerLevel: 50,
            seed: seed
        });
    }

    function _yul(BattleMath.Input memory inp) internal view returns (BattleMath.Result memory) {
        (bool ok, bytes memory out) = yul.staticcall(abi.encode(inp));
        require(ok && out.length == 352, "yul call failed");
        return abi.decode(out, (BattleMath.Result));
    }

    function _assertSame(BattleMath.Result memory a, BattleMath.Result memory b) internal pure {
        for (uint256 i; i < 4; ++i) {
            assertEq(a.attackerSurvivors[i], b.attackerSurvivors[i], "attacker survivors");
            assertEq(a.garrisonSurvivors[i], b.garrisonSurvivors[i], "garrison survivors");
        }
        assertEq(a.destructionBps, b.destructionBps, "destruction");
        assertEq(a.townHallDestroyed, b.townHallDestroyed, "town hall");
        assertEq(a.stars, b.stars, "stars");
    }

    function test_GoldenVectorsMatch() public view {
        BattleMath.Input[5] memory cases = [
            _input([uint32(20), 0, 0, 0], [uint32(0), 0, 0, 0], [uint8(1), 1, 1, 0, 1, 0, 0, 0], 1),
            _input([uint32(20), 0, 0, 0], [uint32(20), 0, 0, 0], [uint8(1), 1, 1, 0, 1, 1, 0, 0], 42),
            _input([uint32(10), 10, 5, 2], [uint32(6), 4, 2, 0], [uint8(3), 2, 2, 1, 2, 2, 2, 3], 123456789),
            _input([uint32(5), 0, 0, 0], [uint32(40), 30, 20, 8], [uint8(10), 10, 10, 10, 10, 10, 10, 10], 7),
            _input([uint32(0), 0, 0, 4], [uint32(0), 0, 0, 0], [uint8(2), 1, 1, 1, 1, 1, 0, 3], 99)
        ];
        for (uint256 i; i < cases.length; ++i) {
            _assertSame(_yul(cases[i]), BattleMath.simulate(cases[i]));
        }
        // Spot-check one known answer directly.
        BattleMath.Result memory r = _yul(cases[2]);
        assertEq(r.destructionBps, 7715);
        assertEq(r.stars, 2);
    }

    function testFuzz_YulMatchesSolidity(
        uint32[4] memory a,
        uint32[4] memory g,
        uint8[8] memory l,
        uint32[4] memory atk,
        uint32[4] memory hp,
        uint16 tower,
        uint256 seed
    ) public view {
        for (uint256 i; i < 4; ++i) {
            a[i] = uint32(bound(a[i], 0, 2000));
            g[i] = uint32(bound(g[i], 0, 2000));
            atk[i] = uint32(bound(atk[i], 0, 500));
            hp[i] = uint32(bound(hp[i], 0, 1000));
        }
        for (uint256 b; b < 8; ++b) {
            l[b] = uint8(bound(l[b], 0, 20));
        }
        BattleMath.Input memory inp = _input(a, g, l, seed);
        inp.unitAttack = atk;
        inp.unitHp = hp;
        inp.towerDamagePerLevel = tower;
        _assertSame(_yul(inp), BattleMath.simulate(inp));
    }

    function test_RejectsShortCalldata() public view {
        (bool ok,) = yul.staticcall(hex"1234");
        assertFalse(ok);
    }

    function test_GasComparison() public {
        BattleMath.Input memory inp =
            _input([uint32(30), 20, 10, 4], [uint32(20), 15, 8, 2], [uint8(6), 5, 5, 4, 6, 6, 5, 6], 2024);
        uint256 g0 = gasleft();
        BattleMath.simulate(inp);
        uint256 solidityGas = g0 - gasleft();
        g0 = gasleft();
        _yul(inp);
        uint256 yulGas = g0 - gasleft();
        console.log("BattleMath gas  Solidity:", solidityGas, " Yul (incl. call):", yulGas);
        assertLt(yulGas, solidityGas, "Yul should be cheaper");
    }
}
