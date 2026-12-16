// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Vm.sol";

/// @notice Deploys contracts that have no ABI artifact: Yul objects (Foundry stores `"abi": null`) and
///         Huff contracts (compiled by `script/build-huff.sh` into huff-out/).
library RawDeploy {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function yul(string memory name) internal returns (address) {
        string memory json = vm.readFile(string.concat("out/", name, ".yul/", name, ".json"));
        return create(vm.parseJsonBytes(json, ".bytecode.object"));
    }

    function huff(string memory name) internal returns (address) {
        return create(vm.parseBytes(vm.readFile(string.concat("huff-out/", name, ".bin"))));
    }

    function create(bytes memory code) internal returns (address deployed) {
        assembly {
            deployed := create(0, add(code, 0x20), mload(code))
        }
        require(deployed != address(0), "RawDeploy: create failed");
    }
}
