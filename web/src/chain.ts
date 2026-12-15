// chain.ts is the only module that talks to Sepolia, the Zama relayer and the
// drip function. Screens call these functions and render the status steps
// they report; nothing here touches React.
//
// Wallets: a player is either a demo wallet (a key generated in this browser
// and funded with test ETH by the drip function) or their own injected wallet.
// Demo keys live in localStorage so a refresh keeps the seat; they hold only
// Sepolia dust and are never game secrets. Decrypted values are never stored.
import { ZamaSDK } from '@zama-fhe/sdk';
import { sepolia as sepoliaFhe } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  custom,
  getAddress,
  http,
  parseEventLogs,
  UserRejectedRequestError,
  type Address,
  type Hash,
  type Hex,
  type WalletClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

import { HUNCH_ADDRESS, HUNCH_DEPLOY_BLOCK, SEPOLIA_RPC_URL } from './config';
import type { Phase, Room, RoundResult, Seal } from './game';
import { hunchAbi } from './hunchAbi';

export const publicClient = createPublicClient({
  chain: sepolia,
  transport: http(SEPOLIA_RPC_URL, { timeout: 30_000, retryCount: 3 }),
});

const contract = { address: HUNCH_ADDRESS, abi: hunchAbi } as const;

// Wallets

export type Player = { address: Address; kind: 'demo' | 'own'; wallet: WalletClient };

const DEMO_KEYS = 'hunch.demoKeys';

function demoKeys(): Hex[] {
  try {
    return JSON.parse(localStorage.getItem(DEMO_KEYS) ?? '[]') as Hex[];
  } catch {
    return [];
  }
}

/** Players are cached per key so screens that poll get the same object each time. */
const demoCache = new Map<Hex, Player>();

function demoPlayer(key: Hex): Player {
  const cached = demoCache.get(key);
  if (cached) return cached;
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ chain: sepolia, transport: http(SEPOLIA_RPC_URL, { timeout: 30_000 }), account });
  const player: Player = { address: account.address, kind: 'demo', wallet };
  demoCache.set(key, player);
  return player;
}

/** demoPlayers returns every demo wallet this browser holds. */
export function demoPlayers(): Player[] {
  return demoKeys().map(demoPlayer);
}

export function createDemoPlayer(): Player {
  const key = generatePrivateKey();
  localStorage.setItem(DEMO_KEYS, JSON.stringify([...demoKeys(), key]));
  return demoPlayer(key);
}

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
const injected = () => (globalThis as { ethereum?: Eip1193 }).ethereum;
export const hasOwnWallet = () => injected() !== undefined;

/** connectOwnWallet asks the browser wallet for an account on Sepolia. */
export async function connectOwnWallet(): Promise<Player> {
  const provider = injected();
  if (!provider) throw new PlayError('no-wallet');
  const wallet = createWalletClient({ chain: sepolia, transport: custom(provider) });
  try {
    const [address] = await wallet.requestAddresses();
    if ((await wallet.getChainId()) !== sepolia.id) await wallet.switchChain({ id: sepolia.id });
    ownPlayer = { address: getAddress(address), kind: 'own', wallet: createWalletClient({ chain: sepolia, transport: custom(provider), account: address }) };
    return ownPlayer;
  } catch (error) {
    throw toPlayError(error);
  }
}

/** DRIP_FLOOR_WEI is the balance below which a demo wallet asks the drip for test ETH. */
const DRIP_FLOOR_WEI = 100_000_000_000_000n;

/**
 * fund tops demo wallets up from the drip function in one request, so the
 * drip sends their transfers with consecutive nonces, then waits for them.
 */
export async function fund(players: readonly Player[]): Promise<void> {
  const balances = await Promise.all(players.map((player) => publicClient.getBalance({ address: player.address })));
  const addresses = players.filter((_, index) => balances[index] < DRIP_FLOOR_WEI).map((player) => player.address);
  if (addresses.length === 0) return;
  let response: Response;
  try {
    response = await fetch('/api/drip', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ addresses }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (error) {
    throw new PlayError('drip', String(error));
  }
  if (!response.ok) throw new PlayError('drip', await response.text());
  const { hashes } = (await response.json()) as { hashes: Hash[] };
  await Promise.all(hashes.map((hash) => publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 })));
}

/** ownPlayer is the browser wallet connected in this tab, if any. */
let ownPlayer: Player | null = null;
export const connectedOwnPlayer = () => ownPlayer;

// FHE

const sdks = new Map<Address, ZamaSDK>();

