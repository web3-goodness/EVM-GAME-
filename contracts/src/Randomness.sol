// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice A game contract that asks for randomness and receives it in `fulfillSeed`.
interface IRandomnessConsumer {
    function fulfillSeed(uint256 requestId, uint256 seed) external;
}

/// @notice Swappable randomness source. Providers may answer in the same transaction (InstantRandomness)
///         or later (Chainlink VRF): the consumer must handle both.
interface IRandomness {
    function requestSeed(uint256 requestId) external;
}

/// @title InstantRandomness
/// @notice DEVELOPMENT / TESTNET ONLY. Answers in the same transaction from block data.
/// @dev Not safe with real value: (1) on L2s the sequencer can influence prevrandao, and (2) because the result
///      is known inside the same transaction, a contract wallet can revert battles it does not like.
///      Replace with a VRF provider (async callback) before mainnet.
contract InstantRandomness is IRandomness {
    uint256 private _nonce;

    function requestSeed(uint256 requestId) external {
        uint256 seed = uint256(keccak256(abi.encode(block.prevrandao, block.timestamp, msg.sender, requestId, ++_nonce)));
        IRandomnessConsumer(msg.sender).fulfillSeed(requestId, seed);
    }
}
