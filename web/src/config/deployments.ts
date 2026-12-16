import type { Address } from "viem";

/** Contract addresses written by contracts/script/Deploy.s.sol into ./deployments/<chainId>.json */
export interface Deployment {
  GameConfig: Address;
  ColonyNFT: Address;
  ResourceLedger: Address;
  ColonyCore: Address;
  Barracks: Address;
  Randomness: Address;
  BattleEngine: Address;
  // Phase 4 (optional so older deployment files still load)
  BattleMathYul?: Address;
  Gems?: Address;
  Cosmetics?: Address;
  Shop?: Address;
  Treasury?: Address;
}

const files = import.meta.glob<{ default: Deployment }>("./deployments/*.json", { eager: true });

export const deployments: Record<number, Deployment> = {};
for (const [file, mod] of Object.entries(files)) {
  const m = file.match(/(\d+)\.json$/);
  if (m) deployments[Number(m[1])] = mod.default;
}

export const LOCAL_CHAIN_ID = 31337;
export const LOCAL_RPC = (import.meta.env.VITE_LOCAL_RPC as string | undefined) ?? "http://127.0.0.1:8545";

/** Payment server (server/): creates checkout sessions and mints gems after payment. */
export const PAYMENT_SERVER = (import.meta.env.VITE_PAYMENT_SERVER as string | undefined) ?? "http://localhost:8787";