/**
 * RELAYER_ATTEMPTS bounds retries of relayer reads. Right after a reveal or a
 * seal is mined, the relayer can briefly answer "not ready" while the
 * coprocessor catches up (seen live on Sepolia). Reads are idempotent, so
 * they are retried with exponential backoff and jitter; writes never are.
 */
const RELAYER_ATTEMPTS = 5;
const RELAYER_BACKOFF_MS = 2500;

async function withRelayerRetry<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const isRefusal = (error as { name?: string }).name === 'NotEntitledError';
      if (isRefusal || attempt === RELAYER_ATTEMPTS) throw error;
      const delay = RELAYER_BACKOFF_MS * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function sdkFor(player: Player): ZamaSDK {
  const cached = sdks.get(player.address);
  if (cached) return cached;
  const config = createConfig({
    chains: [sepoliaFhe],
    publicClient,
    walletClient: player.wallet,
    relayers: { [sepoliaFhe.id]: web() },
  });
  const sdk = new ZamaSDK(config);
  sdks.set(player.address, sdk);
  return sdk;
}

/** decryptPrivate user-decrypts one handle this player is allowed to read. */
export async function decryptPrivate(player: Player, handle: Hex): Promise<number> {
  try {
    const values = await withRelayerRetry(() =>
      sdkFor(player).decryption.decryptValues([{ encryptedValue: handle, contractAddress: HUNCH_ADDRESS }]),
    );
    return Number(Object.values(values)[0]);
  } catch (error) {
    throw toPlayError(error);
  }
}

// Writes

export type Step = 'encrypting' | 'decrypting' | 'signing' | 'sent' | 'confirmed';
export type OnStep = (step: Step, hash?: Hash) => void;

type WriteName = 'createRoom' | 'joinRoom' | 'startRound' | 'setClue' | 'lockGuess' | 'lockSecondGuess' | 'openReveal' | 'settle' | 'expire';

async function send(player: Player, functionName: WriteName, args: readonly unknown[], onStep: OnStep) {
  try {
    onStep('signing');
    const hash = await player.wallet.writeContract({
      ...contract,
      functionName,
      args,
      account: player.wallet.account ?? player.address,
      chain: sepolia,
    } as Parameters<WalletClient['writeContract']>[0]);
    onStep('sent', hash);
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (receipt.status !== 'success') throw new PlayError('reverted', hash);
    onStep('confirmed', hash);
    return receipt;
  } catch (error) {
    throw toPlayError(error);
  }
}

export async function createRoom(player: Player, maxSeats: number, ghosts: number, hasSecondLook: boolean, onStep: OnStep) {
  const receipt = await send(player, 'createRoom', [maxSeats, ghosts, hasSecondLook], onStep);
  const [created] = parseEventLogs({ abi: hunchAbi, logs: receipt.logs, eventName: 'RoomCreated' });
  return created.args.roomId;
}

export const joinRoom = (player: Player, roomId: bigint, onStep: OnStep) => send(player, 'joinRoom', [roomId], onStep);
export const startRound = (player: Player, roomId: bigint, onStep: OnStep) => send(player, 'startRound', [roomId], onStep);
export const setClue = (player: Player, roomId: bigint, card: number, clue: string, onStep: OnStep) =>
  send(player, 'setClue', [roomId, card, clue], onStep);
export const openReveal = (player: Player, roomId: bigint, onStep: OnStep) => send(player, 'openReveal', [roomId], onStep);
export const expireRoom = (player: Player, roomId: bigint, onStep: OnStep) => send(player, 'expire', [roomId], onStep);

/** sealGuess encrypts the guess in this browser for this player and contract, then seals it. */
export async function sealGuess(player: Player, roomId: bigint, guess: number, isSecond: boolean, onStep: OnStep) {
  onStep('encrypting');
  let encrypted;
  try {
    encrypted = await sdkFor(player).encrypt({
      values: [{ type: 'euint8', value: BigInt(guess) }],
      contractAddress: HUNCH_ADDRESS,
      userAddress: player.address,
    });
  } catch (error) {
    throw toPlayError(error);
  }
  const args = [roomId, encrypted.encryptedValues[0], encrypted.inputProof];
  return send(player, isSecond ? 'lockSecondGuess' : 'lockGuess', args, onStep);
}

/**
 * settleRound fetches the public decryption of the room's reveal list from
 * the relayer and submits it with the KMS proof. Any player may do this.
 */
