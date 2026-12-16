import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { BaseError, encodeErrorResult, encodeFunctionData, parseAbi, type Abi, type Hex } from "viem";
import { createApp } from "./app.ts";
import type { Emailer } from "./email.ts";
import { RelayError, decodeRevert, loadGameContracts, validateAction, type GameRelay } from "./relay.ts";
import { Store } from "./store.ts";
import { WalletVault } from "./wallet.ts";

// ------------------------------------------------------------------ vault

describe("wallet vault", () => {
  it("creates a wallet whose encrypted key rebuilds the same address", () => {
    const v = new WalletVault({});
    const w = v.create();
    assert.match(w.address, /^0x[0-9a-fA-F]{40}$/);
    assert.ok(w.enc.startsWith("v1:"));
    assert.ok(!w.enc.includes(w.address.slice(2))); // blob doesn't leak the key in the clear
    assert.equal(v.account(w.enc).address, w.address);
  });

  it("refuses tampered blobs and blobs from another master key", () => {
    const a = new WalletVault({ WALLET_ENCRYPTION_KEY: "11".repeat(32) });
    const b = new WalletVault({ WALLET_ENCRYPTION_KEY: "22".repeat(32) });
    const w = a.create();
    assert.throws(() => b.account(w.enc));
    const parts = w.enc.split(":");
    parts[3] = (parts[3][0] === "a" ? "b" : "a") + parts[3].slice(1);
    assert.throws(() => a.account(parts.join(":")));
  });

  it("rejects a malformed master key", () => {
    assert.throws(() => new WalletVault({ WALLET_ENCRYPTION_KEY: "not-hex" }), /64 hex/);
  });
});

// ------------------------------------------------------------------ allowlist (real ABIs from contracts/out)

describe("relay allowlist", () => {
  const { contracts: loaded } = loadGameContracts(31337);
  const contracts = loaded;
  const call = (name: string, fn: string, args: unknown[]) => encodeFunctionData({ abi: contracts[name].abi, functionName: fn, args } as never);

  it("allows game actions", () => {
    assert.equal(validateAction(contracts, "ColonyCore", call("ColonyCore", "foundColony", ["Hold"])).fn, "foundColony");
    assert.equal(validateAction(contracts, "BattleEngine", call("BattleEngine", "attack", [1n, 2n, [1, 0, 0, 0]])).fn, "attack");
    assert.equal(validateAction(contracts, "Shop", call("Shop", "buy", [3n])).fn, "buy");
  });

  it("refuses admin and money functions, even on allowed contracts", () => {
    const grant = call("ColonyCore", "grantRole", [`0x${"00".repeat(32)}`, "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"]);
    assert.throws(() => validateAction(contracts, "ColonyCore", grant), (e) => e instanceof RelayError && e.status === 403);
    const setItem = call("Shop", "set_item", [1n, 1n, 0, 0n, true]);
    assert.throws(() => validateAction(contracts, "Shop", setItem), (e) => e instanceof RelayError && e.status === 403);
  });

  it("refuses contracts outside the allowlist and garbage calldata", () => {
    const mint = encodeFunctionData({ abi: parseAbi(["function mint(address,uint256,bytes32)"]), functionName: "mint", args: ["0x70997970C51812dc3A010C7d01b50e0d17dc79C8", 1000n, `0x${"00".repeat(32)}`] });
    assert.throws(() => validateAction(contracts, "Gems", mint), (e) => e instanceof RelayError && e.status === 403);
    assert.throws(() => validateAction(contracts, "ColonyCore", "0xdeadbeef"), (e) => e instanceof RelayError && e.status === 403);
    assert.throws(() => validateAction(contracts, "ColonyCore", "hello"), (e) => e instanceof RelayError && e.status === 400);
  });

  it("decodes custom errors and Vyper string reverts", () => {
    const { errorsAbi } = loadGameContracts(31337);
    const wrap = (data: Hex) => Object.assign(new BaseError("reverted"), { data });
    const custom = encodeErrorResult({ abi: errorsAbi as Abi, errorName: "TownHallTooLow", args: [2] } as never);
    const r1 = decodeRevert(wrap(custom), errorsAbi);
    assert.equal(r1.errorName, "TownHallTooLow");
    const vy = encodeErrorResult({ abi: parseAbi(["error Error(string)"]), errorName: "Error", args: ["Shop: sold out"] });
    assert.equal(decodeRevert(wrap(vy), errorsAbi).errorName, "Shop: sold out");
  });
});

// ------------------------------------------------------------------ /api/game gates (fake relay, no chain)

describe("game endpoint", () => {
  const store = new Store(":memory:");
  const codes: string[] = [];
  const emailer: Emailer = { dev: true, async sendVerification(_t, c) { codes.push(c); } };
  const sent: { contract: string; data: string }[] = [];
  const relay: GameRelay = {
    chainId: 31337,
    funder: "0x0000000000000000000000000000000000000001",
    async send(_enc, contract, data) {
      if (contract === "Boom") throw new RelayError("TownHallTooLow", 400, "TownHallTooLow", [2n]);
      sent.push({ contract, data });
      return { hash: "0x01", status: "success", logs: [] };
    },
  };
  let base = "";
  let close: () => Promise<unknown>;
  before(async () => {
    const server = createApp({ store, emailer, vault: new WalletVault({}), relay, webUrl: "http://localhost:5173" }).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((r) => server.close(r));
  });
  after(() => close());

  const post = (p: string, body: unknown, token?: string) =>
    fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

  it("requires sign-in, a verified email, and the first war before any game action", async () => {
    assert.equal((await post("/api/game/tx", { contract: "ColonyCore", data: "0x12345678" })).status, 401);
    const reg = await (await post("/api/account/register", { email: "g@e.gg", username: "Gamer", password: "letters1x" })).json();
    const t = reg.token;
    assert.equal((await post("/api/game/tx", { contract: "ColonyCore", data: "0x12345678" }, t)).status, 403); // unverified
    await post("/api/account/verify", { code: reg.devCode }, t);
    const locked = await post("/api/game/tx", { contract: "ColonyCore", data: "0x12345678" }, t);
    assert.equal(locked.status, 403);
    assert.match((await locked.json()).error, /first war/);
    await post("/api/account/intro-war", { won: true }, t);
    const ok = await post("/api/game/tx", { contract: "ColonyCore", data: "0x12345678" }, t);
    assert.equal(ok.status, 200);
    assert.equal(sent.length, 1);

    // Game errors come back with their name and JSON-safe args.
    const err = await post("/api/game/tx", { contract: "Boom", data: "0x12345678" }, t);
    assert.equal(err.status, 400);
    assert.deepEqual(await err.json(), { error: "TownHallTooLow", errorName: "TownHallTooLow", args: ["2"] });
  });
});
