import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { newId } from "./auth.ts";
import type { ShooterMapId, ShooterResult } from "../../web/src/game/shooter.ts";

export interface User {
  id: string;
  email: string;
  username: string;
  emailVerified: boolean;
  displayName: string | null;
  avatar: string | null;
  country: string | null;
  walletAddress: string | null;
  introWars: number;
  wins: number;
  losses: number;
  colonyUnlocked: boolean;
  createdAt: number;
}

/** Raw database row (snake_case columns). */
interface UserRow {
  id: string;
  email: string;
  username: string;
  password_hash: string;
  email_verified: number;
  display_name: string | null;
  avatar: string | null;
  country: string | null;
  wallet_address: string | null;
  intro_wars: number;
  wins: number;
  losses: number;
  colony_unlocked: number;
  created_at: number;
}

export type DuelOutcome = "win" | "loss" | "draw";

export interface DuelProfile {
  points: number;
  xp: number;
  level: number;
  wins: number;
  losses: number;
  draws: number;
  gemsEarned: number;
  /** matches left or given up in the last day */
  leaves: number;
}

/** The hidden side of a duel profile: never sent to players. */
export interface DuelRating {
  mmr: number;
  peak: number;
  games: number;
  /** current run: +n wins in a row, -n losses in a row */
  streak: number;
}

interface DuelProfileRow {
  user_id: string;
  points: number;
  xp: number;
  wins: number;
  losses: number;
  draws: number;
  gems_earned: number;
  mmr: number;
  peak: number;
  games: number;
  streak: number;
}

/** Champion level from duel XP: 100 XP for level 2, then a little more for each level. */
export const levelOfXp = (xp: number) => Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;

const toDuelProfile = (r: DuelProfileRow, leaves: number): DuelProfile => ({
  points: r.points,
  xp: r.xp,
  level: levelOfXp(r.xp),
  wins: r.wins,
  losses: r.losses,
  draws: r.draws,
  gemsEarned: r.gems_earned,
  leaves,
});

export interface DuelMatchRecord {
  id: string;
  a: string;
  b: string;
  winner: string | null;
  reason: string;
  ticks: number;
  aHp: number;
  bHp: number;
  startedAt: number;
  endedAt: number;
}

export interface DuelRewardRecord {
  userId: string;
  outcome: DuelOutcome;
  points: number;
  xp: number;
  gems: number;
  note: string | null;
  /** new hidden rating after this match (omitted: unchanged) */
  mmr?: number;
}

export interface ShooterProfile {
  points: number;
  xp: number;
  level: number;
  wins: number;
  losses: number;
  draws: number;
  games: number;
}

export interface ShooterRating {
  mmr: number;
  peak: number;
  games: number;
  streak: number;
}

export interface ShooterMatchRecord {
  id: string;
  a: string;
  b: string;
  winner: string | null;
  reason: ShooterResult["reason"];
  mapId: ShooterMapId;
  killsA: number;
  killsB: number;
  ticks: number;
  startedAt: number;
  endedAt: number;
}

export interface ShooterRewardRecord {
  userId: string;
  outcome: DuelOutcome;
  points: number;
  xp: number;
  note: string | null;
  /** Hidden rating after this match. */
  mmr?: number;
}

