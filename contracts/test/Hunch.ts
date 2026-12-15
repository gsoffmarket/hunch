import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { encodeAbiParameters } from 'viem';

const PHASE = { Lobby: 1, Clue: 2, Guessing: 3, Revealing: 4, Scored: 5, Finished: 6, Abandoned: 7 } as const;
const NUDGE = { left: 1, right: 2, exact: 3 } as const;
const NO_SEAT = 255;
const PHASE_WINDOW_S = 600;

/** referenceScore is the scoring rule written independently of the contract. */
function referenceScore(guess: number, target: number): number {
  const distance = Math.abs(guess - target);
  if (distance <= 2) return 4;
  if (distance <= 5) return 3;
  if (distance <= 8) return 2;
  return 0;
}

void describe('Hunch', async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const [alice, bob, carol, dave] = await viem.getWalletClients();

  type Wallet = typeof alice;
  type Game = Awaited<ReturnType<typeof deploy>>;

  async function deploy() {
    return viem.deployContract('Hunch');
  }

  async function createRoom(game: Game, host: Wallet, guests: Wallet[], maxSeats: number, ghosts: number, secondLook: boolean) {
    await game.write.createRoom([maxSeats, ghosts, secondLook], { account: host.account });
    const roomId = await game.read.roomCount();
    for (const guest of guests) await game.write.joinRoom([roomId], { account: guest.account });
    return roomId;
  }

  async function seal(game: Game, roomId: bigint, wallet: Wallet, value: number, second = false) {
    const input = await fhevm.helpers.encryptUint8({
      value,
      contractAddress: game.address,
      userAddress: wallet.account.address,
    });
    const args = [roomId, input.externalEuint8, input.inputProof] as const;
    if (second) return game.write.lockSecondGuess(args, { account: wallet.account });
    return game.write.lockGuess(args, { account: wallet.account });
  }

  async function peekTarget(game: Game, roomId: bigint, psychic: Wallet) {
    return fhevm.helpers.decryptUint8({
      euint8: await game.read.targetHandle([roomId]),
      contractAddress: game.address,
      userAddress: psychic.account.address,
    });
  }

  async function readNudge(game: Game, roomId: bigint, round: number, seat: number, wallet: Wallet) {
    const [, , , nudge] = await game.read.sealOf([roomId, round, seat]);
    return fhevm.helpers.decryptUint8({ euint8: nudge, contractAddress: game.address, userAddress: wallet.account.address });
  }

  /** publicProof decrypts the room's reveal list in one request, as a relayer would. */
  async function publicProof(game: Game, roomId: bigint) {
    const handles = await game.read.revealHandles([roomId]);
    const { checkSignaturesArgs } = await fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: handles });
    const cleartexts = checkSignaturesArgs.abiEncodedCleartexts;
    const clears = handles.map((_, i) => Number(BigInt(`0x${cleartexts.slice(2 + i * 64, 2 + (i + 1) * 64)}`)));
    return { handles, clears, cleartexts, proof: checkSignaturesArgs.decryptionProof };
  }

  void it('scores every guess and target pair like the reference rule', async function () {
    const game = await deploy();
    const mismatches: string[] = [];
    for (let target = 0; target < 64; target++) {
      for (let guess = 0; guess < 64; guess++) {
        const got = await game.read.score([guess, target]);
        const want = referenceScore(guess, target);
        if (got !== want) mismatches.push(`score(${guess}, ${target}) = ${got}, want ${want}`);
      }
    }
    assert.deepEqual(mismatches, []);
  });

  void it('plays a three-player round with the second look and settles it', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob, carol], 3, 1, true);
    await game.write.startRound([roomId], { account: alice.account });

    const room = await game.read.roomView([roomId]);
    assert.equal(room.phase, PHASE.Clue);
    assert.equal(room.psychicSeat, 0);
    assert.notEqual(room.cardA, room.cardB);

    const target = await peekTarget(game, roomId, alice);
    await assert.rejects(peekTarget(game, roomId, bob), 'a guesser must not decrypt the target');

    await game.write.setClue([roomId, room.cardB, 'airport coffee'], { account: alice.account });

    const bobFirst = target === 0 ? 10 : 0;
    await seal(game, roomId, bob, bobFirst);
    const bobNudge = await readNudge(game, roomId, 1, 1, bob);
    assert.equal(bobNudge, bobFirst < target ? NUDGE.right : NUDGE.left);
    await assert.rejects(readNudge(game, roomId, 1, 1, carol), 'another guesser must not read the nudge');
    await seal(game, roomId, bob, target, true);

    await seal(game, roomId, carol, target);
    assert.equal(await readNudge(game, roomId, 1, 2, carol), NUDGE.exact);
    assert.equal((await game.read.roomView([roomId])).phase, PHASE.Guessing, 'exact still requires a second seal');
    await seal(game, roomId, carol, Math.min(target + 4, 63), true);

    assert.equal((await game.read.roomView([roomId])).phase, PHASE.Revealing);
    const { clears, proof } = await publicProof(game, roomId);
    await game.write.settle([roomId, encodeAbiParameters(clears.map(() => ({ type: 'uint8' })), clears), proof]);

    const settled = await game.read.roundResult([roomId, 1]);
    const carolFinal = Math.min(target + 4, 63);
    assert.equal(settled.target, target);
    assert.deepEqual(settled.firstGuesses, [255, bobFirst, target]);
    assert.deepEqual(settled.finalGuesses, [255, target, carolFinal]);
    assert.deepEqual(settled.points, [0, 4, referenceScore(carolFinal, target)]);
    assert.equal(settled.psychicPoints, Math.floor((4 + referenceScore(carolFinal, target)) / 2 + 0.5));
    assert.equal(settled.ghostGuesses.length, 1);
    assert.equal(settled.ghostPoints[0], referenceScore(settled.ghostGuesses[0], target));
    assert.equal(settled.clue, 'airport coffee');

    const after = await game.read.roomView([roomId]);
    assert.equal(after.phase, PHASE.Scored);
    assert.deepEqual(after.totals, [settled.psychicPoints, 4, settled.points[2]]);
  });

  void it('gives the right nudge at the dial edges', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob], 2, 0, true);
    await game.write.startRound([roomId], { account: alice.account });
    const room = await game.read.roomView([roomId]);
    const target = await peekTarget(game, roomId, alice);
    await game.write.setClue([roomId, room.cardA, 'edge'], { account: alice.account });

    const probe = target === 63 ? 0 : 63;
    await seal(game, roomId, bob, probe);
    assert.equal(await readNudge(game, roomId, 1, 1, bob), probe > target ? NUDGE.left : NUDGE.right);
  });

  void it('clamps an out-of-range guess to 63', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob], 2, 0, false);
    await game.write.startRound([roomId], { account: alice.account });
    const room = await game.read.roomView([roomId]);
    await game.write.setClue([roomId, room.cardA, 'clamp'], { account: alice.account });
    await seal(game, roomId, bob, 200);

    const { clears, proof } = await publicProof(game, roomId);
    await game.write.settle([roomId, encodeAbiParameters(clears.map(() => ({ type: 'uint8' })), clears), proof]);
    assert.equal((await game.read.roundResult([roomId, 1])).finalGuesses[1], 63);
  });

  void it('rotates the Psychic and finishes after five rounds', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob], 2, 0, false);
    const players = [alice, bob];
    for (let round = 1; round <= 5; round++) {
      await game.write.startRound([roomId], { account: players[(round + 1) % 2].account });
      const room = await game.read.roomView([roomId]);
      assert.equal(room.psychicSeat, (round - 1) % 2);
      const psychic = players[room.psychicSeat];
      const guesser = players[1 - room.psychicSeat];
      await game.write.setClue([roomId, room.cardA, `round ${round}`], { account: psychic.account });
      await seal(game, roomId, guesser, 32);
      const { clears, proof } = await publicProof(game, roomId);
      await game.write.settle([roomId, encodeAbiParameters(clears.map(() => ({ type: 'uint8' })), clears), proof]);
    }
    assert.equal((await game.read.roomView([roomId])).phase, PHASE.Finished);
    await assert.rejects(game.write.startRound([roomId], { account: alice.account }), /WrongPhase/);
  });

  void it('plays solo against ghosts without a Psychic', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [], 1, 2, true);
    await game.write.startRound([roomId], { account: alice.account });
    const room = await game.read.roomView([roomId]);
    assert.equal(room.psychicSeat, NO_SEAT);
    assert.equal(room.phase, PHASE.Guessing);

    await seal(game, roomId, alice, 31);
    const nudge = await readNudge(game, roomId, 1, 0, alice);
    assert.ok([NUDGE.left, NUDGE.right, NUDGE.exact].includes(nudge as 1 | 2 | 3));
    await seal(game, roomId, alice, 40, true);

    const { clears, proof } = await publicProof(game, roomId);
    assert.equal(clears.length, 1 + 2 + 2);
    await game.write.settle([roomId, encodeAbiParameters(clears.map(() => ({ type: 'uint8' })), clears), proof]);
    const settled = await game.read.roundResult([roomId, 1]);
    assert.equal(settled.psychicPoints, 0);
    assert.deepEqual(settled.ghostGuesses, clears.slice(3));
  });

  void it('rejects forged, reordered, short and cross-room settlements, and settles once', async function () {
    const game = await deploy();
    const roomA = await createRoom(game, alice, [bob], 2, 1, false);
    const roomB = await createRoom(game, carol, [dave], 2, 1, false);
    for (const [roomId, psychic, guesser] of [
      [roomA, alice, bob],
      [roomB, carol, dave],
    ] as const) {
      await game.write.startRound([roomId], { account: psychic.account });
      const room = await game.read.roomView([roomId]);
      await game.write.setClue([roomId, room.cardA, 'proof'], { account: psychic.account });
      await seal(game, roomId, guesser, 5);
    }

    const a = await publicProof(game, roomA);
    const b = await publicProof(game, roomB);
    const encode = (values: number[]) => encodeAbiParameters(values.map(() => ({ type: 'uint8' })), values);

    const forged = [...a.clears];
    forged[0] = (forged[0] + 1) % 64;
    await assert.rejects(game.write.settle([roomA, encode(forged), a.proof]), /KMSInvalidSigner|InvalidKMSSignatures/);

    const reordered = [a.clears[1], a.clears[0], a.clears[2]];
    if (reordered.join() !== a.clears.join()) {
      await assert.rejects(game.write.settle([roomA, encode(reordered), a.proof]), /KMSInvalidSigner|InvalidKMSSignatures/);
    }

    await assert.rejects(game.write.settle([roomA, encode(a.clears.slice(0, 2)), a.proof]), /InvalidCleartexts/);
    await assert.rejects(game.write.settle([roomA, encode(b.clears), b.proof]), /KMSInvalidSigner|InvalidKMSSignatures/);

    await game.write.settle([roomA, encode(a.clears), a.proof]);
    await assert.rejects(game.write.settle([roomA, encode(a.clears), a.proof]), /WrongPhase/);
  });

  void it('rejects the wrong wallet, a repeated move and the wrong phase', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob], 3, 0, true);
    await assert.rejects(game.write.joinRoom([roomId], { account: bob.account }), /AlreadyJoined/);
    await assert.rejects(game.write.startRound([roomId], { account: bob.account }), /NotHost/);
    await assert.rejects(game.write.startRound([roomId], { account: carol.account }), /NotPlayer/);
    await assert.rejects(seal(game, roomId, bob, 3), /WrongPhase/);

    await game.write.startRound([roomId], { account: alice.account });
    await assert.rejects(game.write.joinRoom([roomId], { account: carol.account }), /WrongPhase/);
    const room = await game.read.roomView([roomId]);
    await assert.rejects(game.write.setClue([roomId, room.cardA, 'nope'], { account: bob.account }), /NotPsychic/);
    await assert.rejects(game.write.setClue([roomId, room.cardA, ''], { account: alice.account }), /InvalidClue/);
    await assert.rejects(
      game.write.setClue([roomId, room.cardA, 'x'.repeat(41)], { account: alice.account }),
      /InvalidClue/,
    );
    const otherCard = [...Array(24).keys()].find((card) => card !== room.cardA && card !== room.cardB)!;
    await assert.rejects(game.write.setClue([roomId, otherCard, 'hi'], { account: alice.account }), /InvalidCard/);
    await game.write.setClue([roomId, room.cardA, 'x'.repeat(40)], { account: alice.account });

    await assert.rejects(seal(game, roomId, alice, 3), /PsychicCannotGuess/);
    await assert.rejects(seal(game, roomId, bob, 3, true), /FirstGuessMissing/);
    await seal(game, roomId, bob, 3);
    await assert.rejects(seal(game, roomId, bob, 4), /AlreadySealed/);
  });

  void it('rejects a reused encrypted input', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob], 2, 0, true);
    await game.write.startRound([roomId], { account: alice.account });
    const room = await game.read.roomView([roomId]);
    await game.write.setClue([roomId, room.cardA, 'reuse'], { account: alice.account });
    const input = await fhevm.helpers.encryptUint8({ value: 9, contractAddress: game.address, userAddress: bob.account.address });
    await game.write.lockGuess([roomId, input.externalEuint8, input.inputProof], { account: bob.account });
    await assert.rejects(
      game.write.lockSecondGuess([roomId, input.externalEuint8, input.inputProof], { account: bob.account }),
      /InputReused/,
    );
  });

  void it('rejects invalid room setups', async function () {
    const game = await deploy();
    for (const [seats, ghosts] of [
      [0, 1],
      [9, 0],
      [1, 0],
      [2, 3],
    ]) {
      await assert.rejects(game.write.createRoom([seats, ghosts, true]), /InvalidSetup/, `createRoom(${seats}, ${ghosts})`);
    }
    const roomId = await createRoom(game, alice, [], 2, 0, false);
    await assert.rejects(game.write.startRound([roomId], { account: alice.account }), /NotEnoughPlayers/);
    await game.write.joinRoom([roomId], { account: bob.account });
    await assert.rejects(game.write.joinRoom([roomId], { account: carol.account }), /RoomFull/);
  });

  void it('lets anyone open the reveal after the deadline and scores silence as zero', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob, carol], 3, 0, true);
    await game.write.startRound([roomId], { account: alice.account });
    const room = await game.read.roomView([roomId]);
    await game.write.setClue([roomId, room.cardA, 'late'], { account: alice.account });
    await seal(game, roomId, bob, 20);

    await assert.rejects(game.write.openReveal([roomId], { account: dave.account }), /DeadlineNotPassed/);
    await networkHelpers.time.increase(PHASE_WINDOW_S + 1);
    await assert.rejects(seal(game, roomId, carol, 20), /DeadlinePassed/);
    await game.write.openReveal([roomId], { account: dave.account });

    const { clears, proof } = await publicProof(game, roomId);
    assert.equal(clears.length, 2, 'target and bob first guess only');
    await game.write.settle([roomId, encodeAbiParameters(clears.map(() => ({ type: 'uint8' })), clears), proof], {
      account: dave.account,
    });
    const settled = await game.read.roundResult([roomId, 1]);
    assert.deepEqual(settled.finalGuesses, [255, 20, 255]);
    assert.equal(settled.points[2], 0);
  });

  void it('expires a stalled room without disclosing the target', async function () {
    const game = await deploy();
    const roomId = await createRoom(game, alice, [bob], 2, 0, true);
    await game.write.startRound([roomId], { account: alice.account });
    await assert.rejects(game.write.expire([roomId]), /DeadlineNotPassed/);
    await networkHelpers.time.increase(PHASE_WINDOW_S + 1);
    await game.write.expire([roomId], { account: carol.account });
    assert.equal((await game.read.roomView([roomId])).phase, PHASE.Abandoned);
    assert.equal(await game.read.abandonedCount(), 1n);
    await assert.rejects(fhevm.helpers.decryptPublicUint8({ euint8: await game.read.targetHandle([roomId]) }));
  });
});
