# Hunch

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

[![CI](https://github.com/gsoffmarket/hunch/actions/workflows/ci.yml/badge.svg)](https://github.com/gsoffmarket/hunch/actions/workflows/ci.yml)
[![Licence: BSD-3-Clause-Clear](https://img.shields.io/badge/licence-BSD--3--Clause--Clear-blue)](LICENSE)

- **Play:** https://hunch-jet.vercel.app
- **Contract:** [`0xF42cb62318e9901fa0D262d90a17Da296037c30B`](https://eth-sepolia.blockscout.com/address/0xF42cb62318e9901fa0D262d90a17Da296037c30B?tab=contract) on Sepolia, verified source on Blockscout and Sourcify
- **Chain ID:** 11155111 (Sepolia)
- **A real round:** [room 5, round 1](https://hunch-jet.vercel.app/room/5/round/1), played by two separate clients with every transaction linked from its receipt

**Two wallets, two minutes**

1. On phone A, open the play link and tap **Play with friends**, choose 2 seats, then **Create room**. The site makes a demo wallet in the browser and funds it with Sepolia test ETH.
2. Tap **Copy link** and open it on phone B. Tap **Take a seat**.
3. On phone A, tap **Start round 1**. Whoever is the Psychic taps **Peek at the target**, picks a card and locks a clue.
4. The other phone drags the needle and taps **Seal my guess**, then **Ask for a nudge**, moves once and seals again.
5. Both phones show the reveal and the scores. Tap **Round receipt** to check the round yourself.

## What it is

Hunch is a party guessing game where the contract draws a secret target with fully homomorphic encryption, so nobody chose it and only the Psychic can read it. The Psychic gives a clue between two words on a card. Everyone else drags a needle on a 64-notch dial and seals a guess that no one can read. Each guesser then gets one private nudge, left or right, and a sealed second try. When the last guess is in, the contract makes every value public at once, checks Zama's decryption proof, and scores the round onchain.

## The problem it solves

Clue-and-dial games depend on trust: someone picks the target, someone holds the guesses, and the last person to guess can watch everyone else. Online, that trust usually sits in a server. Hunch moves it into a contract. The target is drawn by the chain, the Psychic's read access is enforced by the FHE access list, guesses stay sealed until all are in, and anyone can recompute every score from public data afterwards. It is for groups who want to play together, on their own phones or around one phone, without a host who could cheat.

## How it works

| Value | Who can read it | When it becomes public |
| --- | --- | --- |
| Target (0 to 63) | Only the Psychic, through a signed user decryption | At the reveal |
| Each sealed guess | Only its guesser | At the reveal |
| The nudge (left, right or exact) | Only its guesser | Never decrypted; anyone can derive it from the revealed first guess and target |
| Ghost guesses | Nobody | At the reveal |
| Card and clue | Everyone | When the Psychic locks the clue |

A round moves through `Clue → Guessing → Revealing → Scored`:

1. `startRound` draws the target and any ghost guesses with `FHE.randEuint8(64)` and allows the target to the Psychic alone.
2. `setClue` stores the card and clue in plaintext.
3. `lockGuess` takes an encrypted input proved in the browser, clamps it to 63 with `FHE.min`, and in the same transaction computes the private nudge with `FHE.lt`, `FHE.gt` and `FHE.select`, allowed only to that guesser. `lockSecondGuess` seals the final guess. Every guesser seals twice, even on an exact nudge, so the number of transactions says nothing.
4. When the last guesser finishes, or anyone calls `openReveal` after the 10-minute deadline, the contract marks the target and every seal publicly decryptable and emits the ordered handle list.
5. Any client fetches the cleartexts and a decryption proof from Zama's relayer and calls `settle`. The contract rebuilds the handle list from its own storage, verifies the proof with `FHE.checkSignatures`, and scores in plaintext: within 2 notches scores 4, within 5 scores 3, within 8 scores 2. The Psychic scores the guessers' average, rounded half up. A forged, reordered, short or cross-room proof reverts.

A stalled room can be expired by anyone after the deadline. Its target is never made public.

**Stack.** Solidity 0.8.27 with `@fhevm/solidity` 0.14.9 on Hardhat 3.25.0 (`@fhevm/hardhat-plugin-v3` 0.14.1, viem, `node:test`, Ignition). The web app is Vite 7.3.8 and React 19.3.1 with viem 2.55.19 and `@zama-fhe/sdk` 3.9.2 for browser encryption and decryption. One Vercel function, `/api/drip`, funds demo wallets with test ETH. There is no game server. See [docs/architecture.md](docs/architecture.md).

## What it does today

- Three ways to play: friends on their own phones (up to 8 seats), pass-and-play on one phone behind a curtain, and solo against up to two onchain ghosts.
- Five rounds per room with the Psychic rotating, a running scoreboard and a final winner.
- A receipt for every round, with links to every transaction, the ordered handles, the rule, and a check that recomputes every score in the browser.
- A public stats page counted straight from contract events.
- Phone first, keyboard operable (the dial is an ARIA slider), and `prefers-reduced-motion` honoured.

**Measured on Sepolia** (Node, `@zama-fhe/sdk` 3.9.2, 14 Dec 2026, [transcript](docs/evidence/access-checks-sepolia.json)):

| Step | Time |
| --- | --- |
| Draw an encrypted random value (transaction to receipt) | 9.8 s |
| User decryption by the allowed wallet | 5.0 s |
| Refusal for a second wallet (`NotEntitledError`) | 0.7 s |
| Make publicly decryptable (transaction to receipt) | 9.4 s |
| Public decryption with proof | 2.8 s |
| Settle with `checkSignatures` (transaction to receipt) | 9.8 s |

**Live paths** ([transcript](docs/evidence/live-paths-sepolia.json)): a guesser is refused the target; a second guesser is refused another guesser's nudge while the owner reads it; `openReveal` reverts before the deadline and a seal reverts after it; after the deadline anyone opens and settles the round and the silent guesser scores 0; a second settle reverts; an expired room's target cannot be publicly decrypted.

**Independent checker.** [`checks/checker.ts`](checks/checker.ts) shares no code with the app. It rebuilds the reveal list from events, public-decrypts through the relayer with a throwaway key and recomputes every score. It passes on every settled round: [room 1, round 1](docs/evidence/checker-room1-round1.txt) and [round 2](docs/evidence/checker-room1-round2.txt) (pass-and-play), [room 2](docs/evidence/checker-room2-round1.txt) (deadline reveal), [room 5](docs/evidence/checker-room5-round1.txt) (two separate clients).

**Contract tests** (`npx hardhat test`, 16 passing):

```
AccessProbe
  ✔ lets the drawer decrypt a value below the bound
  ✔ denies a second wallet
  ✔ settles a public decryption with a valid proof exactly once
  ✔ rejects a forged cleartext
Hunch
  ✔ scores every guess and target pair like the reference rule
  ✔ plays a three-player round with the second look and settles it
  ✔ gives the right nudge at the dial edges
  ✔ clamps an out-of-range guess to 63
  ✔ rotates the Psychic and finishes after five rounds
  ✔ plays solo against ghosts without a Psychic
  ✔ rejects forged, reordered, short and cross-room settlements, and settles once
  ✔ rejects the wrong wallet, a repeated move and the wrong phase
  ✔ rejects a reused encrypted input
  ✔ rejects invalid room setups
  ✔ lets anyone open the reveal after the deadline and scores silence as zero
  ✔ expires a stalled room without disclosing the target
```

## Trust assumptions

- **Zama's threshold network.** Privacy of the target and guesses, and the decryption proof, rest on Zama's key holders and coprocessor under their threshold model. The proof shows that these handles decrypted to these values; it does not prove the quality of the randomness.
- **People in the room.** Nothing stops the Psychic saying the target out loud, or a guesser showing a screen. On a shared phone the curtain asks others to look away; it cannot enforce it.
- **Finished rounds are public forever.** Targets, guesses, clues and scores are on Sepolia once settled.
- **Demo wallets.** Their keys live in the browser's local storage and hold only a little Sepolia test ETH. Clearing site data loses the seat.

## Known failures

- Some networks cannot reach `*.vercel.app` (seen from a Nigerian ISP). Mobile data or a VPN works.
- The first load fetches about 1.3 MB of compressed WebAssembly for FHE, which is slow on weak connections.
- Right after a reveal, the relayer can briefly fail a public decryption. The app retries with backoff and offers **Try again**.
- If the drip wallet runs dry, new demo wallets cannot be funded. Connecting your own Sepolia wallet still works.
- A round where nobody acts for 10 minutes stalls until someone opens the reveal or expires the room.

## Run it yourself

Prerequisites: Node.js 22.23.4 or later, and npm 10.

```bash
git clone https://github.com/gsoffmarket/hunch && cd hunch
```

Contracts, tests and a local deployment:

```bash
cd contracts && npm ci && npx hardhat test
```

Deploy to Sepolia (a funded key in `SEPOLIA_PRIVATE_KEY` and `SEPOLIA_RPC_URL` in `../.env`):

```bash
npx hardhat ignition deploy ignition/modules/Hunch.ts --network sepolia
```

Web app (set `HUNCH_ADDRESS` and `HUNCH_DEPLOY_BLOCK` in `web/src/config.ts` to your deployment; the drip function reads `DRIP_PRIVATE_KEY` and `SEPOLIA_RPC_URL`):

```bash
cd web && npm ci && npm run abi && npm run dev
```

Check any settled round independently:

```bash
cd checks && npm ci && node checker.ts 5 1
```

## Project structure

```
contracts/   Hunch.sol, AccessProbe.sol, tests, Ignition modules
web/         Vite + React app and the /api/drip function
checks/      live access checks, the independent round checker, scripted live paths
docs/        architecture, operations, evidence transcripts, screenshots
```

Docs: [architecture](docs/architecture.md) · [operations](docs/operations.md) · [security](SECURITY.md) · [contributing](CONTRIBUTING.md) · [llms.txt](web/public/llms.txt)

Scope: Sepolia testnet only. Points have no value, and there is no token, stake, fee or prize.

Licensed under [BSD-3-Clause-Clear](LICENSE).
