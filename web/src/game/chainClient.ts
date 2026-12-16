// Talks to the deployed contracts with viem. Reads go straight to the chain; writes go through a TxSender:
// - custodial (the normal way to play): the browser builds the calldata and the game server signs it with the
//   player's server-held wallet and pays the gas. The player never sees a wallet, key or fee.
// - local burner (developers only): a throwaway key in the browser, funded through Anvil.

import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  parseEther,
  parseEventLogs,
  type Abi,
  type Address,
  type Chain,
  type Log,
  type PublicClient,
  type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import {
  BarracksAbi,
  BattleEngineAbi,
  ColonyCoreAbi,
  ColonyNFTAbi,
  CosmeticsAbi,
  GameConfigAbi,
  GemsAbi,
  ResourceLedgerAbi,
  ShopAbi,
} from "../abi/generated";
import { getToken } from "../account/api";
import { LOCAL_CHAIN_ID, LOCAL_RPC, PAYMENT_SERVER, deployments, type Deployment } from "../config/deployments";
import { COSMETICS } from "./cosmetics";
import {
  GameError,
  type BattleRecord,
  type ColonySummary,
  type GameClient,
  type ScoutReport,
  type ShopCatalog,
  type TargetInfo,
  type WalletState,
} from "./client";
import { BUILDINGS, UNITS, type Building, type ColonySnapshot, type GameConfig, type Res3, type Unit } from "./rules";

