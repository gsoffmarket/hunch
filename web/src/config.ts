import { getAddress } from 'viem';

/** Deployment facts for the one Hunch contract this site plays against. */
export const HUNCH_ADDRESS = getAddress('0xF42cb62318e9901fa0D262d90a17Da296037c30B');
export const HUNCH_DEPLOY_BLOCK = 12339038n;
export const SEPOLIA_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
export const EXPLORER = 'https://sepolia.etherscan.io';
export const SOURCE_URL = `https://eth-sepolia.blockscout.com/address/${HUNCH_ADDRESS}?tab=contract`;
export const REPO_URL = 'https://github.com/gsoffmarket/hunch';

/** POLL_MS is how often an open room re-reads the chain; Sepolia blocks land every 12 s. */
export const POLL_MS = 2500;

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;
