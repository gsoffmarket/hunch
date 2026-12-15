// friend.ts plays one remote seat in a Hunch room from the command line, as a
// friend on another device would: it joins the lobby, then seals a guess (and
// a second guess after reading its private nudge) whenever it is its turn.
// It exits after the given number of settled rounds.
// Usage: node --env-file=../.env friend.ts <roomId> [rounds=1]
import { readFileSync } from 'node:fs';

import { ZamaSDK } from '@zama-fhe/sdk';
import { sepolia as sepoliaFhe } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { createPublicClient, createWalletClient, getAddress, http, parseEther, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const HUNCH = getAddress('0xF42cb62318e9901fa0D262d90a17Da296037c30B');
const PHASE = { Lobby: 1, Clue: 2, Guessing: 3, Revealing: 4, Scored: 5, Finished: 6 } as const;
const POLL_MS = 4000;
const { abi } = JSON.parse(readFileSync(new URL('../contracts/artifacts/contracts/Hunch.sol/Hunch.json', import.meta.url), 'utf8'));
const roomId = BigInt(process.argv[2] ?? '0');
const roundsWanted = Number(process.argv[3] ?? '1');

const transport = http(process.env.SEPOLIA_RPC_URL, { timeout: 60_000, retryCount: 3 });
const publicClient = createPublicClient({ chain: sepolia, transport });
const funder = createWalletClient({ chain: sepolia, transport, account: privateKeyToAccount(process.env.SEPOLIA_PRIVATE_KEY as Hex) });
const account = privateKeyToAccount(generatePrivateKey());
const wallet = createWalletClient({ chain: sepolia, transport, account });
const sdk = new ZamaSDK(createConfig({ chains: [sepoliaFhe], publicClient, walletClient: wallet, relayers: { [sepoliaFhe.id]: node() } }));
await publicClient.waitForTransactionReceipt({ hash: await funder.sendTransaction({ to: account.address, value: parseEther('0.001') }) });
console.error('friend', account.address);

async function write(functionName: string, args: unknown[]) {
  const hash = await wallet.writeContract({ address: HUNCH, abi, functionName, args });
  await publicClient.waitForTransactionReceipt({ hash });
  console.error(functionName, hash);
}
async function seal(functionName: string, guess: number) {
  const encrypted = await sdk.encrypt({ values: [{ type: 'euint8', value: BigInt(guess) }], contractAddress: HUNCH, userAddress: account.address });
  await write(functionName, [roomId, encrypted.encryptedValues[0], encrypted.inputProof]);
}

let settledRounds = 0;
let lastRound = 0;
while (settledRounds < roundsWanted) {
  const room = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'roomView', args: [roomId] })) as { phase: number; round: number; players: string[]; psychicSeat: number };
  const seat = room.players.findIndex((player) => getAddress(player) === account.address);
  if (room.phase === PHASE.Lobby && seat < 0) await write('joinRoom', [roomId]);
  if (room.phase === PHASE.Guessing && seat >= 0 && seat !== room.psychicSeat) {
    const [stage, , , nudge] = (await publicClient.readContract({ address: HUNCH, abi, functionName: 'sealOf', args: [roomId, room.round, seat] })) as [number, Hex, Hex, Hex];
    const first = 20 + Math.floor(Math.random() * 24);
    if (stage === 0) await seal('lockGuess', first);
    if (stage === 1) {
      const direction = Number(Object.values(await sdk.decryption.decryptValues([{ encryptedValue: nudge, contractAddress: HUNCH }]))[0]);
      console.error('private nudge', direction === 1 ? 'left' : direction === 2 ? 'right' : 'exact');
      await seal('lockSecondGuess', direction === 1 ? 14 : direction === 2 ? 48 : first);
    }
  }
  if ((room.phase === PHASE.Scored || room.phase === PHASE.Finished) && room.round !== lastRound) {
    lastRound = room.round;
    settledRounds++;
  }
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}
