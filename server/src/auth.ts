import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";

// ------------------------------------------------------------------ password hashing (scrypt, no native deps)

const SCRYPT_N = 16384;
const KEYLEN = 32;

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(password, salt, KEYLEN, { N: SCRYPT_N }, (err, key) => (err ? reject(err) : resolve(key))));

/** Returns "scrypt$N$saltHex$hashHex". Self-describing so params can change later without breaking old hashes. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `scrypt$${SCRYPT_N}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[2], "hex");
  const expected = Buffer.from(parts[3], "hex");
  const actual = await new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, expected.length, { N: Number(parts[1]) }, (err, key) => (err ? reject(err) : resolve(key))),
  );
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ------------------------------------------------------------------ tokens

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("hex");
export const newId = () => randomUUID();
/** A short code for email verification (dev UX; a link would carry the long token in production). */
export const sixDigitCode = () => String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");

// ------------------------------------------------------------------ validation

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const RESERVED = new Set(["admin", "root", "system", "empire", "empirewars", "support", "moderator", "null", "undefined"]);

export function validateEmail(email: unknown): string | null {
  if (typeof email !== "string" || email.length > 254 || !EMAIL_RE.test(email)) return "Enter a valid email address.";
  return null;
}

export function validateUsername(username: unknown): string | null {
  if (typeof username !== "string" || !USERNAME_RE.test(username)) return "Username must be 3–20 letters, numbers or underscores.";
  if (RESERVED.has(username.toLowerCase())) return "That username isn't available.";
  return null;
}

export function validatePassword(password: unknown): string | null {
  if (typeof password !== "string" || password.length < 8) return "Password must be at least 8 characters.";
  if (password.length > 200) return "Password is too long.";
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return "Password must contain at least one letter and one number.";
  return null;
}

// ------------------------------------------------------------------ rate limiter (in-memory sliding window)

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Records an attempt; returns true if it is allowed, false if the key is over its limit. */
  take(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  reset(key?: string) {
    if (key === undefined) this.hits.clear();
    else this.hits.delete(key);
  }
}
