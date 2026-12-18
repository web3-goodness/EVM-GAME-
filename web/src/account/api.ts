// Talks to the Empire Wars account server (server/). Auth uses a Bearer session token kept in localStorage.
import { PAYMENT_SERVER } from "../config/deployments";

export const SERVER = PAYMENT_SERVER;
const TOKEN_KEY = "empire-wars:token";

export interface AccountUser {
  id: string;
  email: string;
  username: string;
  emailVerified: boolean;
  displayName: string | null;
  avatar: string | null;
  country: string | null;
  walletAddress: string | null;
  stats: { introWars: number; wins: number; losses: number };
  colonyUnlocked: boolean;
}

export interface ServerHealth {
  hostedTestMode: boolean;
  gemPurchasesAvailable: boolean;
  gemRewardsAvailable: boolean;
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export const profileComplete = (u: AccountUser) => Boolean(u.displayName && u.avatar);

/** Thrown with the server's human-readable message, so screens can show it directly. */
export class ApiError extends Error {}

async function request<T>(path: string, opts: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.auth !== false) {
    const token = getToken();
    if (token) headers.authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${SERVER}${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  } catch {
    throw new ApiError(`Can't reach the game server at ${SERVER}. Is it running? (cd server && npm run dev)`);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError((data.error as string) ?? `Server error (${res.status})`);
  return data as T;
}

interface AuthResult {
  token: string;
  user: AccountUser;
  devCode?: string;
}

export const api = {
  health(): Promise<ServerHealth> {
    return request<ServerHealth>("/api/health", { auth: false });
  },

  async me(): Promise<AccountUser | null> {
    if (!getToken()) return null;
    try {
      return (await request<{ user: AccountUser }>("/api/account/me")).user;
    } catch (e) {
      if (e instanceof ApiError) {
        setToken(null); // stale/expired token
        return null;
      }
      throw e;
    }
  },

  async register(email: string, username: string, password: string): Promise<{ user: AccountUser; devCode?: string }> {
    const r = await request<AuthResult>("/api/account/register", { method: "POST", body: { email, username, password }, auth: false });
    setToken(r.token);
    return { user: r.user, devCode: r.devCode };
  },

  async login(identifier: string, password: string): Promise<AccountUser> {
    const r = await request<AuthResult>("/api/account/login", { method: "POST", body: { identifier, password }, auth: false });
    setToken(r.token);
    return r.user;
  },

  async verify(code: string): Promise<AccountUser> {
    return (await request<{ user: AccountUser }>("/api/account/verify", { method: "POST", body: { code } })).user;
  },

  async resend(): Promise<{ devCode?: string }> {
    return request<{ devCode?: string }>("/api/account/resend", { method: "POST", body: {} });
  },

  async updateProfile(p: { displayName?: string; avatar?: string; country?: string | null }): Promise<AccountUser> {
    return (await request<{ user: AccountUser }>("/api/account/profile", { method: "PATCH", body: p })).user;
  },

  async recordIntroWar(won: boolean): Promise<AccountUser> {
    return (await request<{ user: AccountUser }>("/api/account/intro-war", { method: "POST", body: { won } })).user;
  },

  async avatars(): Promise<string[]> {
    return (await request<{ avatars: string[] }>("/api/account/avatars", { auth: false })).avatars;
  },

  async logout(): Promise<void> {
    try {
      await request("/api/account/logout", { method: "POST", body: {} });
    } finally {
      setToken(null);
    }
  },
};
