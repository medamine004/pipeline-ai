// The REST API as data: each route declares its method, path, who may call it, and the schemas of its
// query and body. `handle` runs one request; the Node server and the browser demo both call it, and the
// OpenAPI document is generated from the same table.
import { AppError } from "./errors.ts";
import type { Ctx, Env } from "./context.ts";
import { requireRole } from "./context.ts";
import type { Schema } from "./schema.ts";
import { resolve } from "./services/auth.ts";
import type { Role } from "./types.ts";

export interface ApiRequest { method: string; path: string; query: Record<string, string>; body: unknown; token: string | null }
export interface ApiResponse { status: number; body: unknown; headers?: Record<string, string> }

/** A non-JSON answer (CSV exports). */
export class RawBody {
  readonly contentType: string;
  readonly body: string;
  readonly filename: string;
  constructor(contentType: string, body: string, filename: string) {
    this.contentType = contentType;
    this.body = body;
    this.filename = filename;
  }
}

interface Args<Q, B> { params: Record<string, string>; query: Q; body: B; token: string }

export interface Route {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  tag: string;
  summary: string;
  auth: "public" | "user";
  roles?: Role[];
  status?: number;
  query?: Schema<unknown>;
  body?: Schema<unknown>;
  /** Handlers that await a network call (AI, e-mail) manage their own transactions. */
  async?: boolean;
  csv?: boolean;
  run(ctx: Ctx | Env, args: Args<unknown, unknown>): unknown;
  regex: RegExp;
  keys: string[];
}

const routes: Route[] = [];

export function route<Q = undefined, B = undefined>(def: {
  method: Route["method"]; path: string; tag: string; summary: string; roles?: Role[]; status?: number;
  query?: Schema<Q>; body?: Schema<B>; async?: boolean; csv?: boolean;
} & ({ auth: "public"; run(env: Env, args: Args<Q, B>): unknown } | { auth?: "user"; run(ctx: Ctx, args: Args<Q, B>): unknown })) {
  const keys: string[] = [];
  const regex = new RegExp(`^${def.path.replace(/\{(\w+)\}/g, (_m, k: string) => { keys.push(k); return "([A-Za-z0-9_-]{3,64})"; })}$`);
  routes.push({ ...(def as unknown as Route), auth: def.auth ?? "user", regex, keys });
}

export const allRoutes = (): readonly Route[] => routes;

const RESERVED = new Set(["__proto__", "constructor", "prototype"]);

export async function handle(env: Env, req: ApiRequest): Promise<ApiResponse> {
  try {
    const path = req.path.replace(/^\/api\/v1/, "").replace(/\/$/, "") || "/";
    let methodMismatch = false;
    for (const r of routes) {
      const m = r.regex.exec(path);
      if (!m) continue;
      if (r.method !== req.method) { methodMismatch = true; continue; }
      const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]!]));
      if (Object.values(params).some((v) => RESERVED.has(v))) throw new AppError("not_found", "Not found.", 404);
      const query = r.query ? r.query.parse(req.query, "") : undefined;
      const body = r.body ? r.body.parse(req.body ?? {}, "") : undefined;
      const token = req.token ?? "";
      let target: Ctx | Env = env;
      if (r.auth === "user") {
        if (!token) throw new AppError("unauthorized", "Sign in first.", 401);
        target = resolve(env, token);
        if (r.roles) requireRole(target as Ctx, ...r.roles);
      }
      const args = { params, query, body, token };
      const result = r.async || (r.method === "GET" && !r.csv) ? await r.run(target, args) : env.store.transaction(() => r.run(target, args));
      if (result instanceof RawBody) {
        return { status: 200, body: result.body, headers: { "Content-Type": result.contentType, "Content-Disposition": `attachment; filename="${result.filename}"` } };
      }
      return { status: r.status ?? (req.method === "POST" ? 201 : 200), body: result ?? { ok: true } };
    }
    if (methodMismatch) throw new AppError("method_not_allowed", "This method is not allowed here.", 405);
    throw new AppError("not_found", "No such endpoint.", 404);
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, body: { error: { code: e.code, message: e.message, ...(e.field ? { field: e.field } : {}) } } };
    console.error("[api]", e);
    return { status: 500, body: { error: { code: "internal", message: "Something went wrong on the server. Nothing was changed." } } };
  }
}