/** Every custom error from every contract, so reverts bubbling up from ResourceLedger decode too. */
const ERRORS_ABI: Abi = (() => {
  const seen = new Set<string>();
  const out: Abi[number][] = [];
  for (const abi of [GameConfigAbi, ColonyNFTAbi, ResourceLedgerAbi, ColonyCoreAbi, BarracksAbi, BattleEngineAbi] as Abi[]) {
    for (const item of abi) {
      if (item.type !== "error") continue;
      const key = item.name + JSON.stringify(item.inputs);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
  }
  return out;
})();

const toRes3 = (a: readonly bigint[]): Res3 => [Number(a[0]), Number(a[1]), Number(a[2])];

/** The game contracts a player may send transactions to (matches ALLOWED_ACTIONS in server/src/relay.ts). */
export type GameContract = "ColonyCore" | "Barracks" | "BattleEngine" | "Shop";

/** How a transaction is signed and sent. Returns the logs so callers can read events. */
interface TxSender {
  send(contract: GameContract, address: Address, abi: Abi, functionName: string, args: readonly unknown[]): Promise<{ logs: Log[] }>;
}

/** Developer mode: a burner key in this browser. */
class LocalSender implements TxSender {
  constructor(
    private readonly pub: PublicClient,
    private readonly walletClient: WalletClient,
    private readonly account: PrivateKeyAccount,
  ) {}

  async send(_contract: GameContract, address: Address, abi: Abi, functionName: string, args: readonly unknown[]) {
    try {
      // Simulate first (free, decodes custom errors), then send and wait for the receipt.
      const { request } = await this.pub.simulateContract({ account: this.account, address, abi: [...abi, ...ERRORS_ABI], functionName, args });
      // Battles resolve with fresh randomness, so give the real run 30% headroom over the estimate.
      const gas = ((await this.pub.estimateContractGas(request)) * 130n) / 100n;
      const hash = await this.walletClient.writeContract({ ...request, gas });
      const receipt = await this.pub.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Transaction reverted");
      return receipt;
    } catch (e) {
      throw toGameError(e);
    }
  }
}

/** Normal play: the server signs with the player's custodial wallet and pays the gas. */
class RelaySender implements TxSender {
  async send(contract: GameContract, _address: Address, abi: Abi, functionName: string, args: readonly unknown[]) {
    const data = encodeFunctionData({ abi, functionName, args } as Parameters<typeof encodeFunctionData>[0]);
    let res: Response;
    try {
      res = await fetch(`${PAYMENT_SERVER}/api/game/tx`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${getToken() ?? ""}` },
        body: JSON.stringify({ contract, data }),
      });
    } catch {
      throw new Error("Lost connection to the game server. Check your internet and try again.");
    }
    const body = (await res.json().catch(() => ({}))) as { logs?: Log[]; error?: string; errorName?: string; args?: unknown[] };
    if (!res.ok) {
      if (body.errorName) throw new GameError(body.errorName, body.args ?? []);
      throw new Error(body.error ?? `Game server error (${res.status})`);
    }
    return { logs: body.logs ?? [] };
  }
}

export class ChainClient implements GameClient {
  readonly mode = "chain" as const;

  private constructor(
    private readonly pub: PublicClient,
    private readonly sender: TxSender,
    readonly address: Address,
    private readonly d: Deployment,
    readonly networkLabel: string,
    /** Shown instead of the wallet address in custodial play. */
    readonly identity?: string,
  ) {}

  /**
   * Normal play: the signed-in account's server-held wallet. The browser never has the key.
   * The server tells us the chain; the address comes from the account.
   */
  static async connectCustodial(walletAddress: string, username: string): Promise<ChainClient> {
    let info: { address: Address; chainId: number };
    try {
      const res = await fetch(`${PAYMENT_SERVER}/api/game/info`, { headers: { authorization: `Bearer ${getToken() ?? ""}` } });
      if (!res.ok) throw new Error();
      info = await res.json();
    } catch {
      throw new Error("The game network is offline right now.");
    }
    if (info.address?.toLowerCase() !== walletAddress.toLowerCase()) throw new Error("Account and game wallet don't match. Sign out and in again.");
    const d = deployments[info.chainId];
    if (!d?.ColonyCore) throw new Error(`This build has no contracts for chain ${info.chainId}.`);
    const rpc = info.chainId === LOCAL_CHAIN_ID ? LOCAL_RPC : (import.meta.env.VITE_RPC_URL as string | undefined);
    if (!rpc) throw new Error(`No RPC configured for chain ${info.chainId} (set VITE_RPC_URL).`);
    const chain: Chain =
      info.chainId === LOCAL_CHAIN_ID
        ? foundry
        : defineChain({ id: info.chainId, name: `chain-${info.chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
    const pub = createPublicClient({ chain, transport: http(rpc) }) as PublicClient;
    try {
      await pub.getChainId();
    } catch {
      throw new Error("The game network is offline right now.");
    }
    return new ChainClient(pub, new RelaySender(), info.address, d, "Online", `@${username}`);
  }

  /** Connect to a local Anvil node with a browser burner wallet. */
  static async connectLocal(): Promise<ChainClient> {
    const d = deployments[LOCAL_CHAIN_ID];
    if (!d) throw new Error("No local deployment found. Run the deploy script against Anvil first (see web/README.md).");

    const keyName = `empire-wars:burner:${LOCAL_CHAIN_ID}`;
    let key = localStorage.getItem(keyName) as `0x${string}` | null;
    if (!key) {
      key = generatePrivateKey();
      localStorage.setItem(keyName, key);
    }
    const account = privateKeyToAccount(key);
    const transport = http(LOCAL_RPC);
    const pub = createPublicClient({ chain: foundry, transport }) as PublicClient;
    const wallet = createWalletClient({ chain: foundry, transport, account });

    try {
      await pub.getChainId();
    } catch {
      throw new Error(`Can't reach the local chain at ${LOCAL_RPC}. Is "anvil" running?`);
    }
    const code = await pub.getCode({ address: d.ColonyCore });
    if (!code || code === "0x") throw new Error("Contracts not found on the local chain. Did Anvil restart? Redeploy.");

    // Dev-only "gas sponsorship": top up the burner from Anvil.
    if ((await pub.getBalance({ address: account.address })) < parseEther("1")) {
      const test = createTestClient({ chain: foundry, mode: "anvil", transport });
      await test.setBalance({ address: account.address, value: parseEther("100") });
    }
    return new ChainClient(pub, new LocalSender(pub, wallet, account), account.address, d, "Dev chain (browser wallet)");
  }

  async loadConfig(): Promise<GameConfig> {
    const read = <T>(functionName: string, args: readonly unknown[]) =>
      this.pub.readContract({ address: this.d.GameConfig, abi: GameConfigAbi as Abi, functionName, args }) as Promise<T>;

    type BSpec = { baseCost: readonly bigint[]; baseTime: number; maxLevel: number; baseOutput: bigint };
    type USpec = {
      cost: readonly bigint[];
      trainTime: number;
      barracksLevel: number;
      housing: number;
      attack: number;
      hitpoints: number;
    };
    const [bs, us] = await Promise.all([
      Promise.all(BUILDINGS.map((b) => read<BSpec>("buildingSpec", [b]))),
      Promise.all(UNITS.map((u) => read<USpec>("unitSpec", [u]))),
    ]);
    return {
      buildings: bs.map((s) => ({
        baseCost: toRes3(s.baseCost),
        baseTime: Number(s.baseTime),
        maxLevel: Number(s.maxLevel),
        baseOutput: Number(s.baseOutput),
      })),
      units: us.map((s) => ({
        cost: toRes3(s.cost),
        trainTime: Number(s.trainTime),
        barracksLevel: Number(s.barracksLevel),
        housing: Number(s.housing),
        attack: Number(s.attack),
        hitpoints: Number(s.hitpoints),
      })),
    };
  }

  async findMyColony(): Promise<string | null> {
    // MVP lookup via events; the Phase 3 indexer replaces this.
    const logs = await this.pub.getContractEvents({
      address: this.d.ColonyCore,
      abi: ColonyCoreAbi,
      eventName: "ColonyFounded",
      args: { founder: this.address },
      fromBlock: 0n,
    });
    const last = logs.at(-1);
    if (!last?.args.colonyId) return null;
    const id = last.args.colonyId;
    const owner = await this.pub.readContract({
      address: this.d.ColonyNFT,
      abi: ColonyNFTAbi,
      functionName: "ownerOf",
      args: [id],
    });
    return owner.toLowerCase() === this.address.toLowerCase() ? id.toString() : null;
  }

  async loadColony(id: string): Promise<ColonySnapshot> {
    const cid = BigInt(id);
    const [block, view, balances, econ, army, queue, trophies, shieldUntil] = await Promise.all([
      this.pub.getBlock(),
      this.pub.readContract({ address: this.d.ColonyCore, abi: ColonyCoreAbi, functionName: "getColony", args: [cid] }),
      this.pub.readContract({ address: this.d.ResourceLedger, abi: ResourceLedgerAbi, functionName: "balancesOf", args: [cid] }),
      this.pub.readContract({ address: this.d.ResourceLedger, abi: ResourceLedgerAbi, functionName: "economyOf", args: [cid] }),
      this.pub.readContract({ address: this.d.Barracks, abi: BarracksAbi, functionName: "armyOf", args: [cid] }),
      this.pub.readContract({ address: this.d.Barracks, abi: BarracksAbi, functionName: "queueOf", args: [cid] }),
      this.pub.readContract({ address: this.d.BattleEngine, abi: BattleEngineAbi, functionName: "trophies", args: [cid] }),
      this.pub.readContract({ address: this.d.BattleEngine, abi: BattleEngineAbi, functionName: "shieldOf", args: [cid] }),
    ]);
    const t = Number(block.timestamp);
    const [qUnit, qRemaining, qFinishesAt] = queue;
    return {
      id,
      name: view.name,
      owner: view.owner,
      levels: view.levels.map(Number),
      upgrading: view.upgrading,
      upgradeTarget: view.upgradeTarget as Building,
      upgradeEndsAt: Number(view.upgradeEndsAt),
      ledger: { stored: toRes3(balances), rate: toRes3(econ[0]), cap: toRes3(econ[1]), lastUpdate: t },
      army: army.map(Number),
      queue: qRemaining > 0 ? { unit: qUnit as Unit, remaining: Number(qRemaining), finishesAt: Number(qFinishesAt) } : null,
      snapshotTime: t,
      trophies: Number(trophies),
      shieldUntil: Number(shieldUntil),
    };
  }

  async foundColony(name: string): Promise<string> {
    const receipt = await this.write("ColonyCore", this.d.ColonyCore, ColonyCoreAbi, "foundColony", [name]);
    const [ev] = parseEventLogs({ abi: ColonyCoreAbi, logs: receipt.logs, eventName: "ColonyFounded" });
    return ev.args.colonyId.toString();
  }

  async startUpgrade(id: string, building: Building) {
    await this.write("ColonyCore", this.d.ColonyCore, ColonyCoreAbi, "startUpgrade", [BigInt(id), building]);
  }

  async train(id: string, unit: Unit, count: number) {
    await this.write("Barracks", this.d.Barracks, BarracksAbi, "train", [BigInt(id), unit, count]);
  }

  // ------------------------------------------------------------------ raids

  /** Every colony ever founded (MVP: from events; an indexer replaces this at scale). */
  private async allColonyIds(): Promise<bigint[]> {
    const logs = await this.pub.getContractEvents({
      address: this.d.ColonyCore,
      abi: ColonyCoreAbi,
      eventName: "ColonyFounded",
      fromBlock: 0n,
    });
    return logs.map((l) => l.args.colonyId).filter((x): x is bigint => x !== undefined);
  }

  private async summaries(ids: bigint[]): Promise<ColonySummary[]> {
    if (ids.length === 0) return [];
    const rows = await this.pub.readContract({
      address: this.d.BattleEngine,
      abi: BattleEngineAbi,
      functionName: "summaries",
      args: [ids],
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      name: r.name,
      owner: r.owner,
      trophies: Number(r.trophies),
      shieldUntil: Number(r.shieldUntil),
      townHall: Number(r.townHall),
      inBattle: r.inBattle,
    }));
  }

  async listTargets(myId: string): Promise<TargetInfo[]> {
    const ids = (await this.allColonyIds()).filter((id) => id.toString() !== myId);
    const [sums, loot] = await Promise.all([
      this.summaries(ids),
      Promise.all(
        ids.map((id) =>
          this.pub.readContract({ address: this.d.BattleEngine, abi: BattleEngineAbi, functionName: "lootable", args: [id] }),
        ),
      ),
    ]);
    return sums
      .map((s, i) => ({ ...s, lootable: loot[i].map(Number) }))
      .filter((s) => s.owner.toLowerCase() !== this.address.toLowerCase());
  }

  async scout(targetId: string): Promise<ScoutReport> {
    const id = BigInt(targetId);
    const [levels, garrison] = await Promise.all([
      this.pub.readContract({ address: this.d.ColonyCore, abi: ColonyCoreAbi, functionName: "levelsOf", args: [id] }),
      this.pub.readContract({ address: this.d.Barracks, abi: BarracksAbi, functionName: "armyOf", args: [id] }),
    ]);
    return { levels: levels.map(Number), garrison: garrison.map(Number) };
  }

  async attack(myId: string, targetId: string, sent: number[]): Promise<BattleRecord> {
    const receipt = await this.write("BattleEngine", this.d.BattleEngine, BattleEngineAbi, "attack", [BigInt(myId), BigInt(targetId), sent]);
    const [ev] = parseEventLogs({ abi: BattleEngineAbi, logs: receipt.logs, eventName: "BattleStarted" });
    return this.loadBattle(ev.args.battleId);
  }

  async leaderboard(): Promise<ColonySummary[]> {
    const sums = await this.summaries(await this.allColonyIds());
    return sums.sort((a, b) => b.trophies - a.trophies);
  }

  async battleLog(myId: string): Promise<BattleRecord[]> {
    const id = BigInt(myId);
    const base = { address: this.d.BattleEngine, abi: BattleEngineAbi, eventName: "BattleResolved" as const, fromBlock: 0n };
    const [asAttacker, asDefender] = await Promise.all([
      this.pub.getContractEvents({ ...base, args: { attackerId: id } }),
      this.pub.getContractEvents({ ...base, args: { defenderId: id } }),
    ]);
    const ids = [...new Set([...asAttacker, ...asDefender].map((l) => l.args.battleId!))]
      .sort((a, b) => (a > b ? -1 : 1))
      .slice(0, 25);
    return Promise.all(ids.map((b) => this.loadBattle(b)));
  }

  private async loadBattle(battleId: bigint): Promise<BattleRecord> {
    const b = await this.pub.readContract({
      address: this.d.BattleEngine,
      abi: BattleEngineAbi,
      functionName: "getBattle",
      args: [battleId],
    });
    if (Number(b.status) !== 2) throw new Error("This battle is still waiting for its random seed. Check back in a moment.");
    const [att, def] = await this.summaries([b.attackerId, b.defenderId]);
    return {
      id: battleId.toString(),
      attackerId: b.attackerId.toString(),
      defenderId: b.defenderId.toString(),
      attackerName: att.name,
      defenderName: def.name,
      sent: b.sent.map(Number),
      garrison: b.garrison.map(Number),
      defenderLevels: b.defenderLevels.map(Number),
      seed: b.seed,
      repeat: b.repeat,
      attackerLosses: b.attackerLosses.map(Number),
      defenderLosses: b.defenderLosses.map(Number),
      loot: b.loot.map(Number),
      destructionBps: Number(b.destructionBps),
      stars: Number(b.stars),
      attackerTrophyDelta: Number(b.attackerTrophyDelta),
      defenderTrophyDelta: Number(b.defenderTrophyDelta),
      time: Number(b.startedAt),
    };
  }

  // ------------------------------------------------------------------ economy (Vyper contracts)

  private economy() {
    const { Gems, Cosmetics, Shop } = this.d;
    if (!Gems || !Cosmetics || !Shop) throw new Error("This deployment has no shop. Redeploy with the Phase 4 script.");
    return { Gems, Cosmetics, Shop };
  }

  async wallet(colonyId: string | null): Promise<WalletState> {
    const { Gems, Cosmetics, Shop } = this.economy();
    const ids = COSMETICS.map((c) => BigInt(c.id));
    const [gems, balances, appearance] = await Promise.all([
      this.pub.readContract({ address: Gems, abi: GemsAbi, functionName: "balanceOf", args: [this.address] }),
      this.pub.readContract({
        address: Cosmetics,
        abi: CosmeticsAbi,
        functionName: "balanceOfBatch",
        args: [ids.map(() => this.address), ids],
      }),
      colonyId
        ? this.pub.readContract({ address: Shop, abi: ShopAbi, functionName: "appearance", args: [BigInt(colonyId)] })
        : Promise.resolve([0n, 0n, 0n, 0n] as const),
    ]);
    return {
      gems: Number(gems),
      owned: COSMETICS.filter((_, i) => balances[i] > 0n).map((c) => c.id),
      appearance: appearance.map(Number),
    };
  }

  async shopCatalog(): Promise<ShopCatalog> {
    const { Shop } = this.economy();
    const [items, gpm] = await Promise.all([
      this.pub.readContract({ address: Shop, abi: ShopAbi, functionName: "catalog" }),
      this.pub.readContract({ address: Shop, abi: ShopAbi, functionName: "gems_per_minute" }),
    ]);
    return {
      gemsPerMinute: Number(gpm),
      items: items.map((i) => ({
        id: Number(i.id),
        price: Number(i.price),
        slot: Number(i.slot),
        maxSupply: Number(i.max_supply),
        sold: Number(i.sold),
        active: i.active,
      })),
    };
  }

  /** Gems are minted by the payment server after payment; the browser never holds the minter key. */
  async buyGems(packId: string): Promise<string | null> {
    let res: Response;
    try {
      res = await fetch(`${PAYMENT_SERVER}/api/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: this.address, pack: packId, returnUrl: location.origin + location.pathname }),
      });
    } catch {
      throw new Error(`Can't reach the payment server at ${PAYMENT_SERVER}. Start it with "npm run dev" in server/.`);
    }
    const body = (await res.json().catch(() => ({}))) as { url?: string; credited?: number; error?: string };
    if (!res.ok) throw new Error(body.error ?? `Payment server error (${res.status})`);
    return body.url ?? null;
  }

  async buyItem(itemId: number) {
    await this.write("Shop", this.economy().Shop, ShopAbi, "buy", [BigInt(itemId)]);
  }

  async speedUpUpgrade(colonyId: string) {
    await this.write("Shop", this.economy().Shop, ShopAbi, "speed_up_upgrade", [BigInt(colonyId)]);
  }

  async speedUpTraining(colonyId: string) {
    await this.write("Shop", this.economy().Shop, ShopAbi, "speed_up_training", [BigInt(colonyId)]);
  }

  async equip(colonyId: string, itemId: number) {
    await this.write("Shop", this.economy().Shop, ShopAbi, "equip", [BigInt(colonyId), BigInt(itemId)]);
  }

  async unequip(colonyId: string, slot: number) {
    await this.write("Shop", this.economy().Shop, ShopAbi, "unequip", [BigInt(colonyId), slot]);
  }

  private write(contract: GameContract, address: Address, abi: Abi, functionName: string, args: readonly unknown[]) {
    return this.sender.send(contract, address, abi, functionName, args);
  }
}

function toGameError(e: unknown): unknown {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      // Vyper contracts revert with strings ("Shop: sold out"); they map to friendly messages like custom errors.
      if (revert.reason) return new GameError(revert.reason);
      if (revert.data?.errorName) return new GameError(revert.data.errorName, revert.data.args ?? []);
    }
  }
  return e;
}
