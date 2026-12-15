# Operations

## Deploy

The contract is deployed once with Ignition and never upgraded:

```bash
cd contracts && npx hardhat ignition deploy ignition/modules/Hunch.ts --network sepolia
```

The site deploys from the `web/` folder with the Vercel CLI; the project is not connected to git:

```bash
cd web && npx vercel deploy --prod --yes
```

`DRIP_PRIVATE_KEY` and `SEPOLIA_RPC_URL` are set in the Vercel project's environment variables, never in the repository.

## Roll back

`npx vercel rollback` restores the previous production deployment. The contract cannot be rolled back. A fixed contract is a new deployment; update `HUNCH_ADDRESS` and `HUNCH_DEPLOY_BLOCK` in `web/src/config.ts` and redeploy the site.

## Is it working

- The stats page shows rooms, settled rounds and abandoned rooms straight from the contract.
- `node checks/checker.ts <room> <round>` re-verifies any settled round from public data.
- Function logs: `npx vercel logs hunch-jet.vercel.app`. The drip function logs nothing about keys.

## Likely incidents

- **Drip wallet empty.** New players see "The test ETH drip could not fund this demo wallet." Send Sepolia ETH to the drip address, the account of `DRIP_PRIVATE_KEY`. Someone can drain it by requesting funds for many fresh addresses; the cap is 0.0005 ETH per address.
- **Drip key leaked.** Remove `DRIP_PRIVATE_KEY` in Vercel, generate a new key, set it, redeploy, fund the new address and sweep the old one. The key controls test ETH only.
- **Relayer or Sepolia RPC down.** Players see a network error with **Try again**. Nothing is lost: seals are onchain, and a round waiting in `Revealing` can be settled by anyone later.
- **A room stalls.** After 10 minutes anyone can open the reveal (guessing) or expire the room (lobby, clue or scored).

There is no pause switch: the contract has no owner, so nobody, including the deployer, can stop or change a game.
