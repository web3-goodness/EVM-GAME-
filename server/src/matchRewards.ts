// 1v1 match rewards and penalties (Champion Duel and live Modern Warfare).
//
// The server runs every match, so only the server decides who won. When a match is COMPLETE it records one
// settlement row (the match id is its primary key, so a match can never be paid twice), and a worker sends it to the
// MatchRewards contract, which also refuses a second settlement of the same match id and caps every amount.
//
// Fairness rules (all here, in one place):
// - draws, both players leaving, a server shutdown: nothing changes hands;
// - a player who leaves, or stays disconnected past the grace period, loses (it counts as surrendering), but only
//   once the match has been fought for a minimum time; an early walkover pays and costs nothing;
// - the loser never goes below zero, and can only lose gems they previously won in matches, never bought ones;
// - repeat matches between the same two players, and too many rewarded wins in a day, stop paying out.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  keccak256,
  parseAbiItem,
  parseEventLogs,
  toHex,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { MatchMode, Res3, Settlement, SettlementActual, Store, User } from "./store.ts";

/** The reward rules. Override any part with MATCH_REWARDS_JSON (same shape). The contract caps bound them all. */
export interface MatchRewardRules {
  /** [gold, food, iron] and gems the winner gains. Duel winners already earn gems from DUEL_REWARDS, so duelGems is extra. */
  win: { resources: Res3; gems: number; duelGems: number };
  /** [gold, food, iron] and gems the loser gives up (limited to what they hold / gems won in matches) */
  loss: { resources: Res3; gems: number };
  /** a match must have been fought this long for a surrender or disconnect to count */
  minSeconds: Record<MatchMode, number>;
  /** rewarded wins per player per day */
  dailyWins: number;
  /** rewarded matches between the same two players per day (stops win trading between friends) */
  pairDailyLimit: number;
}

export const DEFAULT_MATCH_REWARDS: MatchRewardRules = {
  win: { resources: [60, 60, 40], gems: 10, duelGems: 0 },
  loss: { resources: [30, 30, 20], gems: 5 },
  minSeconds: { duel: 20, war: 45 },
  dailyWins: 10,
  pairDailyLimit: 3,
};

export function matchRewardRules(env: NodeJS.ProcessEnv): MatchRewardRules {
  if (!env.MATCH_REWARDS_JSON) return DEFAULT_MATCH_REWARDS;
  const o = JSON.parse(env.MATCH_REWARDS_JSON) as Partial<MatchRewardRules>;
  return {
    ...DEFAULT_MATCH_REWARDS,
    ...o,
    win: { ...DEFAULT_MATCH_REWARDS.win, ...o.win },
    loss: { ...DEFAULT_MATCH_REWARDS.loss, ...o.loss },
    minSeconds: { ...DEFAULT_MATCH_REWARDS.minSeconds, ...o.minSeconds },
  };
}

/** What a finished match means for the stakes. */
export interface MatchEnd {
  mode: MatchMode;
  matchId: string;
  users: [User, User];
  /** -1: draw / no result */
  winner: 0 | 1 | -1;
  /** true when the result came from a surrender, a leave or a disconnect rather than playing it out */
  walkover: boolean;
  /** seconds of match played */
  fought: number;
  /** false when the match never finished (both left, the server closed) */
  complete: boolean;
}

import type { StakeNotice, StakeSettled } from "../../web/src/game/stakes.ts";
export type { StakeNotice, StakeSettled };

const DAY = 24 * 60 * 60 * 1000;
const ZERO: Res3 = [0, 0, 0];

