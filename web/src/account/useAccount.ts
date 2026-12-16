import { useCallback, useEffect, useState } from "react";
import { api, getToken, type AccountUser } from "./api";

export type AuthStatus = "loading" | "anon" | "authed";

export interface Account {
  status: AuthStatus;
  user: AccountUser | null;
  register: (email: string, username: string, password: string) => Promise<{ devCode?: string }>;
  login: (identifier: string, password: string) => Promise<void>;
  verify: (code: string) => Promise<void>;
  resend: () => Promise<{ devCode?: string }>;
  updateProfile: (p: { displayName?: string; avatar?: string; country?: string | null }) => Promise<void>;
  recordIntroWar: (won: boolean) => Promise<AccountUser>;
  logout: () => Promise<void>;
}

/** Holds the signed-in user. Restores the session from the stored token on load. */
export function useAccount(): Account {
  const [status, setStatus] = useState<AuthStatus>(getToken() ? "loading" : "anon");
  const [user, setUser] = useState<AccountUser | null>(null);

  useEffect(() => {
    if (!getToken()) return;
    let cancelled = false;
    api
      .me()
      .then((u) => {
        if (cancelled) return;
        setUser(u);
        setStatus(u ? "authed" : "anon");
      })
      .catch(() => !cancelled && setStatus("anon"));
    return () => {
      cancelled = true;
    };
  }, []);

  const register = useCallback(async (email: string, username: string, password: string) => {
    const { user, devCode } = await api.register(email, username, password);
    setUser(user);
    setStatus("authed");
    return { devCode };
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    setUser(await api.login(identifier, password));
    setStatus("authed");
  }, []);

  const verify = useCallback(async (code: string) => setUser(await api.verify(code)), []);
  const resend = useCallback(() => api.resend(), []);
  const updateProfile = useCallback(async (p: Parameters<typeof api.updateProfile>[0]) => setUser(await api.updateProfile(p)), []);
  const recordIntroWar = useCallback(async (won: boolean) => {
    const u = await api.recordIntroWar(won);
    setUser(u);
    return u;
  }, []);
  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    setStatus("anon");
  }, []);

  return { status, user, register, login, verify, resend, updateProfile, recordIntroWar, logout };
}
