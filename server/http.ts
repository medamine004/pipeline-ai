// The HTTP layer: security headers, body size limit, JSON only, CORS allow-list, rate limits, and the
// built web app as static files. Everything else is the shared core's `handle`.
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { handle } from "../src/core/api.ts";
import type { Env } from "../src/core/context.ts";
import { openApiDocument } from "../src/core/openapi.ts";

export interface HttpOptions {
  /** Origins allowed to call the API from a browser (the server's own origin always may). */
  corsOrigins?: string[];
  /** Folder with the built web app (dist). Omit to serve only the API. */
  staticDir?: string;
  maxBodyBytes?: number;
  loginLimit?: { max: number; windowMs: number };
  requestLimit?: { max: number; windowMs: number };
  /** Trust X-Forwarded-For (only behind a reverse proxy you control). */
  trustProxy?: boolean;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
};
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter: number | undefined;
  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Fixed-window counter per key. Small and in-memory: one server process. */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly max: number;
  private readonly windowMs: number;
  constructor(max: number, windowMs: number) { this.max = max; this.windowMs = windowMs; }
  /** Returns 0 when allowed, otherwise the seconds to wait. */
  take(key: string, now = Date.now()): number {
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    const h = this.hits.get(key);
    if (!h || h.resetAt <= now) { this.hits.set(key, { count: 1, resetAt: now + this.windowMs }); return 0; }
    if (++h.count > this.max) return Math.ceil((h.resetAt - now) / 1000);
    return 0;
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const isText = typeof body === "string";
  const payload = isText ? body : JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, "Cache-Control": "no-store", ...(isText ? {} : { "Content-Type": "application/json; charset=utf-8" }), ...headers });
  res.end(payload);
}

async function readBody(req: IncomingMessage, limit: number): Promise<unknown> {
  if (req.method === "GET" || req.method === "DELETE") return undefined;
  const type = (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) throw new HttpError(413, "payload_too_large", `Request body over ${limit} bytes.`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, "payload_too_large", `Request body over ${limit} bytes.`);
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return undefined;
  if (type !== "application/json") throw new HttpError(415, "unsupported_media_type", "Send JSON with Content-Type: application/json.");
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; } catch { throw new HttpError(400, "invalid_json", "The request body is not valid JSON."); }
}

async function serveStatic(dir: string, urlPath: string, res: ServerResponse) {
  const root = resolve(dir);
  let file = normalize(join(root, decodeURIComponent(urlPath)));
  if (file !== root && !file.startsWith(root + sep)) return send(res, 404, { error: { code: "not_found", message: "Not found." } });
  let info = await stat(file).catch(() => null);
  if (!info || info.isDirectory()) {
    // Single-page app: unknown paths without a file extension get index.html.
    if (extname(urlPath)) return send(res, 404, { error: { code: "not_found", message: "Not found." } });
    file = join(root, "index.html");
    info = await stat(file).catch(() => null);
    if (!info) return send(res, 404, { error: { code: "not_found", message: "Web app not built." } });
  }
  const body = await readFile(file);
  const immutable = file.includes(`${sep}assets${sep}`);
  res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache" });
  res.end(body);
}

export function createApp(env: Env, opts: HttpOptions = {}): Server {
  const maxBody = opts.maxBodyBytes ?? 256 * 1024;
  const loginMax = opts.loginLimit?.max ?? 10;
  const loginWindow = opts.loginLimit?.windowMs ?? 15 * 60_000;
  // Per e-mail: protects one account. Per address: a wider limit, since an office shares one IP.
  const login = new RateLimiter(loginMax, loginWindow);
  const loginByIp = new RateLimiter(loginMax * 5, loginWindow);
  const requests = new RateLimiter(opts.requestLimit?.max ?? 600, opts.requestLimit?.windowMs ?? 60_000);
  const origins = new Set(opts.corsOrigins ?? []);
  const openapi = JSON.stringify(openApiDocument());

  return createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const origin = req.headers.origin;
      const ip = (opts.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim() : "") || req.socket.remoteAddress || "unknown";
      try {
        if (!url.pathname.startsWith("/api/")) {
          if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
          if (!opts.staticDir) throw new HttpError(404, "not_found", "Not found.");
          return await serveStatic(opts.staticDir, url.pathname, res);
        }
        const cors: Record<string, string> = {};
        if (origin && origins.has(origin)) {
          Object.assign(cors, { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS", "Access-Control-Max-Age": "600" });
        }
        if (req.method === "OPTIONS") return send(res, origin && origins.has(origin) ? 204 : 403, "", cors);
        const wait = requests.take(ip);
        if (wait) throw new HttpError(429, "rate_limited", "Too many requests. Slow down.", wait);
        if (url.pathname === "/api/v1/openapi.json") return send(res, 200, openapi, { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
        const body = await readBody(req, maxBody);
        if (url.pathname === "/api/v1/auth/login" || url.pathname === "/api/v1/auth/signup") {
          const email = typeof (body as { email?: unknown } | undefined)?.email === "string" ? String((body as { email: string }).email).toLowerCase() : "";
          const w = Math.max(loginByIp.take(ip), email ? login.take(email) : 0);
          if (w) throw new HttpError(429, "too_many_attempts", "Too many sign-in attempts. Try again later.", w);
        }
        const auth = req.headers.authorization ?? "";
        const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : null;
        const out = await handle(env, { method: req.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), body, token });
        return send(res, out.status, out.body, { ...cors, ...(out.headers ?? {}) });
      } catch (e) {
        if (e instanceof HttpError) return send(res, e.status, { error: { code: e.code, message: e.message } }, e.retryAfter ? { "Retry-After": String(e.retryAfter) } : {});
        console.error("[http]", e);
        return send(res, 500, { error: { code: "internal", message: "Something went wrong on the server." } });
      }
    })();
  });
}
