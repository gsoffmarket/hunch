// drip.ts is the one server function: it sends a little Sepolia test ETH to
// demo wallets created in players' browsers, so nobody needs a wallet or a
// faucet to play. It is not a dealer and never sees game state. The drip key
// stays here, in a Vercel environment variable, never in the page bundle.
//
// Abuse bound: a request funds at most DRIP_ADDRESSES_MAX near-empty wallets
// with DRIP_WEI each. The wallet holds only Sepolia ETH, so the worst case is a
// drained testnet balance, which the operator refills.
import { createPublicClient, createWalletClient, http, isAddress, parseEther, type Address, type Hash, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const DRIP_WEI = parseEther('0.0005');
const DRIP_FLOOR_WEI = parseEther('0.0001');
const DRIP_ADDRESSES_MAX = 4;

function problem(status: number, detail: string) {
  return new Response(JSON.stringify({ title: 'drip refused', status, detail }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });
}

function parseAddresses(body: unknown): Address[] | null {
  const addresses = (body as { addresses?: unknown })?.addresses;
  if (!Array.isArray(addresses) || addresses.length === 0 || addresses.length > DRIP_ADDRESSES_MAX) return null;
  if (!addresses.every((address): address is Address => typeof address === 'string' && isAddress(address))) return null;
  const unique = new Set(addresses.map((address) => address.toLowerCase()));
  return unique.size === addresses.length ? addresses : null;
}

export async function POST(request: Request): Promise<Response> {
  const key = process.env.DRIP_PRIVATE_KEY;
  const rpc = process.env.SEPOLIA_RPC_URL;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key) || !rpc) return problem(500, 'drip is not configured');

  let addresses: Address[] | null;
  try {
    addresses = parseAddresses(await request.json());
  } catch {
    addresses = null;
  }
  if (!addresses) return problem(400, `send {"addresses": [...]} with 1 to ${DRIP_ADDRESSES_MAX} distinct addresses`);

  const transport = http(rpc, { timeout: 20_000 });
  const publicClient = createPublicClient({ chain: sepolia, transport });
  const account = privateKeyToAccount(key as Hex);
  const wallet = createWalletClient({ chain: sepolia, transport, account });

  const balances = await Promise.all(addresses.map((address) => publicClient.getBalance({ address })));
  const needy = addresses.filter((_, index) => balances[index] < DRIP_FLOOR_WEI);
  if (needy.length === 0) return Response.json({ hashes: [] });

  const available = await publicClient.getBalance({ address: account.address });
  if (available < DRIP_WEI * BigInt(needy.length) * 2n) return problem(503, 'the drip wallet is nearly empty; ask the operator to refill it');

  let nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });
  const hashes: Hash[] = [];
  for (const to of needy) {
    try {
      hashes.push(await wallet.sendTransaction({ to, value: DRIP_WEI, nonce }));
      nonce++;
    } catch (error) {
      return problem(502, `send to ${to}: ${(error as Error).message.split('\n')[0]}`);
    }
  }
  return Response.json({ hashes });
}
