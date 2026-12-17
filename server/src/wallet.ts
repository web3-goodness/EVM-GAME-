import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import type { Address, Hex } from "viem";

// Each player gets a custodial wallet. The private key is encrypted at rest with a server master key and
// never leaves the server; the browser only ever sees the public address. The key can only sign game
// actions, because the relay (relay.ts) is the sole code path that uses it and it enforces an allowlist.

const DEV_KEY_WARNING =
  "WALLET_ENCRYPTION_KEY is not set — using an INSECURE built-in dev key. Set a 64-hex-char key before storing anything real.";

/** Resolves the 32-byte master key. In dev a fixed key is derived so restarts can still decrypt stored wallets. */
function masterKey(env: NodeJS.ProcessEnv): Buffer {
  const hex = env.WALLET_ENCRYPTION_KEY;
  if (hex) {
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("WALLET_ENCRYPTION_KEY must be 64 hex characters (32 bytes).");
    return Buffer.from(hex, "hex");
  }
  if (env.NODE_ENV === "production") throw new Error("WALLET_ENCRYPTION_KEY is required in production.");
  console.warn(`[wallet] ${DEV_KEY_WARNING}`);
  return createHash("sha256").update("empire-wars-dev-master-key-do-not-use-in-production").digest();
}

export interface NewWallet {
  address: Address;
  enc: string;
}

export class WalletVault {
  private key: Buffer;
  readonly dev: boolean;

  constructor(env: NodeJS.ProcessEnv) {
    this.key = masterKey(env);
    this.dev = !env.WALLET_ENCRYPTION_KEY;
  }

  /** Creates a fresh custodial wallet: a random key, returned only as its address + encrypted blob. */
  create(): NewWallet {
    const pk = generatePrivateKey();
    return { address: privateKeyToAccount(pk).address, enc: this.encrypt(pk) };
  }

  /** A viem account for signing, rebuilt from the stored blob. Kept in memory only for the duration of one action. */
  account(enc: string) {
    return privateKeyToAccount(this.decrypt(enc));
  }

  // AES-256-GCM. Format: v1:ivHex:tagHex:cipherHex
  private encrypt(plain: Hex): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return `v1:${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${enc.toString("hex")}`;
  }

  private decrypt(blob: string): Hex {
    const [v, ivHex, tagHex, dataHex] = blob.split(":");
    if (v !== "v1") throw new Error("Unknown wallet blob version");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return (decipher.update(dataHex, "hex", "utf8") + decipher.final("utf8")) as Hex;
  }
}