export class TakenError extends Error {
  constructor(public readonly field: "email" | "username") {
    super(`${field} already in use`);
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  email_lower TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0,
  display_name TEXT,
  avatar TEXT,
  country TEXT,
  wallet_address TEXT,
  intro_wars INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  colony_unlocked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS duel_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  points INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  gems_earned INTEGER NOT NULL DEFAULT 0,
  mmr REAL NOT NULL DEFAULT 1000,
  peak REAL NOT NULL DEFAULT 1000,
  games INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS duel_matches (
  id TEXT PRIMARY KEY,
  a_user TEXT NOT NULL REFERENCES users(id),
  b_user TEXT NOT NULL REFERENCES users(id),
  winner TEXT,
  reason TEXT NOT NULL,
  ticks INTEGER NOT NULL,
  a_hp REAL NOT NULL,
  b_hp REAL NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS duel_matches_ended ON duel_matches(ended_at);
CREATE TABLE IF NOT EXISTS duel_rewards (
  match_id TEXT NOT NULL REFERENCES duel_matches(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  outcome TEXT NOT NULL,
  points INTEGER NOT NULL,
  xp INTEGER NOT NULL,
  gems INTEGER NOT NULL,
  gem_status TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, user_id)
);
CREATE TABLE IF NOT EXISTS shooter_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  points INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  mmr REAL NOT NULL DEFAULT 1000,
  peak REAL NOT NULL DEFAULT 1000,
  games INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS shooter_matches (
  id TEXT PRIMARY KEY,
  a_user TEXT NOT NULL REFERENCES users(id),
  b_user TEXT NOT NULL REFERENCES users(id),
  winner TEXT REFERENCES users(id),
  reason TEXT NOT NULL,
  map_id TEXT NOT NULL,
  kills_a INTEGER NOT NULL,
  kills_b INTEGER NOT NULL,
  ticks INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS shooter_matches_ended ON shooter_matches(ended_at);
CREATE TABLE IF NOT EXISTS shooter_rewards (
  match_id TEXT NOT NULL REFERENCES shooter_matches(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  outcome TEXT NOT NULL,
  points INTEGER NOT NULL,
  xp INTEGER NOT NULL,
  mmr REAL,
  note TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, user_id)
);
-- 1v1 match results that move resources and gems on-chain (MatchRewards). One row per match, ever.
CREATE TABLE IF NOT EXISTS match_settlements (
  match_id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  winner_id TEXT NOT NULL REFERENCES users(id),
  loser_id TEXT NOT NULL REFERENCES users(id),
  win_gold INTEGER NOT NULL, win_food INTEGER NOT NULL, win_iron INTEGER NOT NULL, win_gems INTEGER NOT NULL,
  loss_gold INTEGER NOT NULL, loss_food INTEGER NOT NULL, loss_iron INTEGER NOT NULL, loss_gems INTEGER NOT NULL,
  status TEXT NOT NULL,
  actual TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS match_settlements_status ON match_settlements(status);
CREATE TABLE IF NOT EXISTS email_tokens (
  code TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, code)
);
`;

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const EMAIL_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  username: r.username,
  emailVerified: r.email_verified === 1,
  displayName: r.display_name,
  avatar: r.avatar,
  country: r.country,
  walletAddress: r.wallet_address,
  introWars: r.intro_wars,
  wins: r.wins,
  losses: r.losses,
  colonyUnlocked: r.colony_unlocked === 1,
  createdAt: r.created_at,
});

/** All data access in one place so the storage engine can be swapped (e.g. for Postgres) without touching routes. */
export class Store {
  private db: DatabaseSync;

  constructor(file = ":memory:") {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    this.migrate();
  }

  /** Additive migrations for databases created before a column existed. */
  private migrate() {
    const cols = (this.db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("wallet_enc")) this.db.exec("ALTER TABLE users ADD COLUMN wallet_enc TEXT");
    const dcols = (this.db.prepare("PRAGMA table_info(duel_profiles)").all() as { name: string }[]).map((c) => c.name);
    for (const [col, def] of [["mmr", "REAL NOT NULL DEFAULT 1000"], ["peak", "REAL NOT NULL DEFAULT 1000"], ["games", "INTEGER NOT NULL DEFAULT 0"], ["streak", "INTEGER NOT NULL DEFAULT 0"]])
      if (!dcols.includes(col)) this.db.exec(`ALTER TABLE duel_profiles ADD COLUMN ${col} ${def}`);
  }

  close() {
    this.db.close();
  }

  // -------------------------------------------------------- 1v1 match settlements

  /** Records a settlement. Returns false if this match was already recorded (a match settles once, ever). */
  createSettlement(st: NewSettlement, now = Date.now()): boolean {
    const r = this.db
      .prepare(
        `INSERT OR IGNORE INTO match_settlements (match_id, mode, winner_id, loser_id, win_gold, win_food, win_iron, win_gems,
           loss_gold, loss_food, loss_iron, loss_gems, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(st.matchId, st.mode, st.winnerId, st.loserId, ...st.win, st.winGems, ...st.loss, st.lossGems, now);
    return Number(r.changes) === 1;
  }

  pendingSettlements(limit = 20): Settlement[] {
    return (this.db.prepare("SELECT * FROM match_settlements WHERE status = 'pending' ORDER BY created_at LIMIT ?").all(limit) as unknown as SettlementRow[]).map(toSettlement);
  }

  settlement(matchId: string): Settlement | undefined {
    const r = this.db.prepare("SELECT * FROM match_settlements WHERE match_id = ?").get(matchId) as unknown as SettlementRow | undefined;
    return r && toSettlement(r);
  }

  markSettlement(matchId: string, status: "settled" | "pending" | "failed", actual?: SettlementActual, error?: string, now = Date.now()) {
    this.db
      .prepare("UPDATE match_settlements SET status = ?, actual = COALESCE(?, actual), error = ?, attempts = attempts + 1, settled_at = ? WHERE match_id = ?")
      .run(status, actual ? JSON.stringify(actual) : null, error ?? null, status === "settled" ? now : null, matchId);
  }

  /** Rewarded (settled or pending) wins of a player since a time, across 1v1 modes. */
  settlementWinsSince(userId: string, since: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM match_settlements WHERE winner_id = ? AND created_at >= ?").get(userId, since) as { n: number }).n;
  }

  /** Settlements between the same two players since a time (either way round). */
  settlementPairCountSince(a: string, b: string, since: number): number {
    return (
      this.db
        .prepare(
          "SELECT COUNT(*) AS n FROM match_settlements WHERE created_at >= ? AND ((winner_id = ? AND loser_id = ?) OR (winner_id = ? AND loser_id = ?))",
        )
        .get(since, a, b, b, a) as { n: number }
    ).n;
  }

  /**
   * Gems a player has won from 1v1 matches and still has "at stake": duel gem rewards that were minted, plus gems won
   * in settlements, minus gems already lost in settlements. A loss can only ever take from this, never from gems
   * that were bought.
   */
  matchGemsAtStake(userId: string): number {
    const duel = (this.db.prepare("SELECT COALESCE(SUM(gems), 0) AS g FROM duel_rewards WHERE user_id = ? AND gem_status = 'minted'").get(userId) as { g: number }).g;
    const rows = this.db.prepare("SELECT winner_id, loser_id, actual FROM match_settlements WHERE status = 'settled' AND (winner_id = ? OR loser_id = ?)").all(userId, userId) as {
      winner_id: string;
      loser_id: string;
      actual: string | null;
    }[];
    let won = 0;
    let lost = 0;
    for (const r of rows) {
      const a = r.actual ? (JSON.parse(r.actual) as SettlementActual) : null;
      if (!a) continue;
      if (r.winner_id === userId) won += a.wonGems;
      if (r.loser_id === userId) lost += a.lostGems;
    }
    return Math.max(0, duel + won - lost);
  }

  createUser(args: { email: string; username: string; passwordHash: string; emailVerified?: boolean; now?: number }): User {
    const id = newId();
    const email = args.email.trim();
    const username = args.username.trim();
    try {
      this.db
        .prepare(
          `INSERT INTO users (id, email, email_lower, username, username_lower, password_hash, email_verified, display_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, email, email.toLowerCase(), username, username.toLowerCase(), args.passwordHash, args.emailVerified ? 1 : 0, username, args.now ?? Date.now());
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("email_lower")) throw new TakenError("email");
      if (msg.includes("username_lower")) throw new TakenError("username");
      throw e;
    }
    return this.getUserById(id)!;
  }

  private row(where: string, value: string): UserRow | undefined {
    return this.db.prepare(`SELECT * FROM users WHERE ${where} = ?`).get(value) as UserRow | undefined;
  }

  getUserById(id: string): User | undefined {
    const r = this.row("id", id);
    return r && toUser(r);
  }
  getUserByEmail(email: string): User | undefined {
    const r = this.row("email_lower", email.trim().toLowerCase());
    return r && toUser(r);
  }
  getUserByUsername(username: string): User | undefined {
    const r = this.row("username_lower", username.trim().toLowerCase());
    return r && toUser(r);
  }

  /** Password hash by login identifier (email or username). Kept off the User object so it never leaks. */
  passwordHashFor(identifier: string): { id: string; hash: string; emailVerified: boolean } | undefined {
    const id = identifier.trim().toLowerCase();
    const r = (this.row("email_lower", id) ?? this.row("username_lower", id)) as UserRow | undefined;
    return r && { id: r.id, hash: r.password_hash, emailVerified: r.email_verified === 1 };
  }

  // -------------------------------------------------------- email verification

  createEmailToken(userId: string, code: string, now = Date.now()) {
    this.db.prepare("DELETE FROM email_tokens WHERE user_id = ?").run(userId);
    this.db.prepare("INSERT INTO email_tokens (code, user_id, expires_at) VALUES (?, ?, ?)").run(code, userId, now + EMAIL_TOKEN_TTL_MS);
  }

  /** Verifies the code and marks the email verified. Returns true on success. */
  verifyEmailToken(userId: string, code: string, now = Date.now()): boolean {
    const row = this.db.prepare("SELECT expires_at FROM email_tokens WHERE user_id = ? AND code = ?").get(userId, code) as
      | { expires_at: number }
      | undefined;
    if (!row || row.expires_at < now) return false;
    this.db.prepare("DELETE FROM email_tokens WHERE user_id = ?").run(userId);
    this.db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(userId);
    return true;
  }

  markEmailVerified(userId: string) {
    this.db.prepare("DELETE FROM email_tokens WHERE user_id = ?").run(userId);
    this.db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(userId);
  }

  // -------------------------------------------------------- sessions

  createSession(userId: string, token: string, now = Date.now()) {
    this.db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(token, userId, now, now + SESSION_TTL_MS);
  }

  userForSession(token: string, now = Date.now()): User | undefined {
    const row = this.db.prepare("SELECT user_id, expires_at FROM sessions WHERE token = ?").get(token) as
      | { user_id: string; expires_at: number }
      | undefined;
    if (!row) return undefined;
    if (row.expires_at < now) {
      this.deleteSession(token);
      return undefined;
    }
    return this.getUserById(row.user_id);
  }

  deleteSession(token: string) {
    this.db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  }

  // -------------------------------------------------------- profile & progress

  updateProfile(userId: string, p: { displayName?: string; avatar?: string; country?: string | null }): User {
    const cur = this.getUserById(userId);
    if (!cur) throw new Error("No such user");
    this.db
      .prepare("UPDATE users SET display_name = ?, avatar = ?, country = ? WHERE id = ?")
      .run(p.displayName ?? cur.displayName, p.avatar ?? cur.avatar, p.country === undefined ? cur.country : p.country, userId);
    return this.getUserById(userId)!;
  }

  setWallet(userId: string, address: string): User {
    this.db.prepare("UPDATE users SET wallet_address = ? WHERE id = ?").run(address, userId);
    return this.getUserById(userId)!;
  }

  /** Stores a server-held (custodial) wallet: its public address and the encrypted key blob. */
  setCustodialWallet(userId: string, address: string, enc: string): User {
    this.db.prepare("UPDATE users SET wallet_address = ?, wallet_enc = ? WHERE id = ?").run(address, enc, userId);
    return this.getUserById(userId)!;
  }

  /** The encrypted key blob for a user's custodial wallet. Never sent to the client. */
  walletEncFor(userId: string): string | undefined {
    const r = this.db.prepare("SELECT wallet_enc FROM users WHERE id = ?").get(userId) as { wallet_enc: string | null } | undefined;
    return r?.wallet_enc ?? undefined;
  }

  // -------------------------------------------------------- champion duels (1v1)

  private duelRow(userId: string): DuelProfileRow {
    const r = this.db.prepare("SELECT * FROM duel_profiles WHERE user_id = ?").get(userId) as DuelProfileRow | undefined;
    return r ?? { user_id: userId, points: 0, xp: 0, wins: 0, losses: 0, draws: 0, gems_earned: 0, mmr: 1000, peak: 1000, games: 0, streak: 0 };
  }

  duelProfile(userId: string, now = Date.now()): DuelProfile {
    return toDuelProfile(this.duelRow(userId), this.duelLeavesSince(userId, now - 24 * 60 * 60 * 1000).n);
  }

  /** The hidden matchmaking rating. */
  duelRating(userId: string): DuelRating {
    const r = this.duelRow(userId);
    return { mmr: r.mmr, peak: r.peak, games: r.games, streak: r.streak };
  }

  /** Matches this player lost by leaving or giving up since `since`, and when the last one was. */
  duelLeavesSince(userId: string, since: number): { n: number; last: number } {
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS n, MAX(ended_at) AS last FROM duel_matches
         WHERE reason = 'forfeit' AND ended_at >= ? AND (a_user = ? OR b_user = ?) AND winner IS NOT NULL AND winner != ?`,
      )
      .get(since, userId, userId, userId) as { n: number; last: number | null };
    return { n: r.n, last: r.last ?? 0 };
  }

  /** Rewarded duel wins (that paid gems) for a player since `since`. */
  duelGemWinsSince(userId: string, since: number): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM duel_rewards WHERE user_id = ? AND outcome = 'win' AND gems > 0 AND created_at >= ?")
      .get(userId, since) as { n: number };
    return r.n;
  }

  /** Duels the same two players have finished against each other since `since`. */
  duelPairCountSince(a: string, b: string, since: number): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM duel_matches WHERE ended_at >= ? AND ((a_user = ? AND b_user = ?) OR (a_user = ? AND b_user = ?))")
      .get(since, a, b, b, a) as { n: number };
    return r.n;
  }

  /**
   * Stores a finished duel and both players' rewards in one transaction. The (match, player) primary key makes a
   * second attempt for the same match fail, so a match can never pay out twice. Returns false if already recorded.
   */
  recordDuel(m: DuelMatchRecord, rewards: DuelRewardRecord[]): boolean {
    const exists = this.db.prepare("SELECT 1 FROM duel_matches WHERE id = ?").get(m.id);
    if (exists) return false;
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("INSERT INTO duel_matches (id, a_user, b_user, winner, reason, ticks, a_hp, b_hp, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(m.id, m.a, m.b, m.winner, m.reason, m.ticks, m.aHp, m.bHp, m.startedAt, m.endedAt);
      for (const r of rewards) {
        this.db
          .prepare("INSERT INTO duel_rewards (match_id, user_id, outcome, points, xp, gems, gem_status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(m.id, r.userId, r.outcome, r.points, r.xp, r.gems, r.gems > 0 ? "pending" : "none", r.note, m.endedAt);
        this.db.prepare("INSERT OR IGNORE INTO duel_profiles (user_id) VALUES (?)").run(r.userId);
        this.db
          .prepare(
            `UPDATE duel_profiles SET points = MAX(0, points + ?), xp = xp + ?, wins = wins + ?, losses = losses + ?, draws = draws + ?
             WHERE user_id = ?`,
          )
          .run(r.points, r.xp, r.outcome === "win" ? 1 : 0, r.outcome === "loss" ? 1 : 0, r.outcome === "draw" ? 1 : 0, r.userId);
        if (r.mmr !== undefined && Number.isFinite(r.mmr)) {
          const step = r.outcome === "win" ? 1 : r.outcome === "loss" ? -1 : 0;
          this.db
            .prepare(
              `UPDATE duel_profiles SET mmr = ?, peak = MAX(peak, ?), games = games + 1,
               streak = CASE WHEN ? = 0 THEN 0 WHEN ? > 0 THEN (CASE WHEN streak > 0 THEN streak + 1 ELSE 1 END)
                             ELSE (CASE WHEN streak < 0 THEN streak - 1 ELSE -1 END) END
               WHERE user_id = ?`,
            )
            .run(r.mmr, r.mmr, step, step, r.userId);
        }
      }
      this.db.exec("COMMIT");
      return true;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Gem rewards still waiting to be minted on-chain. */
  pendingDuelGems(): { matchId: string; userId: string; gems: number; wallet: string | null }[] {
    return (
      this.db
        .prepare(
          `SELECT r.match_id, r.user_id, r.gems, u.wallet_address FROM duel_rewards r JOIN users u ON u.id = r.user_id
           WHERE r.gem_status = 'pending' ORDER BY r.created_at`,
        )
        .all() as { match_id: string; user_id: string; gems: number; wallet_address: string | null }[]
    ).map((r) => ({ matchId: r.match_id, userId: r.user_id, gems: r.gems, wallet: r.wallet_address }));
  }

  markDuelGems(matchId: string, userId: string, status: "minted" | "failed") {
    const cur = this.db.prepare("SELECT gem_status, gems FROM duel_rewards WHERE match_id = ? AND user_id = ?").get(matchId, userId) as
      | { gem_status: string; gems: number }
      | undefined;
    if (!cur || cur.gem_status === "minted") return;
    this.db.prepare("UPDATE duel_rewards SET gem_status = ? WHERE match_id = ? AND user_id = ?").run(status, matchId, userId);
    if (status === "minted") this.db.prepare("UPDATE duel_profiles SET gems_earned = gems_earned + ? WHERE user_id = ?").run(cur.gems, userId);
  }

  duelReward(matchId: string, userId: string): DuelRewardRecord & { gemStatus: string } | undefined {
    const r = this.db.prepare("SELECT * FROM duel_rewards WHERE match_id = ? AND user_id = ?").get(matchId, userId) as
      | { user_id: string; outcome: DuelOutcome; points: number; xp: number; gems: number; note: string | null; gem_status: string }
      | undefined;
    return r && { userId: r.user_id, outcome: r.outcome, points: r.points, xp: r.xp, gems: r.gems, note: r.note, gemStatus: r.gem_status };
  }

  duelLeaderboard(limit = 20): { username: string; displayName: string | null; avatar: string | null; points: number; wins: number; losses: number; xp: number }[] {
    return this.db
      .prepare(
        `SELECT u.username, u.display_name AS displayName, u.avatar, p.points, p.wins, p.losses, p.xp FROM duel_profiles p
         JOIN users u ON u.id = p.user_id ORDER BY p.points DESC, p.wins DESC LIMIT ?`,
      )
      .all(limit) as never;
  }

  shooterProfile(userId: string): ShooterProfile {
    const r = this.db.prepare("SELECT points, xp, wins, losses, draws, games FROM shooter_profiles WHERE user_id = ?").get(userId) as
      | { points: number; xp: number; wins: number; losses: number; draws: number; games: number }
      | undefined;
    const p = r ?? { points: 0, xp: 0, wins: 0, losses: 0, draws: 0, games: 0 };
    return { ...p, level: levelOfXp(p.xp) };
  }

  shooterRating(userId: string): ShooterRating {
    const r = this.db.prepare("SELECT mmr, peak, games, streak FROM shooter_profiles WHERE user_id = ?").get(userId) as ShooterRating | undefined;
    return r ?? { mmr: 1000, peak: 1000, games: 0, streak: 0 };
  }

  shooterPairCountSince(a: string, b: string, since: number): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM shooter_matches WHERE ended_at >= ? AND ((a_user = ? AND b_user = ?) OR (a_user = ? AND b_user = ?))")
      .get(since, a, b, b, a) as { n: number };
    return r.n;
  }

  /** Stores a server-decided shooter result and both progression awards atomically, once per match. */
  recordShooterMatch(m: ShooterMatchRecord, rewards: ShooterRewardRecord[]): boolean {
    if (!m.id || m.a === m.b || (m.winner !== null && m.winner !== m.a && m.winner !== m.b))
      throw new Error("Invalid shooter match participants or winner.");
    if (
      m.reason === "cancelled" ||
      !m.mapId ||
      !Number.isInteger(m.killsA) ||
      !Number.isInteger(m.killsB) ||
      m.killsA < 0 ||
      m.killsB < 0 ||
      !Number.isInteger(m.ticks) ||
      m.ticks < 0 ||
      !Number.isFinite(m.startedAt) ||
      !Number.isFinite(m.endedAt) ||
      m.endedAt < m.startedAt
    )
      throw new Error("Invalid completed shooter match.");
    if ((m.reason === "surrender" || m.reason === "disconnect") && m.winner === null)
      throw new Error("A forfeit or disconnect must have a server-decided winner.");
    if (m.reason === "score" || m.reason === "time") {
      const expectedWinner = m.killsA === m.killsB ? null : m.killsA > m.killsB ? m.a : m.b;
      if (m.winner !== expectedWinner) throw new Error("Shooter winner does not match the final server score.");
    }
    if (rewards.length !== 2 || new Set(rewards.map((r) => r.userId)).size !== 2)
      throw new Error("A shooter result must contain one reward per player.");
    for (const reward of rewards) {
      const expected = m.winner === null ? "draw" : m.winner === reward.userId ? "win" : "loss";
      if (![m.a, m.b].includes(reward.userId) || reward.outcome !== expected || !Number.isInteger(reward.points) || !Number.isInteger(reward.xp) || reward.xp < 0)
        throw new Error("Invalid shooter match reward.");
      if (reward.mmr !== undefined && !Number.isFinite(reward.mmr)) throw new Error("Invalid shooter rating.");
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (this.db.prepare("SELECT 1 FROM shooter_matches WHERE id = ?").get(m.id)) {
        this.db.exec("ROLLBACK");
        return false;
      }
      this.db
        .prepare(
          "INSERT INTO shooter_matches (id, a_user, b_user, winner, reason, map_id, kills_a, kills_b, ticks, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(m.id, m.a, m.b, m.winner, m.reason, m.mapId, m.killsA, m.killsB, m.ticks, m.startedAt, m.endedAt);
      for (const reward of rewards) {
        this.db
          .prepare("INSERT INTO shooter_rewards (match_id, user_id, outcome, points, xp, mmr, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(m.id, reward.userId, reward.outcome, reward.points, reward.xp, reward.mmr ?? null, reward.note, m.endedAt);
        this.db.prepare("INSERT OR IGNORE INTO shooter_profiles (user_id) VALUES (?)").run(reward.userId);
        this.db
          .prepare(
            `UPDATE shooter_profiles SET points = MAX(0, points + ?), xp = xp + ?,
             wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE user_id = ?`,
          )
          .run(
            reward.points,
            reward.xp,
            reward.outcome === "win" ? 1 : 0,
            reward.outcome === "loss" ? 1 : 0,
            reward.outcome === "draw" ? 1 : 0,
            reward.userId,
          );
        if (reward.mmr !== undefined) {
          const step = reward.outcome === "win" ? 1 : reward.outcome === "loss" ? -1 : 0;
          this.db
            .prepare(
              `UPDATE shooter_profiles SET mmr = ?, peak = MAX(peak, ?), games = games + 1,
               streak = CASE WHEN ? = 0 THEN 0 WHEN ? > 0 THEN (CASE WHEN streak > 0 THEN streak + 1 ELSE 1 END)
                             ELSE (CASE WHEN streak < 0 THEN streak - 1 ELSE -1 END) END
               WHERE user_id = ?`,
            )
            .run(reward.mmr, reward.mmr, step, step, reward.userId);
        }
      }
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  shooterReward(matchId: string, userId: string): ShooterRewardRecord | undefined {
    const r = this.db
      .prepare("SELECT user_id, outcome, points, xp, note FROM shooter_rewards WHERE match_id = ? AND user_id = ?")
      .get(matchId, userId) as
      | { user_id: string; outcome: DuelOutcome; points: number; xp: number; note: string | null }
      | undefined;
    return r && { userId: r.user_id, outcome: r.outcome, points: r.points, xp: r.xp, note: r.note };
  }

  shooterMatchHistory(userId: string, limit = 20) {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    return this.db
      .prepare(
        `SELECT m.id, m.map_id AS mapId, m.reason, r.outcome, r.points, r.xp, r.note, m.ended_at AS endedAt,
                CASE WHEN m.a_user = ? THEN m.kills_a ELSE m.kills_b END AS yourKills,
                CASE WHEN m.a_user = ? THEN m.kills_b ELSE m.kills_a END AS opponentKills,
                u.username AS opponent
         FROM shooter_rewards r
         JOIN shooter_matches m ON m.id = r.match_id
         JOIN users u ON u.id = CASE WHEN m.a_user = ? THEN m.b_user ELSE m.a_user END
         WHERE r.user_id = ? ORDER BY m.ended_at DESC LIMIT ?`,
      )
      .all(userId, userId, userId, userId, safeLimit) as {
      id: string;
      mapId: ShooterMapId;
      reason: ShooterResult["reason"];
      outcome: DuelOutcome;
      points: number;
      xp: number;
      note: string | null;
      endedAt: number;
      yourKills: number;
      opponentKills: number;
      opponent: string;
    }[];
  }

  /** Records an intro-war result; unlocks colony creation after the first one (win or loss). */
  recordIntroWar(userId: string, won: boolean): User {
    this.db
      .prepare(`UPDATE users SET intro_wars = intro_wars + 1, wins = wins + ?, losses = losses + ?, colony_unlocked = 1 WHERE id = ?`)
      .run(won ? 1 : 0, won ? 0 : 1, userId);
    return this.getUserById(userId)!;
  }
}

// ------------------------------------------------------------------ match settlements

export type MatchMode = "duel" | "war";
/** [gold, food, iron] */
export type Res3 = [number, number, number];

export interface NewSettlement {
  matchId: string;
  mode: MatchMode;
  winnerId: string;
  loserId: string;
  win: Res3;
  winGems: number;
  loss: Res3;
  lossGems: number;
}

/** What actually moved on-chain (losses are limited by what the loser held, gains by the winner's storage). */
export interface SettlementActual {
  won: Res3;
  lost: Res3;
  wonGems: number;
  lostGems: number;
  tx: string;
}

export interface Settlement extends NewSettlement {
  status: "pending" | "settled" | "failed";
  actual: SettlementActual | null;
  attempts: number;
  error: string | null;
  createdAt: number;
}

interface SettlementRow {
  match_id: string;
  mode: MatchMode;
  winner_id: string;
  loser_id: string;
  win_gold: number;
  win_food: number;
  win_iron: number;
  win_gems: number;
  loss_gold: number;
  loss_food: number;
  loss_iron: number;
  loss_gems: number;
  status: Settlement["status"];
  actual: string | null;
  attempts: number;
  error: string | null;
  created_at: number;
}

const toSettlement = (r: SettlementRow): Settlement => ({
  matchId: r.match_id,
  mode: r.mode,
  winnerId: r.winner_id,
  loserId: r.loser_id,
  win: [r.win_gold, r.win_food, r.win_iron],
  winGems: r.win_gems,
  loss: [r.loss_gold, r.loss_food, r.loss_iron],
  lossGems: r.loss_gems,
  status: r.status,
  actual: r.actual ? (JSON.parse(r.actual) as SettlementActual) : null,
  attempts: r.attempts,
  error: r.error,
  createdAt: r.created_at,
});
