# Architecture

## Bird's-eye view

Hunch is one contract and one static website. The contract owns every rule and every secret: it draws the target, holds the sealed guesses as FHE ciphertext handles, decides who may decrypt what, opens the reveal, verifies Zama's decryption proof and scores the round. The website is a client of the contract that encrypts guesses in the browser, decrypts what the access list allows, and renders state it polls from Sepolia. There is no game server, so there is nothing between a player and the chain that could see or change a guess.

## Codemap

- `contracts/contracts/Hunch.sol` is the game. A room is a struct keyed by a `uint256` id, with a `Phase` state machine (`Lobby → Clue → Guessing → Revealing → Scored`, then `Finished`, or `Abandoned` from a stalled phase). Per round it stores the target handle, a `Seal` per seat (stage, first, second, nudge) and the settled `RoundResult`. `revealHandles` is the single definition of what a reveal discloses and in what order; both `openReveal` and `settle` derive from it.
- `contracts/contracts/AccessProbe.sol` is the smallest contract that exercises draw, user decryption, refusal, public decryption and proof checking. It exists to measure Sepolia and the SDK before the game depended on them.
- `web/src/game.ts` is the pure core of the client: types that mirror the contract, the scoring rule, whose turn it is, seat names. It has no I/O.
- `web/src/chain.ts` is the only module that talks to Sepolia, the Zama SDK or `/api/drip`. It maps every failure to a small `PlayError` set the UI can explain.
- `web/src/Room.tsx`, `Receipt.tsx`, `Home.tsx`, `How.tsx`, `Stats.tsx` are screens. `Dial.tsx` is the one shared control. `copy.ts` holds every user-facing string.
- `web/api/drip.ts` is the one server function. It sends a little test ETH to fresh demo wallets.
- `checks/` holds scripts that run against the live deployment: `access.ts` (the access checks), `checker.ts` (an independent round checker with its own ABI), `paths.ts` and `friend.ts` (slow live paths and a scripted second player).

## Invariants

- A value is never decrypted by anyone the contract did not `FHE.allow`. The target is allowed to the Psychic only; a seal and its nudge to their guesser only.
- Nothing is made publicly decryptable until every guesser has finished or the deadline has passed, and then everything in `revealHandles` is opened together.
- `settle` trusts no list from the caller. It rebuilds the handle list from storage, checks the proof against it, and requires each cleartext to be below 64. A round settles exactly once.
- Every encrypted input is used once (`InputReused`).
- An expired room never discloses its target.
- The web client never stores plaintext secrets: decrypted values live in React state and are dropped when the tab is hidden. They never go in URLs, logs, analytics or local storage.
- `game.ts` imports nothing from `chain.ts` or React.

## Key decisions

- **Score in plaintext after a verified reveal, not under FHE.** The values become public at the reveal anyway, so scoring them encrypted would cost more gas and latency and hide nothing. FHE is used where it changes who knows what: the draw, the seals and the nudge.
- **Compute the nudge inside the first seal.** One transaction instead of two, and the guesser can read it as soon as their seal confirms. Rejected: a separate `askNudge` call, which adds a Sepolia round trip to the slowest part of the game.
- **Everyone seals twice.** A guesser told "exact" still seals a second guess, so the transaction pattern leaks nothing about the nudge.
- **Reveal opens itself.** The last seal calls `_openRevealIfComplete`, so the common path needs no extra transaction. `openReveal` after the deadline covers a guesser who walks away, and their missing guess scores 0.
- **Any player settles.** Each client waits a random 0 to 4 seconds, re-checks the phase and settles; the first one wins and the others see `Scored`. Rejected: a dealer service, which the PRD rules out.
- **Commit-reveal rejected.** It needs every player to come back and reveal, leaks who has not revealed, and cannot give the Psychic a secret nobody chose.
- **Solo has no Psychic.** One human against ghosts guesses without a clue and leans on the nudge. Ghost guesses are drawn by the contract like the target, so they cannot be tuned against the player.
- **Curtain on shared devices.** When more than one local wallet is in a room, a curtain hides each turn until the right person taps through. It is shown again when the tab is hidden.

## Defaults applied

- **No database.** The chain is the only source of truth; the stats page reads contract events. PostgreSQL was the default and was rejected because there is no server state to keep.
- **Room ids are sequential `uint256`.** This overrides the "never expose sequential ids" default because room count is public onchain regardless, and the stats page shows it on purpose.
- **Time:** block timestamps, with a fixed 10-minute window per phase.
- **Vite single-page app instead of a server framework.** There is nothing to render on a server; the app is static files plus one function.
- **Demo wallets instead of accounts.** A fresh key is generated in the browser and kept in local storage, and `/api/drip` funds it with 0.0005 Sepolia ETH. An injected wallet can be used instead. No passwords, sessions or personal data exist.
- **API errors:** `/api/drip` answers with RFC 9457 `application/problem+json`.
- **Limits:** clue at most 40 bytes, at most 8 seats and 2 ghosts, at most 4 addresses per drip request, and drip only for addresses below 0.0001 ETH. Relayer reads retry at most 5 times with exponential backoff and jitter; writes never retry.
- **Polling, not subscriptions:** the client reads the room every 2.5 seconds. Public RPC websockets are unreliable, and 2.5 seconds is well under one Sepolia block.
- **Licence:** BSD-3-Clause-Clear, matching Zama's Hardhat template the contracts started from.

## Not planned

Tokens, stakes, fees, prizes or points of value. A lobby of other people's games. Chat. Mainnet.
