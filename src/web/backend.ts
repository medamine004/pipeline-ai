// Where API calls go. Built with VITE_BACKEND=server, the app talks to the Node server over HTTP.
// Otherwise (the public demo) the same core runs inside the browser on fictional data kept in
// localStorage: no server, no AI key, no e-mail. The interface says so wherever it matters.
import { handle } from "../core/api.ts";
import type { Env } from "../core/context.ts";
import "../core/routes.ts";
import { seedDemo } from "../core/demo/seed.ts";
import { runAutomation } from "../core/services/automation.ts";
import { MemoryStore } from "../core/store.ts";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly field: string | undefined;
  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export interface Backend {
  readonly mode: "demo" | "server";
  request<T>(method: string, path: string, body?: unknown, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  /** Text answers (CSV). */
  download(path: string): Promise<{ filename: string; text: string }>;
  token: string | null;
  reset?(): void;
}

const TOKEN_KEY = "pipeline-ai-token";
const DEMO_KEY = "pipeline-ai-demo-v1";

const cleanQuery = (q?: Record<string, string | number | boolean | undefined>) =>
  Object.fromEntries(Object.entries(q ?? {}).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));

function fail(status: number, body: unknown): never {
  const e = (body as { error?: { code?: string; message?: string; field?: string } } | null)?.error;
  throw new ApiError(status, e?.code ?? "error", e?.message ?? `Request failed (${status}).`, e?.field);
}

// ---------- demo: the core in the browser ----------

/** Not a password hash: demo accounts are public and stored in this browser only. The server uses scrypt. */
const demoCrypto = {
  hashPassword: (p: string) => `demo$${p}`,
  verifyPassword: (p: string, h: string) => h === `demo$${p}`,
  newToken: () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join(""),
  digest: (t: string) => `demo:${t}`,
};

function demoEnv(): Env {
  let saved: string | null = null;
  try { saved = localStorage.getItem(DEMO_KEY); } catch { /* storage blocked: the demo still runs, without keeping changes */ }
  const store = new MemoryStore(saved, (json) => { try { localStorage.setItem(DEMO_KEY, json); } catch { /* full or blocked */ } });
  const env: Env = {
    store, now: () => new Date(),
    newId: (p) => `${p}_${Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("")}`,
    crypto: demoCrypto, ai: null, mailer: null,
    config: { allowSignup: false, mailFrom: "", aiModel: "gpt-5.4-mini", aiPrices: { "gpt-5.4-mini": { inputPerMTok: 0.75, outputPerMTok: 4.5 } }, demo: true },
  };
  if (!saved) seedDemo(env, new Date());
  return env;
}

class DemoBackend implements Backend {
  readonly mode = "demo" as const;
  private env: Env;
  token: string | null = sessionStorage.getItem(TOKEN_KEY);
  constructor() {
    this.env = demoEnv();
    // The server runs automation every minute; the demo does it on load and while open.
    const tick = () => { void runAutomation(this.env).catch(() => undefined); };
    tick();
    setInterval(tick, 60_000);
  }
  async request<T>(method: string, path: string, body?: unknown, query?: Record<string, string | number | boolean | undefined>): Promise<T> {
    const r = await handle(this.env, { method, path: `/api/v1${path}`, query: cleanQuery(query), body: body === undefined ? undefined : structuredClone(body), token: this.token });
    if (r.status >= 300) fail(r.status, r.body);
    return structuredClone(r.body) as T;
  }
  async download(path: string) {
    const r = await handle(this.env, { method: "GET", path: `/api/v1${path}`, query: {}, body: undefined, token: this.token });
    if (r.status >= 300) fail(r.status, r.body);
    return { filename: /filename="([^"]+)"/.exec(r.headers?.["Content-Disposition"] ?? "")?.[1] ?? "export.csv", text: String(r.body) };
  }
  reset() {
    try { localStorage.removeItem(DEMO_KEY); } catch { /* ignore */ }
    sessionStorage.removeItem(TOKEN_KEY);
    location.hash = "/login";
    location.reload();
  }
}

// ---------- server: HTTP ----------

class HttpBackend implements Backend {
  readonly mode = "server" as const;
  token: string | null = sessionStorage.getItem(TOKEN_KEY);
  private readonly base = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";
  private async send(method: string, path: string, body?: unknown, query?: Record<string, string | number | boolean | undefined>) {
    const qs = new URLSearchParams(cleanQuery(query)).toString();
    let res: Response;
    try {
      res = await fetch(`${this.base}/api/v1${path}${qs ? `?${qs}` : ""}`, {
        method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ApiError(0, "network", "Cannot reach the server. Check your connection and try again.");
    }
    return res;
  }
  async request<T>(method: string, path: string, body?: unknown, query?: Record<string, string | number | boolean | undefined>): Promise<T> {
    const res = await this.send(method, path, body, query);
    const data = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) fail(res.status, data);
    return data as T;
  }
  async download(path: string) {
    const res = await this.send("GET", path);
    if (!res.ok) fail(res.status, await res.json().catch(() => null));
    return { filename: /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "export.csv", text: await res.text() };
  }
}

export const backend: Backend = import.meta.env.VITE_BACKEND === "server" ? new HttpBackend() : new DemoBackend();

export function setToken(t: string | null) {
  backend.token = t;
  if (t) sessionStorage.setItem(TOKEN_KEY, t);
  else sessionStorage.removeItem(TOKEN_KEY);
}

// ---------- data refresh ----------
// Any successful change tells the screens to reload what they show.
const listeners = new Set<() => void>();
export const onDataChanged = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const dataChanged = () => { for (const fn of listeners) fn(); };

export async function api<T>(method: string, path: string, body?: unknown, query?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const out = await backend.request<T>(method, path, body, query);
  if (method !== "GET") dataChanged();
  return out;
}

export async function downloadCsv(path: string) {
  const { filename, text } = await backend.download(path);
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
