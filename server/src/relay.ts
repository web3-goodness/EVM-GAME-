import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  decodeFunctionData,
  defineChain,
  http,
  parseEther,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { LOCAL_CHAIN_ID } from "./minter.ts";
import type { WalletVault } from "./wallet.ts";

// The custodial key may ONLY call these functions. Everything else (transfers, approvals, admin roles,
// minting, withdrawals) is refused before anything is signed.
export const ALLOWED_ACTIONS: Record<string, { ext: "sol" | "vy"; fns: string[] }> = {
  ColonyCore: { ext: "sol", fns: ["foundColony", "startUpgrade", "sync"] },
  Barracks: { ext: "sol", fns: ["train", "collect"] },
  BattleEngine: { ext: "sol", fns: ["attack"] },
  Shop: { ext: "vy", fns: ["buy", "speed_up_upgrade", "speed_up_training", "equip", "unequip"] },
};

// Contracts whose custom errors can bubble up through the allowed calls; used only to decode reverts.
const ERROR_SOURCES: [string, "sol" | "vy"][] = [
  ["ResourceLedger", "sol"],
  ["ColonyNFT", "sol"],
  ["GameConfig", "sol"],
  ["Gems", "vy"],
  ["Cosmetics", "vy"],
];

/** Headroom over the gas estimate (percent). */
const GAS_BUFFER_PCT = 130n;

/** Anvil's account #1. Funds gas on the local chain; #0 is the deployer/minter, so their nonces never collide. */
const ANVIL_KEY_1: Hex = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

export class RelayError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly errorName?: string,
    public readonly args: unknown[] = [],
  ) {
    super(message);
  }
}

export interface GameContracts {
  [name: string]: { address: Address; abi: Abi };
}

export interface RelayResult {
  hash: Hex;
  status: "success";
  /** Only the fields event decoding needs, so the response is plain JSON. */
  logs: { address: Address; topics: Hex[]; data: Hex }[];
}

export interface GameRelay {
  readonly chainId: number;
  readonly funder: Address;
  send(enc: string, contract: string, data: Hex): Promise<RelayResult>;
}

// ------------------------------------------------------------------ pure validation (unit-tested)

/** Checks that `data` calls an allowed function on an allowed contract. Returns the function name. */
export function validateAction(contracts: GameContracts, contract: unknown, data: unknown): { address: Address; abi: Abi; fn: string } {
  if (typeof contract !== "string" || !(contract in ALLOWED_ACTIONS)) throw new RelayError("That action isn't allowed.", 403);
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]{8,}$/.test(data)) throw new RelayError("Malformed transaction.", 400);
  const c = contracts[contract];
  if (!c) throw new RelayError(`${contract} isn't deployed on this chain.`, 503);
  let fn: string;
  try {
    fn = decodeFunctionData({ abi: c.abi, data: data as Hex }).functionName;
  } catch {
    throw new RelayError("That action isn't allowed.", 403);
  }
  if (!ALLOWED_ACTIONS[contract].fns.includes(fn)) throw new RelayError("That action isn't allowed.", 403);
  return { address: c.address, abi: c.abi, fn };
}

// ------------------------------------------------------------------ loading

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../../contracts/out");
const DEPLOYMENTS = path.resolve(here, "../../web/src/config/deployments");

