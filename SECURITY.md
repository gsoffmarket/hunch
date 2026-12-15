# Security

Hunch runs on the Sepolia testnet and holds nothing of value. It has not been audited.

## Reporting

Report a vulnerability privately through [GitHub security advisories](https://github.com/gsoffmarket/hunch/security/advisories/new). Please do not open a public issue. Every confirmed report gets a fix and a regression test.

## In scope

- Reading a target, guess or nudge you were not allowed to read before the reveal.
- Settling a round with values that are not the real decryptions, or settling twice.
- Acting for another seat, out of turn or in the wrong phase.
- Draining or abusing `/api/drip` beyond its per-address cap.
- Script injection or secret leakage in the web app.

## Out of scope

- People sharing what they see in the room.
- Weaknesses in Zama's protocol, relayer or key management; report those to Zama.
- Sepolia outages and public RPC limits.
