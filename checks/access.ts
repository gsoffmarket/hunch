// access.ts runs the pre-build access checks against the deployed AccessProbe
// on Sepolia and prints a JSON transcript with measured latencies:
//   1. draw a bounded random value and user-decrypt it as the drawer
//   2. a second wallet tries to decrypt the same value and must be refused
//   3. make it publicly decryptable, fetch cleartext and proof, settle onchain
// Usage: node --env-file=../.env access.ts <probeAddress>
import { readFileSync } from 'node:fs';

import { ZamaSDK } from '@zama-fhe/sdk';
import { sepolia as sepoliaFhe } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { createPublicClient, createWalletClient, getAddress, http, parseEventLogs, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const probeAddress = getAddress(process.argv[2] ?? '');
const { abi } = JSON.parse(
  readFileSync(new URL('../contracts/artifacts/contracts/AccessProbe.sol/AccessProbe.json', import.meta.url), 'utf8'),
);
const transport = http(process.env.SEPOLIA_RPC_URL, { timeout: 60_000 });
const publicClient = createPublicClient({ chain: sepolia, transport });

function sdkFor(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({ chain: sepolia, transport, account });
  const config = createConfig({
    chains: [sepoliaFhe],
    publicClient,
    walletClient,
    relayers: { [sepoliaFhe.id]: node() },
  });
  return { account, walletClient, sdk: new ZamaSDK(config) };
}

async function timed<T>(label: string, run: () => Promise<T>) {
  const start = performance.now();
  const value = await run();
  const ms = Math.round(performance.now() - start);
  console.error(`${label}: ${ms} ms`);
  return { value, ms };
}

const drawer = sdkFor(process.env.SEPOLIA_PRIVATE_KEY as Hex);
const stranger = sdkFor(process.env.DRIP_PRIVATE_KEY as Hex);
const transcript: Record<string, unknown> = { chainId: sepolia.id, probe: probeAddress, drawer: drawer.account.address, stranger: stranger.account.address };

const draw = await timed('draw tx to inclusion', async () => {
  const hash = await drawer.walletClient.writeContract({ address: probeAddress, abi, functionName: 'draw' });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const [drawn] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Drawn' }) as unknown as [{ args: { handle: Hex } }];
  return { hash, handle: drawn.args.handle };
});
transcript.drawTx = draw.value.hash;
transcript.handle = draw.value.handle;
transcript.drawMs = draw.ms;

const userRead = await timed('user decrypt (permit + relayer)', () =>
  drawer.sdk.decryption.decryptValues([{ encryptedValue: draw.value.handle, contractAddress: probeAddress }]),
);
const privateValue = Number(Object.values(userRead.value)[0]);
transcript.userDecryptMs = userRead.ms;
transcript.userDecryptValue = privateValue;

const denied = await timed('stranger decrypt', async () => {
  try {
    await stranger.sdk.decryption.decryptValues([{ encryptedValue: draw.value.handle, contractAddress: probeAddress }]);
    return { refused: false, error: '' };
  } catch (error) {
    return { refused: true, error: `${(error as Error).name}: ${(error as Error).message}` };
  }
});
transcript.strangerRefused = denied.value.refused;
transcript.strangerError = denied.value.error;
if (!denied.value.refused) throw new Error('access check failed: a second wallet decrypted the drawer value');

const open = await timed('open tx to inclusion', async () => {
  const hash = await drawer.walletClient.writeContract({ address: probeAddress, abi, functionName: 'open' });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
});
transcript.openTx = open.value;

const publicRead = await timed('public decrypt (relayer + KMS proof)', () =>
  drawer.sdk.decryption.decryptPublicValues([draw.value.handle]),
);
const { abiEncodedClearValues, decryptionProof } = publicRead.value as unknown as {
  abiEncodedClearValues: Hex;
  decryptionProof: Hex;
};
transcript.publicDecryptMs = publicRead.ms;

const settle = await timed('settle tx (checkSignatures) to inclusion', async () => {
  const hash = await stranger.walletClient.writeContract({
    address: probeAddress,
    abi,
    functionName: 'settle',
    args: [drawer.account.address, abiEncodedClearValues, decryptionProof],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, status: receipt.status };
});
transcript.settleTx = settle.value.hash;
transcript.settleStatus = settle.value.status;
transcript.settleMs = settle.ms;

const onchain = Number(await publicClient.readContract({ address: probeAddress, abi, functionName: 'revealed', args: [drawer.account.address] }));
transcript.settledValue = onchain;
transcript.privateMatchesPublic = onchain === privateValue;
console.log(JSON.stringify(transcript, null, 2));