function loadAbi(name: string, ext: "sol" | "vy"): Abi {
  const file = path.join(OUT, `${name}.${ext}`, `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`Missing ${file}. Run "forge build" in contracts/ first.`);
  return JSON.parse(fs.readFileSync(file, "utf8")).abi as Abi;
}

export function loadGameContracts(chainId: number): { contracts: GameContracts; errorsAbi: Abi } {
  const file = path.join(DEPLOYMENTS, `${chainId}.json`);
  if (!fs.existsSync(file)) throw new Error(`No deployment file ${file}. Deploy the contracts first.`);
  const d = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Address>;
  const contracts: GameContracts = {};
  const errors: Abi[number][] = [];
  const seen = new Set<string>();
  const addErrors = (abi: Abi) => {
    for (const item of abi) {
      if (item.type !== "error") continue;
      const key = item.name + JSON.stringify(item.inputs);
      if (!seen.has(key)) {
        seen.add(key);
        errors.push(item);
      }
    }
  };
  for (const [name, { ext }] of Object.entries(ALLOWED_ACTIONS)) {
    const abi = loadAbi(name, ext);
    addErrors(abi);
    if (d[name]) contracts[name] = { address: d[name], abi };
  }
  for (const [name, ext] of ERROR_SOURCES) addErrors(loadAbi(name, ext));
  return { contracts, errorsAbi: errors };
}

// ------------------------------------------------------------------ revert decoding

function revertData(e: unknown): Hex | undefined {
  if (!(e instanceof BaseError)) return undefined;
  let data: Hex | undefined;
  e.walk((x) => {
    const d = (x as { data?: unknown }).data;
    if (typeof d === "string" && d.startsWith("0x") && d.length >= 10) {
      data = d as Hex;
      return true;
    }
    return false;
  });
  return data;
}

/** Turns a revert into the same {errorName, args} shape the browser maps to friendly messages. */
export function decodeRevert(e: unknown, errorsAbi: Abi): RelayError {
  const data = revertData(e);
  if (data) {
    try {
      const r = decodeErrorResult({ abi: errorsAbi, data });
      // Vyper string reverts arrive as Error(string): use the reason itself as the error name.
      if (r.errorName === "Error" && typeof r.args?.[0] === "string") return new RelayError(r.args[0], 400, r.args[0]);
      return new RelayError(r.errorName, 400, r.errorName, [...(r.args ?? [])]);
    } catch {
      /* fall through */
    }
  }
  const msg = e instanceof BaseError ? e.shortMessage : (e as Error)?.message;
  return new RelayError(msg || "Transaction failed.", 400);
}

// ------------------------------------------------------------------ the relay

export async function createGameRelay(env: NodeJS.ProcessEnv, vault: WalletVault): Promise<GameRelay> {
  const rpcUrl = env.RPC_URL ?? "http://127.0.0.1:8545";
  const chainId = await createPublicClient({ transport: http(rpcUrl) }).getChainId();
  const chain = defineChain({
    id: chainId,
    name: `chain-${chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const pub = createPublicClient({ chain, transport: http(rpcUrl) });
  const wallet = createWalletClient({ chain, transport: http(rpcUrl) });

  let funderKey = env.RELAYER_PRIVATE_KEY as Hex | undefined;
  if (!funderKey) {
    if (chainId !== LOCAL_CHAIN_ID) throw new Error("RELAYER_PRIVATE_KEY (gas funder) is required on any chain other than local Anvil.");
    funderKey = ANVIL_KEY_1;
  }
  const funder = privateKeyToAccount(funderKey);
  const minBalance = parseEther(env.GAS_MIN_ETH ?? "0.005");
  const topUp = parseEther(env.GAS_TOPUP_ETH ?? "0.02");

  const { contracts, errorsAbi } = loadGameContracts(chainId);

  // One transaction at a time per sending key, so nonces never race (double-clicks, parallel tabs).
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = queues.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    queues.set(key, next.catch(() => undefined));
    return next;
  };

  /** Gas sponsorship: tops the player's wallet up from the funder when it runs low. */
  const ensureFunded = (address: Address) =>
    serial(funder.address, async () => {
      if ((await pub.getBalance({ address })) >= minBalance) return;
      const hash = await wallet.sendTransaction({ account: funder, to: address, value: topUp, chain });
      await pub.waitForTransactionReceipt({ hash });
    });

  console.log(`Game relay on chain ${chainId}, gas funder ${funder.address}`);

  return {
    chainId,
    funder: funder.address,
    async send(enc, contract, data) {
      const action = validateAction(contracts, contract, data);
      const player = vault.account(enc);
      return serial(player.address, async () => {
        // Dry run first: a revert costs nothing and comes back as a decodable game error.
        let estimate: bigint;
        try {
          estimate = await pub.estimateGas({ account: player.address, to: action.address, data: data as Hex });
        } catch (e) {
          throw decodeRevert(e, errorsAbi);
        }
        // Battles resolve with fresh randomness, so the real run can cost more than the estimate.
        const gas = (estimate * GAS_BUFFER_PCT) / 100n;
        await ensureFunded(player.address);
        let hash: Hex;
        try {
          hash = await wallet.sendTransaction({ account: player, to: action.address, data: data as Hex, gas, chain });
        } catch (e) {
          throw decodeRevert(e, errorsAbi);
        }
        const receipt = await pub.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new RelayError("Transaction reverted.", 400);
        return {
          hash,
          status: "success",
          logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics as Hex[], data: l.data })),
        };
      });
    },
  };
}
