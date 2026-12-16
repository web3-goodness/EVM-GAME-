// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {InstantRandomness, IRandomness, IRandomnessConsumer} from "../src/Randomness.sol";
import {RawDeploy} from "../script/RawDeploy.sol";

contract SeedRecorder is IRandomnessConsumer {
    uint256 public lastId;
    uint256 public lastSeed;
    bool public shouldRevert;

    function setRevert(bool r) external {
        shouldRevert = r;
    }

    function ask(IRandomness r, uint256 id) external {
        r.requestSeed(id);
    }

    function fulfillSeed(uint256 requestId, uint256 seed) external {
        require(!shouldRevert, "consumer says no");
        lastId = requestId;
        lastSeed = seed;
    }
}

/// The Huff build must behave exactly like the Solidity InstantRandomness.
contract HuffRandomnessTest is Test {
    IRandomness huff;
    InstantRandomness sol;
    SeedRecorder rec;

    function setUp() public {
        huff = IRandomness(RawDeploy.huff("InstantRandomness"));
        sol = new InstantRandomness();
        rec = new SeedRecorder();
        vm.prevrandao(bytes32(uint256(0xabc)));
        vm.warp(1_700_000_000);
    }

    function test_SeedFormulaMatchesSpec() public {
        rec.ask(huff, 7);
        uint256 expected = uint256(keccak256(abi.encode(uint256(0xabc), block.timestamp, address(rec), uint256(7), uint256(1))));
        assertEq(rec.lastId(), 7);
        assertEq(rec.lastSeed(), expected);
    }

    function test_SameSeedsAsSolidityVersion() public {
        for (uint256 id = 1; id <= 3; ++id) {
            rec.ask(huff, id);
            uint256 h = rec.lastSeed();
            rec.ask(sol, id);
            assertEq(rec.lastSeed(), h, "seed mismatch");
        }
    }

    function test_NonceIncrements() public {
        rec.ask(huff, 1);
        uint256 a = rec.lastSeed();
        rec.ask(huff, 1);
        assertTrue(rec.lastSeed() != a);
    }

    function test_BubblesConsumerRevert() public {
        rec.setRevert(true);
        vm.expectRevert(bytes("consumer says no"));
        rec.ask(huff, 1);
    }

    function test_RejectsUnknownSelectorAndValue() public {
        (bool ok,) = address(huff).call(abi.encodeWithSignature("nope()"));
        assertFalse(ok);
        vm.deal(address(this), 1 ether);
        (ok,) = address(huff).call{value: 1}(abi.encodeWithSignature("requestSeed(uint256)", 1));
        assertFalse(ok);
    }
}
