// The signed-in user, their company and the server's capabilities.
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { PublicUser, Role, Tenant } from "../core/types.ts";
import { api, backend, setToken } from "./backend.ts";
import { setCurrency } from "./format.ts";

export interface Meta {
  signup: boolean; demo: boolean; ai: { provider: string; model: string } | null; email: string | null;
  roles: { role: Role; label: string; summary: string }[]; mergeFields: string[];
}
interface SessionValue {
  user: PublicUser | null; tenant: Tenant | null; meta: Meta | null; ready: boolean;
  signIn(email: string, password: string): Promise<void>;
  signUp(input: { company: string; currency: string; name: string; email: string; password: string }): Promise<void>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
}
const Ctx = createContext<SessionValue | null>(null);

async function loadSession() {
  const meta = await api<Meta>("GET", "/meta").catch(() => null);
  if (!backend.token) return { user: null, tenant: null, meta, ready: true };
  try {
    const me = await api<{ user: PublicUser; tenant: Tenant }>("GET", "/auth/me");
    setCurrency(me.tenant.currency);
    return { user: me.user, tenant: me.tenant, meta, ready: true };
  } catch {
    setToken(null);
    return { user: null, tenant: null, meta, ready: true };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ user: PublicUser | null; tenant: Tenant | null; meta: Meta | null; ready: boolean }>({ user: null, tenant: null, meta: null, ready: false });
  const refresh = useCallback(async () => { setState(await loadSession()); }, []);
  useEffect(() => {
    let live = true;
    void loadSession().then((s) => { if (live) setState(s); });
    return () => { live = false; };
  }, []);
  const value: SessionValue = {
    ...state,
    refresh,
    async signIn(email, password) {
      const r = await api<{ token: string }>("POST", "/auth/login", { email, password });
      setToken(r.token);
      await refresh();
    },
    async signUp(input) {
      const r = await api<{ token: string }>("POST", "/auth/signup", input);
      setToken(r.token);
      await refresh();
    },
    async signOut() {
      await api("POST", "/auth/logout").catch(() => undefined);
      setToken(null);
      setState((s) => ({ ...s, user: null, tenant: null }));
      location.hash = "/login";
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("SessionProvider missing");
  return v;
}

/** The signed-in user; only used inside the app shell, where one is guaranteed. */
export function useMe() {
  const s = useSession();
  return { user: s.user!, tenant: s.tenant!, meta: s.meta, isManager: s.user!.role !== "rep", isAdmin: s.user!.role === "admin" };
}
