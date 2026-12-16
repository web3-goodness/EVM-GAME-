/// @title BattleMathYul
/// @notice Gas-optimised raid simulation written in pure Yul. Bit-for-bit equivalent to BattleMath.sol;
///         differential fuzz tests (test/BattleMathYul.t.sol) check every result against the Solidity version.
/// @dev Calling convention (no selector): calldata = abi.encode(BattleMath.Input), 26 static words:
///        [0..3] attackers  [4..7] garrison  [8..15] levels  [16..19] unitAttack  [20..23] unitHp
///        [24] towerDamagePerLevel  [25] seed
///      Returns abi.encode(BattleMath.Result), 11 static words:
///        [0..3] attackerSurvivors  [4..7] garrisonSurvivors  [8] destructionBps  [9] townHallDestroyed  [10] stars
///      Memory map (fixed, no allocator):
///        0x00 keccak scratch | 0x80 ATT | 0x100 DEF | 0x180 HP | 0x280 ORDER | 0x380 AALIVE | 0x400 DALIVE
///        0x500 IN (calldata copy) | 0x900 OUT
object "BattleMathYul" {
    code {
        datacopy(0, dataoffset("runtime"), datasize("runtime"))
        return(0, datasize("runtime"))
    }
    object "runtime" {
        code {
            if callvalue() { revert(0, 0) }
            if lt(calldatasize(), 832) { revert(0, 0) }
            calldatacopy(0x500, 0, 832)

            // ------------------------------------------------ setup
            for { let i := 0 } lt(i, 4) { i := add(i, 1) } {
                put(0x80, i, mul(inp(i), uhp(i)))
                put(0x100, i, mul(inp(add(4, i)), uhp(i)))
            }
            let totalHp := 0
            for { let b := 0 } lt(b, 8) { b := add(b, 1) } {
                let h := mul(lvl(b), hpPerLevel(b))
                put(0x180, b, h)
                totalHp := add(totalHp, h)
            }
            let nTargets := targetOrder()
            let towerDmg := mul(lvl(6), inp(24))

            // ------------------------------------------------ rounds
            for { let round := 0 } lt(round, 5) { round := add(round, 1) } {
                alive(0x80, 0x380)
                if or(iszero(sum4(0x380)), iszero(sum8(0x180))) { break }
                alive(0x100, 0x400)

                let r := rnd(round)
                let varA := add(90, mod(r, 21))
                let varD := add(90, mod(shr(128, r), 21))

                // Defender damage from the start-of-round state.
                let dDmg := 0
                if get(0x180, 6) { dDmg := towerDmg }
                dDmg := add(dDmg, div(mul(unitDamage(0x400, 0x80), 50), 100))
                dDmg := div(mul(dDmg, varD), 100)

                let frac := strikeGarrison(varA)
                if frac { strikeBuildings(varA, frac, nTargets) }

                applyDamage(0x80, dDmg)
            }

            // ------------------------------------------------ result
            alive(0x80, 0x380)
            alive(0x100, 0x400)
            for { let i := 0 } lt(i, 4) { i := add(i, 1) } {
                put(0x900, i, get(0x380, i))
                put(0x900, add(4, i), get(0x400, i))
            }
            let remaining := sum8(0x180)
            let bps := 10000
            if totalHp { bps := div(mul(sub(totalHp, remaining), 10000), totalHp) }
            let th := and(gt(lvl(0), 0), iszero(get(0x180, 0)))
            put(0x900, 8, bps)
            put(0x900, 9, th)
            put(0x900, 10, add(add(iszero(lt(bps, 5000)), th), eq(bps, 10000)))
            return(0x900, 352)

            // ------------------------------------------------ helpers
            function inp(i) -> v { v := mload(add(0x500, shl(5, i))) }
            function lvl(b) -> v { v := inp(add(8, b)) }
            function atk(i) -> v { v := inp(add(16, i)) }
            function uhp(i) -> v { v := inp(add(20, i)) }
            function get(base, i) -> v { v := mload(add(base, shl(5, i))) }
            function put(base, i, v) { mstore(add(base, shl(5, i)), v) }

            function rnd(k) -> r {
                mstore(0x00, inp(25))
                mstore(0x20, k)
                r := keccak256(0x00, 0x40)
            }

            function hpPerLevel(b) -> h {
                switch b
                case 0 { h := 250 }
                case 1 { h := 80 }
                case 2 { h := 80 }
                case 3 { h := 80 }
                case 4 { h := 120 }
                case 5 { h := 120 }
                case 6 { h := 150 }
                default { h := 200 }
            }

            function counterPct(i, j) -> p {
                if eq(i, 3) {
                    p := 50
                    leave
                }
                p := 100
                if or(or(and(eq(i, 0), eq(j, 2)), and(eq(i, 2), eq(j, 1))), and(eq(i, 1), eq(j, 0))) { p := 150 }
            }

            function sum4(base) -> s {
                s := add(add(get(base, 0), get(base, 1)), add(get(base, 2), get(base, 3)))
            }

            function sum8(base) -> s {
                for { let i := 0 } lt(i, 8) { i := add(i, 1) } { s := add(s, get(base, i)) }
            }

            /// alive = ceil(pool / unitHp)
            function alive(pools, out) {
                for { let i := 0 } lt(i, 4) { i := add(i, 1) } {
                    let h := uhp(i)
                    let v := 0
                    if h { v := div(add(get(pools, i), sub(h, 1)), h) }
                    put(out, i, v)
                }
            }

            function unitDamage(aliveBase, targets) -> dmg {
                let total := sum4(targets)
                if iszero(total) { leave }
                for { let i := 0 } lt(i, 4) { i := add(i, 1) } {
                    let a := get(aliveBase, i)
                    if a {
                        let m := 0
                        for { let j := 0 } lt(j, 4) { j := add(j, 1) } {
                            m := add(m, mul(get(targets, j), counterPct(i, j)))
                        }
                        dmg := add(dmg, div(mul(mul(a, atk(i)), m), mul(total, 100)))
                    }
                }
            }

            function applyDamage(pools, dmg) {
                let total := sum4(pools)
                if or(iszero(total), iszero(dmg)) { leave }
                if iszero(lt(dmg, total)) {
                    for { let j := 0 } lt(j, 4) { j := add(j, 1) } { put(pools, j, 0) }
                    leave
                }
                for { let j := 0 } lt(j, 4) { j := add(j, 1) } {
                    let p := get(pools, j)
                    put(pools, j, sub(p, div(mul(dmg, p), total)))
                }
            }

            /// Wall first, then the other built buildings in a seed-shuffled (Fisher-Yates) order.
            function targetOrder() -> n {
                if lvl(7) {
                    put(0x280, 0, 7)
                    n := 1
                }
                let start := n
                for { let b := 0 } lt(b, 7) { b := add(b, 1) } {
                    if lvl(b) {
                        put(0x280, n, b)
                        n := add(n, 1)
                    }
                }
                for { let i := sub(n, start) } gt(i, 1) { i := sub(i, 1) } {
                    let j := mod(rnd(add(1000, i)), i)
                    let a := add(start, sub(i, 1))
                    let c := add(start, j)
                    let tmp := get(0x280, a)
                    put(0x280, a, get(0x280, c))
                    put(0x280, c, tmp)
                }
            }

            /// Attackers hit the garrison; returns the share (bps) of their damage left for buildings.
            function strikeGarrison(varA) -> frac {
                let defTotal := sum4(0x100)
                if iszero(defTotal) {
                    frac := 10000
                    leave
                }
                let g := div(mul(unitDamage(0x380, 0x100), varA), 100)
                if and(iszero(lt(g, defTotal)), gt(g, 0)) {
                    for { let j := 0 } lt(j, 4) { j := add(j, 1) } { put(0x100, j, 0) }
                    frac := div(mul(sub(g, defTotal), 10000), g)
                    leave
                }
                applyDamage(0x100, g)
            }

            function strikeBuildings(varA, frac, n) {
                let normal := 0
                for { let i := 0 } lt(i, 3) { i := add(i, 1) } { normal := add(normal, mul(get(0x380, i), atk(i))) }
                let siege := div(mul(mul(get(0x380, 3), atk(3)), varA), 100)
                normal := div(mul(normal, varA), 100)
                for { let k := 0 } and(lt(k, n), gt(frac, 0)) { k := add(k, 1) } {
                    let b := get(0x280, k)
                    let h := get(0x180, b)
                    if iszero(h) { continue }
                    let power := add(normal, siege)
                    if or(eq(b, 6), eq(b, 7)) { power := add(normal, mul(2, siege)) }
                    power := div(mul(power, frac), 10000)
                    if iszero(power) { break }
                    switch lt(power, h)
                    case 0 {
                        frac := div(mul(frac, sub(power, h)), power)
                        put(0x180, b, 0)
                    }
                    default {
                        put(0x180, b, sub(h, power))
                        frac := 0
                    }
                }
            }
        }
    }
}
