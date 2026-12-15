// paths.ts runs the slow live paths on Sepolia that a browser session cannot
// easily reach, and prints a JSON transcript:
//   - a guesser is refused the target, and a second guesser is refused another's nudge
//   - a guesser who never seals: anyone opens the reveal after the deadline, it settles, they score 0
//   - a stalled room expires after the deadline and its target is never made public
// Players are the deployer, the drip wallet and a fresh key funded by the deployer.
// Usage: node --env-file=../.env paths.ts
import { readFileSync } from 'node:fs';

import { ZamaSDK } from '@zama-fhe/sdk';
import { sepolia as sepoliaFhe } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { createPublicClient, createWalletClient, getAddress, http, parseEther, parseEventLogs, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const HUNCH = getAddress('0xF42cb62318e9901fa0D262d90a17Da296037c30B');
const PHASE_WINDOW_MS = 600_000;
const { abi } = JSON.parse(readFileSync(new URL('../contracts/artifacts/contracts/Hunch.sol/Hunch.json', import.meta.url), 'utf8'));
const transport = http(process.env.SEPOLIA_RPC_URL, { timeout: 60_000, retryCount: 3 });
const publicClient = createPublicClient({ chain: sepolia, transport });

function playerFor(key: Hex) {
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ chain: sepolia, transport, account });
  const sdk = new ZamaSDK(createConfig({ chains: [sepoliaFhe], publicClient, walletClient: wallet, relayers: { [sepoliaFhe.id]: node() } }));
  return { address: account.address, wallet, sdk };
}
type Player = ReturnType<typeof playerFor>;

const transcript: Record<string, unknown> = {};
const log = (key: string, value: unknown) => {
  transcript[key] = value;
  console.error(key, typeof value === 'bigint' ? String(value) : value);
};

async function write(player: Player, functionName: string, args: unknown[]) {
  const hash = await player.wallet.writeContract({ address: HUNCH, abi, functionName, args, chain: sepolia, account: player.wallet.account! });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`${functionName} reverted: ${hash}`);
  return receipt;
}

async function refused(run: () => Promise<unknown>) {
  try {
    await run();
    return 'NOT REFUSED';
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message.split('\n')[0].slice(0, 160)}`;
  }
}

async function seal(player: Player, roomId: bigint, guess: number, functionName: 'lockGuess' | 'lockSecondGuess') {
  const encrypted = await player.sdk.encrypt({ values: [{ type: 'euint8', value: BigInt(guess) }], contractAddress: HUNCH, userAddress: player.address });
  return write(player, functionName, [roomId, encrypted.encryptedValues[0], encrypted.inputProof]);
}

async function newRoom(host: Player, seats: number, secondLook: boolean) {
  const receipt = await write(host, 'createRoom', [seats, 0, secondLook]);
  const [created] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'RoomCreated' }) as unknown as [{ args: { roomId: bigint } }];
  return created.args.roomId;
}

const psychic = playerFor(process.env.SEPOLIA_PRIVATE_KEY as Hex);
const guesserA = playerFor(process.env.DRIP_PRIVATE_KEY as Hex);
const guesserB = playerFor(generatePrivateKey());
await publicClient.waitForTransactionReceipt({
  hash: await psychic.wallet.sendTransaction({ to: guesserB.address, value: parseEther('0.001'), chain: sepolia, account: psychic.wallet.account! }),
});

// Room T: deadline reveal with a silent guesser, plus the denied reads.
const roomT = await newRoom(psychic, 3, true);
await write(guesserA, 'joinRoom', [roomT]);
await write(guesserB, 'joinRoom', [roomT]);
await write(psychic, 'startRound', [roomT]);
const view = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'roomView', args: [roomT] })) as { cardA: number };
await write(psychic, 'setClue', [roomT, view.cardA, 'deadline test']);
await seal(guesserA, roomT, 20, 'lockGuess');
log('timeoutRoom', String(roomT));

const targetHandle = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'targetHandle', args: [roomT] })) as Hex;
const [, , , nudgeA] = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'sealOf', args: [roomT, 1, 1] })) as Hex[];
log('guesserReadsTarget', await refused(() => guesserA.sdk.decryption.decryptValues([{ encryptedValue: targetHandle, contractAddress: HUNCH }])));
log('otherGuesserReadsNudge', await refused(() => guesserB.sdk.decryption.decryptValues([{ encryptedValue: nudgeA, contractAddress: HUNCH }])));
log('ownerReadsNudge', Number(Object.values(await guesserA.sdk.decryption.decryptValues([{ encryptedValue: nudgeA, contractAddress: HUNCH }]))[0]));
log('openRevealEarly', await refused(() => write(guesserB, 'openReveal', [roomT])));

// Room E: a stalled Clue phase that will be expired.
const roomE = await newRoom(psychic, 2, true);
await write(guesserA, 'joinRoom', [roomE]);
await write(psychic, 'startRound', [roomE]);
const expiredTarget = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'targetHandle', args: [roomE] })) as Hex;
log('expireRoom', String(roomE));

console.error('waiting out the ten-minute phase window');
await new Promise((resolve) => setTimeout(resolve, PHASE_WINDOW_MS + 30_000));

log('lateSeal', await refused(() => seal(guesserB, roomT, 40, 'lockGuess')));
log('openRevealTx', (await write(guesserB, 'openReveal', [roomT])).transactionHash);
const handles = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'revealHandles', args: [roomT] })) as Hex[];
const decrypted = await guesserB.sdk.decryption.decryptPublicValues([...handles]);
log('settleTx', (await write(guesserB, 'settle', [roomT, decrypted.abiEncodedClearValues, decrypted.decryptionProof])).transactionHash);
const result = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'roundResult', args: [roomT, 1] })) as { finalGuesses: number[]; points: number[] };
log('timeoutFinalGuesses', result.finalGuesses);
log('timeoutPoints', result.points);
log('doubleSettle', await refused(() => write(guesserB, 'settle', [roomT, decrypted.abiEncodedClearValues, decrypted.decryptionProof])));

log('expireTx', (await write(guesserB, 'expire', [roomE])).transactionHash);
log('expiredTargetPublicRead', await refused(() => guesserB.sdk.decryption.decryptPublicValues([expiredTarget])));
console.log(JSON.stringify(transcript, null, 2));
