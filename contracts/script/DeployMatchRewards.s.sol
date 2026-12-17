// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Script.sol";
import {ColonyNFT} from "../src/ColonyNFT.sol";
import {ResourceLedger} from "../src/ResourceLedger.sol";
import {IGems} from "../src/interfaces/IEconomy.sol";
import {Deploy} from "./Deploy.s.sol";

/// @notice Adds MatchRewards to an existing deployment: reads the addresses from
///         web/src/config/deployments/<chainId>.json and adds "MatchRewards" to it. Run by the admin key:
///   forge script script/DeployMatchRewards.s.sol:DeployMatchRewards --rpc-url <rpc> --broadcast --private-key <admin key>
contract DeployMatchRewards is Deploy {
    function run() external override returns (Deployment memory d) {
        string memory file = string.concat("../web/src/config/deployments/", vm.toString(block.chainid), ".json");
        string memory json = vm.readFile(file);
        d.colonies = ColonyNFT(vm.parseJsonAddress(json, ".ColonyNFT"));
        d.ledger = ResourceLedger(vm.parseJsonAddress(json, ".ResourceLedger"));
        d.gems = IGems(vm.parseJsonAddress(json, ".Gems"));
        vm.startBroadcast();
        d.matchRewards = deployMatchRewards(msg.sender, d.colonies, d.ledger, d.gems);
        vm.stopBroadcast();
        console.log("MatchRewards", address(d.matchRewards));
        vm.writeJson(vm.toString(address(d.matchRewards)), file, ".MatchRewards");
    }
}
