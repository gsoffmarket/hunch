# Hunch contracts

`Hunch.sol` is the game and `AccessProbe.sol` the minimal access check. Started from Zama's FHEVM Hardhat 3 template (BSD-3-Clause-Clear, see `LICENSE` in this folder).

```bash
npm ci
npx hardhat test
npx hardhat ignition deploy ignition/modules/Hunch.ts --network sepolia
```

The deploy reads `SEPOLIA_RPC_URL` and `SEPOLIA_PRIVATE_KEY` from `../.env`. See the [root README](../README.md).