/** Decides, records (once) and returns what each seat stands to gain or lose. Pure server-side: nothing the clients send. */
export function decideStakes(store: Store, rules: MatchRewardRules, end: MatchEnd, now = Date.now(), enabled = true): [StakeNotice, StakeNotice] {
  const none = (outcome: StakeNotice["outcome"], note: string | null): StakeNotice => ({ status: "none", outcome, resources: ZERO, gems: 0, note });
  if (!end.complete) return [none("draw", "The match didn't finish: no resources change hands."), none("draw", "The match didn't finish: no resources change hands.")];
  if (end.winner === -1) return [none("draw", "A draw: no resources change hands."), none("draw", "A draw: no resources change hands.")];
  const w = end.winner;
  const l = (1 - w) as 0 | 1;
  if (!enabled) {
    const note = "Blockchain match rewards are unavailable on this hosted test server.";
    const notices: [StakeNotice, StakeNotice] = [none("loss", note), none("loss", note)];
    notices[w] = none("win", note);
    return notices;
  }
  const notice: [StakeNotice, StakeNotice] = [none("loss", null), none("loss", null)];
  notice[w] = none("win", null);
  if (end.walkover && end.fought < rules.minSeconds[end.mode]) {
    notice[w].note = "Your rival left early: no resources for a walkover.";
    notice[l].note = "You left early: nothing lost, but it still counts as a loss.";
    return notice;
  }
  const [winner, loser] = [end.users[w], end.users[l]];
  if (store.settlementPairCountSince(winner.id, loser.id, now - DAY) >= rules.pairDailyLimit) {
    notice[w].note = notice[l].note = "You've played this rival a lot today: no resources change hands until tomorrow.";
    return notice;
  }
  if (store.settlementWinsSince(winner.id, now - DAY) >= rules.dailyWins) {
    notice[w].note = `Daily reward limit reached (${rules.dailyWins} wins).`;
    notice[l].note = "Your rival has reached their daily reward limit: nothing lost.";
    return notice;
  }
  const winGems = end.mode === "duel" ? rules.win.duelGems : rules.win.gems;
  const lossGems = Math.min(rules.loss.gems, store.matchGemsAtStake(loser.id));
  const recorded = store.createSettlement(
    { matchId: end.matchId, mode: end.mode, winnerId: winner.id, loserId: loser.id, win: rules.win.resources, winGems, loss: rules.loss.resources, lossGems },
    now,
  );
  if (!recorded) return notice; // already settled once: never again
  notice[w] = { status: "pending", outcome: "win", resources: rules.win.resources, gems: winGems, note: null };
  notice[l] = {
    status: "pending",
    outcome: "loss",
    resources: rules.loss.resources,
    gems: lossGems,
    note: lossGems < rules.loss.gems ? "Only gems won in matches can be lost; bought gems are never at stake." : null,
  };
  return notice;
}

// ------------------------------------------------------------------ the chain side

/** Sends settlements to MatchRewards. Tests swap in a fake. */
export interface MatchSettlerChain {
  readonly settler: Address;
  /** the player's colony id, or 0n if they have none */
  colonyOf(owner: Address): Promise<bigint>;
  settle(s: Settlement, winner: Address, winnerColony: bigint, loser: Address, loserColony: bigint): Promise<SettlementActual>;
}

/** Anvil account #2: the local-only default settler (granted SETTLER_ROLE on the local chain). */
const ANVIL_KEY_2: Hex = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const LOCAL_CHAIN_ID = 31337;
const here = path.dirname(fileURLToPath(import.meta.url));
export const settlementIdOf = (mode: MatchMode, matchId: string): Hex => keccak256(toHex(`empire-wars:match:${mode}:${matchId}`));

