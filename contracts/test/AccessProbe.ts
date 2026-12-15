import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { encodeAbiParameters } from 'viem';

void describe('AccessProbe', async function () {
  const { fhevm, viem } = await network.create();
  const [alice, bob] = await viem.getWalletClients();

  async function drawnProbe() {
    const probe = await viem.deployContract('AccessProbe');
    await probe.write.draw({ account: alice.account });
    const handle = await probe.read.handleOf([alice.account.address]);
    return { probe, handle };
  }

  void it('lets the drawer decrypt a value below the bound', async function () {
    const { probe, handle } = await drawnProbe();
    const clear = await fhevm.helpers.decryptUint8({
      euint8: handle,
      contractAddress: probe.address,
      userAddress: alice.account.address,
    });
    assert.ok(clear >= 0 && clear < 64, `decryptUint8 = ${clear}, want 0..63`);
  });

  void it('denies a second wallet', async function () {
    const { probe, handle } = await drawnProbe();
    await assert.rejects(
      fhevm.helpers.decryptUint8({
        euint8: handle,
        contractAddress: probe.address,
        userAddress: bob.account.address,
      }),
    );
  });

  void it('settles a public decryption with a valid proof exactly once', async function () {
    const { probe, handle } = await drawnProbe();
    await probe.write.open({ account: alice.account });
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({
      euint8: handle,
    });

    await probe.write.settle([
      alice.account.address,
      checkSignaturesArgs.abiEncodedCleartexts,
      checkSignaturesArgs.decryptionProof,
    ]);
    assert.equal(await probe.read.revealed([alice.account.address]), clearValue);

    await assert.rejects(
      probe.write.settle([
        alice.account.address,
        checkSignaturesArgs.abiEncodedCleartexts,
        checkSignaturesArgs.decryptionProof,
      ]),
      /AlreadySettled/,
    );
  });

  void it('rejects a forged cleartext', async function () {
    const { probe, handle } = await drawnProbe();
    await probe.write.open({ account: alice.account });
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({
      euint8: handle,
    });
    const forged = encodeAbiParameters([{ type: 'uint8' }], [(clearValue + 1) % 64]);

    await assert.rejects(
      probe.write.settle([alice.account.address, forged, checkSignaturesArgs.decryptionProof]),
      /KMSInvalidSigner/,
    );
  });
});
