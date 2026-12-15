# Contributing

1. Run the checks before opening a pull request:

   ```bash
   cd contracts && npm ci && npx hardhat test
   cd ../web && npm ci && npm run typecheck
   ```

2. Keep a pull request to one change. Contract changes come with tests in `contracts/test/Hunch.ts`, including the failure paths.
3. User-facing text goes in `web/src/copy.ts`.
4. Never commit `.env`, `.env.local` or private keys.

The deployed contract is immutable. A contract change means a new deployment, so open an issue first.