export async function settleRound(player: Player, roomId: bigint, onStep: OnStep) {
  const handles = await publicClient.readContract({ ...contract, functionName: 'revealHandles', args: [roomId] });
  onStep('decrypting');
  let decrypted;
  try {
    decrypted = await withRelayerRetry(() => sdkFor(player).decryption.decryptPublicValues([...handles]));
  } catch (error) {
    throw toPlayError(error);
  }
  return send(player, 'settle', [roomId, decrypted.abiEncodedClearValues, decrypted.decryptionProof], onStep);
}

// Reads

export async function readRoom(roomId: bigint): Promise<Room | null> {
  const view = await publicClient.readContract({ ...contract, functionName: 'roomView', args: [roomId] });
  if (view.phase === 0) return null;
  return {
    id: roomId,
    host: view.host,
    maxSeats: view.maxSeats,
    ghostCount: view.ghostCount,
    hasSecondLook: view.hasSecondLook,
    phase: view.phase as Phase,
    round: view.round,
    psychicSeat: view.psychicSeat,
    cardA: view.cardA,
    cardB: view.cardB,
    cardChosen: view.cardChosen,
    deadline: Number(view.deadline),
    clue: view.clue,
    players: view.players,
    totals: view.totals,
    ghostTotals: view.ghostTotals,
  };
}

export async function readSeals(room: Room): Promise<Seal[]> {
  if (room.round === 0) return [];
  const calls = room.players.map((_, seat) => ({ ...contract, functionName: 'sealOf' as const, args: [room.id, room.round, seat] as const }));
  const rows = await Promise.all(calls.map((call) => publicClient.readContract(call)));
  return rows.map(([stage, first, second, nudge]) => ({ stage, first, second, nudge }));
}

export async function readTargetHandle(roomId: bigint): Promise<Hex> {
  return publicClient.readContract({ ...contract, functionName: 'targetHandle', args: [roomId] });
}

export async function readResult(roomId: bigint, round: number): Promise<RoundResult> {
  const result = await publicClient.readContract({ ...contract, functionName: 'roundResult', args: [roomId, round] });
  return { ...result };
}

export async function readCounters() {
  const [rooms, rounds, abandoned] = await Promise.all([
    publicClient.readContract({ ...contract, functionName: 'roomCount' }),
    publicClient.readContract({ ...contract, functionName: 'settledRoundCount' }),
    publicClient.readContract({ ...contract, functionName: 'abandonedCount' }),
  ]);
  return { rooms: Number(rooms), rounds: Number(rounds), abandoned: Number(abandoned) };
}

/** LOG_SPAN_BLOCKS keeps each eth_getLogs call inside public RPC range limits. */
const LOG_SPAN_BLOCKS = 40_000n;

/** readLogs returns every Hunch event since deployment, oldest first. */
export async function readLogs() {
  const latest = await publicClient.getBlockNumber();
  const logs = [];
  for (let from = HUNCH_DEPLOY_BLOCK; from <= latest; from += LOG_SPAN_BLOCKS) {
    const to = from + LOG_SPAN_BLOCKS - 1n < latest ? from + LOG_SPAN_BLOCKS - 1n : latest;
    logs.push(...(await publicClient.getContractEvents({ ...contract, fromBlock: from, toBlock: to })));
  }
  return logs;
}

export type HunchLog = Awaited<ReturnType<typeof readLogs>>[number];

// Errors

export type PlayErrorCode = 'declined' | 'wrong-network' | 'no-wallet' | 'not-allowed' | 'drip' | 'reverted' | 'rule' | 'network';

/** PlayError carries a stable code the screens map to plain words. */
export class PlayError extends Error {
  constructor(
    readonly code: PlayErrorCode,
    readonly detail = '',
  ) {
    super(detail || code);
  }
}

function toPlayError(error: unknown): PlayError {
  if (error instanceof PlayError) return error;
  if (error instanceof BaseError) {
    if (error.walk((cause) => cause instanceof UserRejectedRequestError)) return new PlayError('declined');
    const reverted = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      return new PlayError('rule', reverted.data?.errorName ?? reverted.shortMessage);
    }
    if (/chain/i.test(error.shortMessage) && /mismatch|switch/i.test(error.shortMessage)) return new PlayError('wrong-network');
    return new PlayError('network', error.shortMessage);
  }
  const named = error as { name?: string; message?: string };
  if (named.name === 'NotEntitledError') return new PlayError('not-allowed', named.message);
  if (/reject|denied/i.test(named.message ?? '')) return new PlayError('declined');
  return new PlayError('network', named.message ?? String(error));
}
