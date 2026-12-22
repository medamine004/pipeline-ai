// Test harness: an API client over `handle` with a controllable clock, deterministic ids and fast hashing.
// The same suites run against the in-memory store and the SQLite store.
import { handle } from "../api.ts";
import type { ApiResponse } from "../api.ts";
import type { AiPrice, Env, Mailer } from "../context.ts";
import type { AiProvider } from "../ai/provider.ts";
import { MemoryStore } from "../store.ts";
import type { Store } from "../store.ts";
import "../routes.ts";

let tokenSeq = 0;
export const fastCrypto = {
  hashPassword: (p: string) => `plain$${p}`,
  verifyPassword: (p: string, h: string) => h === `plain$${p}`,
  newToken: () => `tok-${++tokenSeq}-${Math.random().toString(36).slice(2)}`,
  digest: (t: string) => `d:${t}`,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface Harness {
  env: Env;
  clock: { now: Date; advanceDays(d: number): void; set(iso: string): void };
  call(method: string, path: string, opts?: { token?: string | null; body?: unknown; query?: Record<string, string> }): Promise<ApiResponse & { json: Json }>;
  /** Shorthand that fails the test on a non-2xx answer. */
  ok(method: string, path: string, token: string | null, body?: unknown, query?: Record<string, string>): Promise<Json>;
  signup(company: string, email: string, currency?: string): Promise<{ token: string; userId: string; tenantId: string }>;
  addUser(adminToken: string, email: string, role: "admin" | "manager" | "rep", quotaMinor?: number): Promise<{ token: string; userId: string }>;
}

export function makeHarness(opts: { store?: Store; ai?: AiProvider | null; mailer?: Mailer | null; mailFrom?: string; prices?: Record<string, AiPrice>; start?: string } = {}): Harness {
  const clock = {
    now: new Date(opts.start ?? "2026-11-16T09:00:00.000Z"),
    advanceDays(d: number) { this.now = new Date(this.now.getTime() + d * 86_400_000); },
    set(iso: string) { this.now = new Date(iso); },
  };
  let seq = 0;
  const env: Env = {
    store: opts.store ?? new MemoryStore(),
    now: () => clock.now,
    newId: (p) => `${p}_${(++seq).toString(36).padStart(4, "0")}`,
    crypto: fastCrypto,
    ai: opts.ai ?? null,
    mailer: opts.mailer ?? null,
    config: { allowSignup: true, mailFrom: opts.mailFrom ?? "", aiModel: "gpt-test", aiPrices: opts.prices ?? { "gpt-test": { inputPerMTok: 1, outputPerMTok: 4 } }, demo: false },
  };
  const call: Harness["call"] = async (method, path, o = {}) => {
    const r = await handle(env, { method, path: `/api/v1${path}`, query: o.query ?? {}, body: o.body, token: o.token ?? null });
    return { ...r, json: r.body as Json };
  };
  const ok: Harness["ok"] = async (method, path, token, body, query) => {
    const r = await call(method, path, { token, body, ...(query ? { query } : {}) });
    if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.json;
  };
  return {
    env, clock, call, ok,
    async signup(company, email, currency = "USD") {
      const r = await ok("POST", "/auth/signup", null, { company, currency, name: `Admin of ${company}`, email, password: "correct horse battery" });
      return { token: r.token, userId: r.user.id, tenantId: r.tenant.id };
    },
    async addUser(adminToken, email, role, quotaMinor = 0) {
      const u = await ok("POST", "/users", adminToken, { email, name: email.split("@")[0], role, password: "long enough pw", quotaMinor });
      const l = await ok("POST", "/auth/login", null, { email, password: "long enough pw" });
      return { token: l.token, userId: u.user.id };
    },
  };
}
