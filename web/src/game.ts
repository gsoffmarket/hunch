// game.ts is the pure core of the client: the room model as the contract
// reports it, the scoring rule, and who on this device acts next. It does no
// I/O, so every screen derives its state from the same few functions.
import type { Address } from 'viem';

export const ROUNDS = 5;
export const DIAL_MAX = 63;
export const NO_SEAT = 255;
export const UNSEALED = 255;
export const CLUE_BYTES_MAX = 40;

export const Phase = {
  None: 0,
  Lobby: 1,
  Clue: 2,
  Guessing: 3,
  Revealing: 4,
  Scored: 5,
  Finished: 6,
  Abandoned: 7,
} as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

export const Nudge = { left: 1, right: 2, exact: 3 } as const;
export type Nudge = (typeof Nudge)[keyof typeof Nudge];

export type Room = {
  id: bigint;
  host: Address;
  maxSeats: number;
  ghostCount: number;
  hasSecondLook: boolean;
  phase: Phase;
  round: number;
  psychicSeat: number;
  cardA: number;
  cardB: number;
  cardChosen: number;
  deadline: number;
  clue: string;
  players: readonly Address[];
  totals: readonly number[];
  ghostTotals: readonly number[];
};

/** Seal is one seat's progress in the current round: 0 none, 1 first guess, 2 second guess. */
export type Seal = { stage: number; first: `0x${string}`; second: `0x${string}`; nudge: `0x${string}` };

export type RoundResult = {
  psychicSeat: number;
  card: number;
  target: number;
  psychicPoints: number;
  clue: string;
  firstGuesses: readonly number[];
  finalGuesses: readonly number[];
  points: readonly number[];
  ghostGuesses: readonly number[];
  ghostPoints: readonly number[];
};

/** score mirrors Hunch.score: within 2 notches 4 points, 5 gives 3, 8 gives 2. */
export function score(guess: number, target: number): number {
  const distance = Math.abs(guess - target);
  if (distance <= 2) return 4;
  if (distance <= 5) return 3;
  if (distance <= 8) return 2;
  return 0;
}

export const isSolo = (room: Room) => room.psychicSeat === NO_SEAT && room.phase !== Phase.Lobby;

/** doneStage is the seal stage at which a guesser has nothing left to do. */
export const doneStage = (room: Room) => (room.hasSecondLook ? 2 : 1);

export function guesserSeats(room: Room): number[] {
  return room.players.map((_, seat) => seat).filter((seat) => seat !== room.psychicSeat);
}

export function sealedCount(room: Room, seals: readonly Seal[]) {
  const seats = guesserSeats(room);
  return { sealed: seats.filter((seat) => (seals[seat]?.stage ?? 0) >= doneStage(room)).length, total: seats.length };
}

/**
 * nextActor picks which local seat should hold the device now, or null when
 * every local seat is waiting on someone else. In pass-and-play several seats
 * share one screen; a curtain goes up whenever this answer changes.
 */
export function nextActor(room: Room, seals: readonly Seal[], localSeats: readonly number[]): number | null {
  if (room.phase === Phase.Clue) return localSeats.includes(room.psychicSeat) ? room.psychicSeat : null;
  if (room.phase !== Phase.Guessing) return null;
  return localSeats.find((seat) => seat !== room.psychicSeat && (seals[seat]?.stage ?? 0) < doneStage(room)) ?? null;
}

export function winners(totals: readonly number[]): number[] {
  const best = Math.max(...totals);
  return totals.map((total, seat) => (total === best ? seat : -1)).filter((seat) => seat >= 0);
}

export const seatName = (seat: number) => `Player ${seat + 1}`;
export const ghostName = (ghost: number) => `Ghost ${String.fromCharCode(65 + ghost)}`;
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
