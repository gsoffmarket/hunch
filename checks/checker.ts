// checker.ts independently re-checks one settled Hunch round from Sepolia.
// It trusts neither the website nor the contract's stored scores:
//   1. it rebuilds the round from events (target handle, sealed guesses,
//      the ordered reveal list, the settlement);
//   2. it asks Zama's relayer for the public decryption of that list itself;
//   3. it recomputes every score with its own copy of the rule and compares.
// It needs no funds: public decryption uses a throwaway, never-funded key.
// Usage: node checker.ts <roomId> <round>
import { ZamaSDK } from '@zama-fhe/sdk';
import { sepolia as sepoliaFhe } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { createPublicClient, createWalletClient, getAddress, http, parseAbi, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const HUNCH = getAddress('0xF42cb62318e9901fa0D262d90a17Da296037c30B');
const DEPLOY_BLOCK = 12339038n;
const RPC = process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';
const UNSEALED = 255;
const NO_SEAT = 255;

// The checker declares the few events and views it reads, rather than
// importing the project's ABI, so a change there cannot silently change it.
const abi = parseAbi([
  'event RoundStarted(uint256 indexed roomId, uint8 indexed round, uint8 psychicSeat, uint8 cardA, uint8 cardB, bytes32 targetHandle, bytes32[] ghostHandles)',
  'event GuessSealed(uint256 indexed roomId, uint8 indexed round, uint8 indexed seat, uint8 stage, bytes32 handle)',
  'event RevealRequested(uint256 indexed roomId, uint8 indexed round, bytes32[] handles)',
  'event RoundSettled(uint256 indexed roomId, uint8 indexed round, uint8 target, uint8 psychicPoints)',
  'function roundResult(uint256 roomId, uint8 round) view returns ((uint8 psychicSeat, uint8 card, uint8 target, uint8 psychicPoints, string clue, uint8[] firstGuesses, uint8[] finalGuesses, uint8[] points, uint8[] ghostGuesses, uint8[] ghostPoints))',
]);

/** score is the published rule: within 2 notches 4 points, within 5 3, within 8 2, else 0. */
function score(guess: number, target: number) {
  const distance = Math.abs(guess - target);
  return distance <= 2 ? 4 : distance <= 5 ? 3 : distance <= 8 ? 2 : 0;
}

const [roomArg, roundArg] = process.argv.slice(2);
if (!/^\d+$/.test(roomArg ?? '') || !/^[1-5]$/.test(roundArg ?? '')) {
  console.error('usage: node checker.ts <roomId> <round 1-5>');
  process.exit(2);
}
const roomId = BigInt(roomArg);
const round = Number(roundArg);

const transport = http(RPC, { timeout: 30_000, retryCount: 3 });
const publicClient = createPublicClient({ chain: sepolia, transport });
const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => checks.push({ name, ok, detail });

const filter = { address: HUNCH, abi, fromBlock: DEPLOY_BLOCK, args: { roomId, round } } as const;
const [started] = await publicClient.getContractEvents({ ...filter, eventName: 'RoundStarted' });
const sealed = await publicClient.getContractEvents({ ...filter, eventName: 'GuessSealed' });
const [reveal] = await publicClient.getContractEvents({ ...filter, eventName: 'RevealRequested' });
const [settled] = await publicClient.getContractEvents({ ...filter, eventName: 'RoundSettled' });
if (!started || !reveal || !settled) {
  console.error(`room ${roomId} round ${round} is not settled on Sepolia yet`);
  process.exit(1);
}

// 1. The reveal list must be exactly: target, each seat's seals in seat order, ghosts.
const sealsBySeat = new Map<number, Hex[]>();
for (const log of sealed.sort((a, b) => a.args.seat! - b.args.seat! || a.args.stage! - b.args.stage!)) {
  sealsBySeat.set(log.args.seat!, [...(sealsBySeat.get(log.args.seat!) ?? []), log.args.handle!]);
}
const expected = [started.args.targetHandle!, ...[...sealsBySeat.values()].flat(), ...started.args.ghostHandles!];
const handles = reveal.args.handles!;
check('reveal list is target, seals in seat order, then ghosts', JSON.stringify(expected) === JSON.stringify(handles), `${handles.length} handles`);

// 2. Decrypt the same list through the relayer, independently of whoever settled.
const throwaway = privateKeyToAccount(generatePrivateKey());
const sdk = new ZamaSDK(
  createConfig({
    chains: [sepoliaFhe],
    publicClient,
    walletClient: createWalletClient({ chain: sepolia, transport, account: throwaway }),
    relayers: { [sepoliaFhe.id]: node() },
  }),
);
const decrypted = await sdk.decryption.decryptPublicValues([...handles]);
const clear = new Map(handles.map((handle) => [handle, Number(decrypted.clearValues[handle])]));

// 3. Recompute and compare with what the contract stored.
const stored = await publicClient.readContract({ address: HUNCH, abi, functionName: 'roundResult', args: [roomId, round] });
const target = clear.get(started.args.targetHandle!)!;
check('target matches the relayer', stored.target === target && settled.args.target === target, `target ${target}`);

const guesserPoints: number[] = [];
stored.finalGuesses.forEach((storedFinal, seat) => {
  if (seat === stored.psychicSeat) return;
  const seals = sealsBySeat.get(seat) ?? [];
  const first = seals[0] ? clear.get(seals[0])! : UNSEALED;
  const final = seals[1] ? clear.get(seals[1])! : first;
  const points = final === UNSEALED ? 0 : score(final, target);
  guesserPoints.push(points);
  check(
    `seat ${seat + 1}: guesses and points`,
    stored.firstGuesses[seat] === first && storedFinal === final && stored.points[seat] === points,
    `first ${first}, final ${final}, points ${points}`,
  );
});
started.args.ghostHandles!.forEach((handle, ghost) => {
  const guess = clear.get(handle)!;
  check(`ghost ${ghost + 1}: guess and points`, stored.ghostGuesses[ghost] === guess && stored.ghostPoints[ghost] === score(guess, target), `guess ${guess}`);
});
if (stored.psychicSeat !== NO_SEAT) {
  const sum = guesserPoints.reduce((a, b) => a + b, 0);
  const psychic = Math.floor((sum * 2 + guesserPoints.length) / (guesserPoints.length * 2));
  check('Psychic scores the guessers’ average, rounded half up', stored.psychicPoints === psychic, `${psychic}`);
}

console.log(`Hunch ${HUNCH} · room ${roomId} · round ${round}`);
console.log(`target drawn   ${started.transactionHash}`);
console.log(`seals opened   ${reveal.transactionHash}`);
console.log(`proof checked  ${settled.transactionHash}`);
for (const { name, ok, detail } of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
process.exit(checks.every((entry) => entry.ok) ? 0 : 1);