export async function createMatchSettlerChain(env: NodeJS.ProcessEnv): Promise<MatchSettlerChain> {
  const rpcUrl = env.RPC_URL ?? "http://127.0.0.1:8545";
  const chainId = await createPublicClient({ transport: http(rpcUrl) }).getChainId();
  const chain = defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
  let key = env.MATCH_SETTLER_PRIVATE_KEY as Hex | undefined;
  if (!key) {
    if (chainId !== LOCAL_CHAIN_ID) throw new Error("MATCH_SETTLER_PRIVATE_KEY is required on any chain other than local Anvil.");
    key = ANVIL_KEY_2;
  }
  const account = privateKeyToAccount(key);
  const file = path.resolve(here, `../../web/src/config/deployments/${chainId}.json`);
  if (!fs.existsSync(file)) throw new Error(`No deployment file for chain ${chainId}.`);
  const d = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Address | undefined>;
  if (!d.MatchRewards || !d.ColonyCore) throw new Error(`No MatchRewards in ${path.basename(file)}: deploy it first (script/DeployMatchRewards.s.sol).`);
  const abiFile = path.resolve(here, "../../contracts/out/MatchRewards.sol/MatchRewards.json");
  if (!fs.existsSync(abiFile)) throw new Error(`Missing ${abiFile}. Run "forge build" in contracts/ first.`);
  const abi = JSON.parse(fs.readFileSync(abiFile, "utf8")).abi as Abi;
  const pub = createPublicClient({ chain, transport: http(rpcUrl) });
  const wallet = createWalletClient({ chain, transport: http(rpcUrl), account });
  const role = (await pub.readContract({ address: d.MatchRewards, abi, functionName: "SETTLER_ROLE" })) as Hex;
  const ok = await pub.readContract({ address: d.MatchRewards, abi, functionName: "hasRole", args: [role, account.address] });
  if (!ok) throw new Error(`The settler key ${account.address} does not hold SETTLER_ROLE on MatchRewards.`);
  const founded = parseAbiItem("event ColonyFounded(uint256 indexed colonyId, address indexed founder, string name)");
  const fromBlock = env.DEPLOY_BLOCK ? BigInt(env.DEPLOY_BLOCK) : 0n;
  const colonyAbi = [parseAbiItem("function ownerOf(uint256 id) view returns (address)")];
  const colonyNft = d.ColonyNFT!;
  const settledEvent = parseAbiItem(
    "event MatchSettled(bytes32 indexed matchId, address indexed winner, address indexed loser, uint256[3] wonResources, uint256[3] lostResources, uint256 wonGems, uint256 lostGems)",
  );

  return {
    settler: account.address,
    async colonyOf(owner) {
      const logs = await pub.getLogs({ address: d.ColonyCore!, event: founded, args: { founder: owner }, fromBlock });
      for (const l of logs.reverse()) {
        const id = l.args.colonyId!;
        const now = await pub.readContract({ address: colonyNft, abi: colonyAbi, functionName: "ownerOf", args: [id] }).catch(() => null);
        if (now && (now as Address).toLowerCase() === owner.toLowerCase()) return id;
      }
      return 0n;
    },
    async settle(s, winner, winnerColony, loser, loserColony) {
      const big = (r: Res3) => r.map(BigInt) as [bigint, bigint, bigint];
      const result = {
        matchId: settlementIdOf(s.mode, s.matchId),
        winner,
        winnerColony,
        loser,
        loserColony,
        winResources: big(s.win),
        lossResources: big(s.loss),
        winGems: BigInt(s.winGems),
        lossGems: BigInt(s.lossGems),
      };
      type Ev = { args: { wonResources: bigint[]; lostResources: bigint[]; wonGems: bigint; lostGems: bigint }; transactionHash: Hex };
      let ev: Ev | undefined;
      let hash: Hex;
      const settled = await pub.readContract({ address: d.MatchRewards!, abi, functionName: "settled", args: [result.matchId] });
      if (settled) {
        // settled before (e.g. the server stopped before saving): read back what happened instead of paying twice
        const logs = await pub.getLogs({ address: d.MatchRewards!, event: settledEvent, args: { matchId: result.matchId }, fromBlock });
        ev = logs[0] as unknown as Ev | undefined;
        if (!ev) throw new Error("settled on-chain but its event was not found");
        hash = ev.transactionHash;
      } else {
        hash = await wallet.writeContract({ address: d.MatchRewards!, abi, functionName: "settle", args: [result], chain, account });
        const receipt = await pub.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error(`settle reverted (${hash})`);
        [ev] = parseEventLogs({ abi, logs: receipt.logs, eventName: "MatchSettled" }) as unknown as Ev[];
      }
      const n = (r: bigint[]) => r.map(Number) as Res3;
      const e = ev!;
      return { won: n(e.args.wonResources), lost: n(e.args.lostResources), wonGems: Number(e.args.wonGems), lostGems: Number(e.args.lostGems), tx: hash };
    },
  };
}

/** Works through pending settlements; safe to run any number of times. `notify` tells online players the final amounts. */
export class MatchSettler {
  private busy = false;
  constructor(
    private store: Store,
    private chain: MatchSettlerChain | undefined,
    private notify: (userId: string, msg: StakeSettled) => void = () => {},
  ) {}

  async run() {
    if (!this.chain || this.busy) return;
    this.busy = true;
    try {
      for (const s of this.store.pendingSettlements()) {
        const winner = this.store.getUserById(s.winnerId);
        const loser = this.store.getUserById(s.loserId);
        if (!winner?.walletAddress || !loser?.walletAddress) {
          this.store.markSettlement(s.matchId, "failed", undefined, "a player has no wallet");
          continue;
        }
        try {
          const [wc, lc] = await Promise.all([this.chain.colonyOf(winner.walletAddress as Address), this.chain.colonyOf(loser.walletAddress as Address)]);
          const a = await this.chain.settle(s, winner.walletAddress as Address, wc, loser.walletAddress as Address, lc);
          this.store.markSettlement(s.matchId, "settled", a);
          this.notify(winner.id, { t: "settled", matchId: s.matchId, mode: s.mode, outcome: "win", resources: a.won, gems: a.wonGems });
          this.notify(loser.id, { t: "settled", matchId: s.matchId, mode: s.mode, outcome: "loss", resources: a.lost, gems: a.lostGems });
          console.log(`[rewards] ${s.mode} match ${s.matchId.slice(0, 8)} settled: won ${a.won.join("/")} +${a.wonGems} gems, lost ${a.lost.join("/")} -${a.lostGems} gems`);
        } catch (e) {
          const msg = (e as Error).message.split("\n")[0];
          // retry later (chain trouble); give up after a few attempts so one bad row can't block the queue
          this.store.markSettlement(s.matchId, s.attempts >= 4 ? "failed" : "pending", undefined, msg);
          console.warn(`[rewards] settlement ${s.matchId.slice(0, 8)} failed (attempt ${s.attempts + 1}): ${msg}`);
          if (s.attempts < 4) break;
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
