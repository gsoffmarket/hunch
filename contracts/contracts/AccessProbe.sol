// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// AccessProbe is the throwaway contract for the pre-build access checks: it
/// draws one bounded random value per caller, lets only that caller decrypt it,
/// and then walks the same value through public decryption and proof checking.
/// It is deployed once on Sepolia to measure latencies; the game never calls it.
contract AccessProbe is ZamaEthereumConfig {
    mapping(address player => euint8) private _drawn;
    mapping(address player => uint8) public revealed;
    mapping(address player => bool) public isRevealed;

    event Drawn(address indexed player, bytes32 handle);
    event Opened(address indexed player, bytes32 handle);
    event Settled(address indexed player, uint8 value);

    error NothingDrawn();
    error AlreadySettled();

    function draw() external {
        euint8 value = FHE.randEuint8(64);
        FHE.allowThis(value);
        FHE.allow(value, msg.sender);
        _drawn[msg.sender] = value;
        isRevealed[msg.sender] = false;
        emit Drawn(msg.sender, FHE.toBytes32(value));
    }

    function handleOf(address player) external view returns (bytes32) {
        return FHE.toBytes32(_drawn[player]);
    }

    function open() external {
        euint8 value = _drawn[msg.sender];
        if (!FHE.isInitialized(value)) revert NothingDrawn();
        FHE.makePubliclyDecryptable(value);
        emit Opened(msg.sender, FHE.toBytes32(value));
    }

    /// settle takes the relayer's cleartexts and proof for `player`'s value.
    /// The handle is loaded from storage, never from the caller.
    function settle(address player, bytes calldata cleartexts, bytes calldata proof) external {
        if (isRevealed[player]) revert AlreadySettled();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_drawn[player]);
        FHE.checkSignatures(handles, cleartexts, proof);
        uint8 value = abi.decode(cleartexts, (uint8));
        revealed[player] = value;
        isRevealed[player] = true;
        emit Settled(player, value);
    }
}
