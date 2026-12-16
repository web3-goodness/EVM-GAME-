import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  keccak256,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const GEMS_ABI = parseAbi([
  "function mint(address to, uint256 amount, bytes32 orderId)",
  "function order_fulfilled(bytes32 orderId) view returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);

/** Anvil's well-known first account (the local deployer). Only ever used on chain 31337. */
const ANVIL_KEY_0: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
export const LOCAL_CHAIN_ID = 31337;

/** What the HTTP app needs from the chain. Tests swap in a fake. */
export interface GemMinter {
  readonly chainId: number;
  /** Mints once per order id: calling it again for the same order does nothing. Returns false if already fulfilled. */
  mint(to: Address, gems: number, orderRef: string): Promise<boolean>;
  balanceOf(account: Address): Promise<bigint>;
}

/** Order ids are hashed so the on-chain id reveals nothing about the payment provider's session id. */
export const orderIdOf = (orderRef: string): Hex => keccak256(toHex(`empire-wars:order:${orderRef}`));

export async function createChainMinter(env: NodeJS.ProcessEnv): Promise<GemMinter> {
  const rpcUrl = env.RPC_URL ?? "http://127.0.0.1:8545";
  const probe = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await probe.getChainId();
  const chain = defineChain({
    id: chainId,
    name: `chain-${chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });

  let key = env.MINTER_PRIVATE_KEY as Hex | undefined;
  if (!key) {
    if (chainId !== LOCAL_CHAIN_ID) throw new Error("MINTER_PRIVATE_KEY is required on any chain other than local Anvil.");
    key = ANVIL_KEY_0;
  }
  const account = privateKeyToAccount(key);
  const gems = (env.GEMS_ADDRESS as Address | undefined) ?? deployedGems(chainId);

  const pub = createPublicClient({ chain, transport: http(rpcUrl) });
  const wallet = createWalletClient({ chain, transport: http(rpcUrl), account });
  const code = await pub.getCode({ address: gems });
  if (!code || code === "0x") throw new Error(`No Gems contract at ${gems} on chain ${chainId}. Deploy first or set GEMS_ADDRESS.`);

  // One mint at a time so transactions from the minter key never race for a nonce.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>) => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  console.log(`Minter ${account.address} -> Gems ${gems} on chain ${chainId}`);
  return {
    chainId,
    mint: (to, amount, orderRef) =>
      serial(async () => {
        const orderId = orderIdOf(orderRef);
        if (await pub.readContract({ address: gems, abi: GEMS_ABI, functionName: "order_fulfilled", args: [orderId] })) return false;
        const { request } = await pub.simulateContract({
          account,
          address: gems,
          abi: GEMS_ABI,
          functionName: "mint",
          args: [to, BigInt(amount), orderId],
        });
        const hash = await wallet.writeContract(request);
        const receipt = await pub.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error(`Mint transaction ${hash} reverted`);
        return true;
      }),
    balanceOf: (a) => pub.readContract({ address: gems, abi: GEMS_ABI, functionName: "balanceOf", args: [a] }),
  };
}

function deployedGems(chainId: number): Address {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = path.resolve(here, `../../web/src/config/deployments/${chainId}.json`);
  if (!fs.existsSync(file)) throw new Error(`No deployment file ${file}. Deploy first or set GEMS_ADDRESS.`);
  const d = JSON.parse(fs.readFileSync(file, "utf8")) as { Gems?: Address };
  if (!d.Gems) throw new Error(`${file} has no Gems address. Redeploy with the Phase 4 script.`);
  return d.Gems;
}
