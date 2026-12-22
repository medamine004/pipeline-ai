// The real server pieces: HTTP adapter, SQLite store, OpenAI client (against a local fake of the
// OpenAI API, so no key or network is needed), OpenAPI document.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allRoutes } from "../src/core/api.ts";
import { openApiDocument } from "../src/core/openapi.ts";
import { makeHarness } from "../src/core/testing/harness.ts";
import { nodeCrypto } from "./crypto.ts";
import { createApp, RateLimiter } from "./http.ts";
import { dropNulls, openAiProvider, strictSchema } from "./openai.ts";
import { SqliteStore } from "./sqliteStore.ts";

const listen = (server: ReturnType<typeof createServer>) => new Promise<string>((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));

describe("password hashing", () => {
  it("uses salted scrypt and verifies in constant time", () => {
    const h1 = nodeCrypto.hashPassword("correct horse battery");
    expect(h1).toMatch(/^scrypt\$16384\$/);
    expect(nodeCrypto.hashPassword("correct horse battery")).not.toBe(h1);
    expect(nodeCrypto.verifyPassword("correct horse battery", h1)).toBe(true);
    expect(nodeCrypto.verifyPassword("wrong", h1)).toBe(false);
    expect(nodeCrypto.verifyPassword("x", "garbage")).toBe(false);
    expect(nodeCrypto.digest("t")).toHaveLength(64);
  });
});

describe("SQLite store", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "pai-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps data across restarts and does not migrate twice", async () => {
    const path = join(dir, "a.db");
    const h1 = makeHarness({ store: new SqliteStore(path) });
    const a = await h1.signup("Persisted Ltd", "p@p.example");
    await h1.ok("POST", "/companies", a.token, { name: "Kept", domain: "", industry: "", employees: null, country: "", notes: "" });
    (h1.env.store as SqliteStore).close();
    const store = new SqliteStore(path);
    expect((store.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(1);
    const h2 = makeHarness({ store });
    const again = await h2.ok("POST", "/auth/login", null, { email: "p@p.example", password: "correct horse battery" });
    expect((await h2.ok("GET", "/companies", again.token)).items[0].name).toBe("Kept");
    store.close();
  });

  it("uses indexes for tenant-scoped lookups instead of scanning", () => {
    const s = new SqliteStore(":memory:");
    const ins = s.db.prepare("INSERT INTO deals (tenant_id, id, version, created_at, data) VALUES (?, ?, 1, 'x', ?)");
    const insC = s.db.prepare("INSERT INTO contacts (tenant_id, id, version, created_at, data) VALUES (?, ?, 1, 'x', ?)");
    const insA = s.db.prepare("INSERT INTO activities (tenant_id, id, version, created_at, data) VALUES (?, ?, 1, 'x', ?)");
    for (let i = 0; i < 3000; i++) {
      ins.run("t", "d" + i, JSON.stringify({ ownerId: "u" + (i % 40) }));
      insC.run("t", "c" + i, JSON.stringify({ email: "c" + i + "@x.example" }));
      insA.run("t", "a" + i, JSON.stringify({ dealId: "d" + (i % 500) }));
    }
    s.db.exec("ANALYZE");
    expect(s.explain("deals", { ownerId: "u" })).toMatch(/USING INDEX deals_ownerId/);
    expect(s.explain("contacts", { email: "x" })).toMatch(/USING INDEX contacts_email/);
    expect(s.explain("activities", { dealId: "d" })).toMatch(/USING INDEX activities_dealId/);
    expect(s.explain("companies", {})).toMatch(/USING PRIMARY KEY|SEARCH/);
    s.close();
  });

  it("enforces unique e-mail across all companies at the database level", async () => {
    const h = makeHarness({ store: new SqliteStore(":memory:") });
    await h.signup("A", "same@x.example");
    // Bypass the service check to prove the index itself refuses it.
    const u = h.env.store.findAcrossTenants("users", { email: "same@x.example" })[0]!;
    expect(() => h.env.store.insert("users", { ...u, id: "usr_other", tenantId: "ten_other" })).toThrow(/already exists/);
  });

  it("refuses filter fields that could inject SQL", () => {
    const s = new SqliteStore(":memory:");
    expect(() => s.find("deals", "t", { "x') OR 1=1 --": "y" })).toThrow(/Invalid filter field/);
    s.close();
  });
});

describe("OpenAI client (against a local fake API)", () => {
  let base = "";
  const seen: { auth: string | undefined; body: Record<string, unknown> }[] = [];
  let reply: (body: Record<string, unknown>) => { status: number; json: unknown } = () => ({ status: 500, json: {} });
  const fake = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      seen.push({ auth: req.headers.authorization, body });
      const r = reply(body);
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(r.json));
    });
  });
  beforeAll(async () => { base = `${await listen(fake)}/v1`; });
  afterAll(() => { fake.close(); });

  it("sends structured-output requests in strict json_schema form and reads usage", async () => {
    reply = () => ({ status: 200, json: { model: "gpt-5.4-mini-2026", usage: { prompt_tokens: 812, completion_tokens: 95 }, choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: "Text", extra: null }) } }] } });
    const ai = openAiProvider({ apiKey: "sk-test-not-real", baseUrl: base });
    const out = await ai.complete({ model: "gpt-5.4-mini", maxOutputTokens: 500, messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }], json: { name: "email", schema: { type: "object", properties: { subject: { type: "string", maxLength: 150 }, body: { type: "string" }, extra: { type: "string" } }, required: ["subject", "body"] } } });
    expect(seen.at(-1)!.auth).toBe("Bearer sk-test-not-real");
    const rf = seen.at(-1)!.body.response_format as { json_schema: { strict: boolean; schema: { required: string[]; additionalProperties: boolean; properties: Record<string, unknown> } } };
    expect(rf.json_schema.strict).toBe(true);
    expect(rf.json_schema.schema.required).toEqual(["subject", "body", "extra"]);
    expect(rf.json_schema.schema.additionalProperties).toBe(false);
    expect(rf.json_schema.schema.properties.extra).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
    expect(seen.at(-1)!.body.max_completion_tokens).toBe(500);
    expect(JSON.parse(out.content)).toEqual({ subject: "Hi", body: "Text" });
    expect(out).toMatchObject({ model: "gpt-5.4-mini-2026", usage: { inputTokens: 812, outputTokens: 95 } });
  });

  it("sends tools and tool results, and reads tool calls back", async () => {
    reply = () => ({ status: 200, json: { usage: {}, choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "my_tasks", arguments: "{}" } }] } }] } });
    const ai = openAiProvider({ apiKey: "k", baseUrl: base });
    const out = await ai.complete({ model: "m", maxOutputTokens: 10, tools: [{ name: "my_tasks", description: "d", parameters: { type: "object", properties: {} } }], messages: [
      { role: "user", content: "q" }, { role: "assistant", content: "", toolCalls: [{ id: "c0", name: "x", arguments: "{}" }] }, { role: "tool", toolCallId: "c0", content: "r" },
    ] });
    const msgs = seen.at(-1)!.body.messages as Record<string, unknown>[];
    expect(msgs[1]).toMatchObject({ role: "assistant", content: null, tool_calls: [{ id: "c0", type: "function" }] });
    expect(msgs[2]).toEqual({ role: "tool", tool_call_id: "c0", content: "r" });
    expect(out.toolCalls).toEqual([{ id: "c1", name: "my_tasks", arguments: "{}" }]);
  });

  it("maps HTTP failures and refusals to typed errors", async () => {
    const ai = openAiProvider({ apiKey: "k", baseUrl: base });
    const req = { model: "m", maxOutputTokens: 5, messages: [{ role: "user" as const, content: "q" }] };
    for (const [status, kind] of [[429, "rate_limited"], [401, "auth"], [503, "unavailable"], [400, "bad_response"]] as const) {
      reply = () => ({ status, json: { error: { message: "x" } } });
      await expect(ai.complete(req)).rejects.toMatchObject({ kind });
    }
    reply = () => ({ status: 200, json: { choices: [{ message: { content: null, refusal: "I can't help with that." } }] } });
    await expect(ai.complete(req)).rejects.toMatchObject({ kind: "refused" });
    const down = openAiProvider({ apiKey: "k", baseUrl: "http://127.0.0.1:9/v1", timeoutMs: 2000 });
    await expect(down.complete(req)).rejects.toMatchObject({ kind: expect.stringMatching(/unavailable|timeout/) });
  });

  it("converts nested optional fields for strict mode and back", () => {
    const s = strictSchema({ type: "object", properties: { a: { type: "array", items: { type: "object", properties: { x: { type: "integer", minimum: 0 } }, required: [] } } }, required: ["a"] }) as { properties: { a: { items: { properties: { x: unknown }; required: string[] } } } };
    expect(s.properties.a.items.required).toEqual(["x"]);
    expect(s.properties.a.items.properties.x).toEqual({ anyOf: [{ type: "integer" }, { type: "null" }] });
    expect(dropNulls({ a: [{ x: null, y: 1 }] })).toEqual({ a: [{ y: 1 }] });
  });
});

describe("HTTP server", () => {
  let base = "";
  let staticDir = "";
  const h = makeHarness({ store: new SqliteStore(":memory:") });
  const server = createApp(h.env, { corsOrigins: ["https://app.example"], loginLimit: { max: 3, windowMs: 60_000 }, maxBodyBytes: 2048 });
  const server2Dir = mkdtempSync(join(tmpdir(), "pai-static-"));
  beforeAll(async () => {
    staticDir = server2Dir;
    mkdirSync(join(staticDir, "assets"));
    writeFileSync(join(staticDir, "index.html"), "<!doctype html><title>Pipeline AI</title>");
    writeFileSync(join(staticDir, "assets", "app.js"), "console.log(1)");
    base = await listen(server);
  });
  afterAll(() => { server.close(); rmSync(server2Dir, { recursive: true, force: true }); });

  const req = (path: string, init: RequestInit = {}) => fetch(base + path, init);
  const json = (body: unknown, token?: string) => ({ method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

  it("serves the API with security headers and no caching", async () => {
    const r = await req("/api/v1/health");
    expect(r.status).toBe(200);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("signs up, authenticates with a bearer token and returns errors as JSON", async () => {
    const s = await (await req("/api/v1/auth/signup", json({ company: "Http Co", currency: "EUR", name: "Hana", email: "hana@http.example", password: "correct horse battery" }))).json() as { token: string };
    const me = await req("/api/v1/auth/me", { headers: { Authorization: `Bearer ${s.token}` } });
    expect(((await me.json()) as { tenant: { currency: string } }).tenant.currency).toBe("EUR");
    const unauth = await req("/api/v1/deals");
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("refuses non-JSON bodies, broken JSON and oversized bodies", async () => {
    expect((await req("/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "email=x" })).status).toBe(415);
    expect((await req("/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{oops" })).status).toBe(400);
    expect((await req("/api/v1/auth/login", json({ email: "x".repeat(5000), password: "y" }))).status).toBe(413);
  });

  it("rate-limits sign-in attempts per e-mail with Retry-After", async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await req("/api/v1/auth/login", json({ email: "victim@http.example", password: `guess-${i}` }))).status);
    expect(statuses).toEqual([401, 401, 401, 429]);
    const r = await req("/api/v1/auth/login", json({ email: "victim@http.example", password: "x" }));
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("answers CORS only for allowed origins", async () => {
    const ok = await req("/api/v1/health", { method: "OPTIONS", headers: { Origin: "https://app.example" } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://app.example");
    const no = await req("/api/v1/health", { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(no.status).toBe(403);
    expect(no.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("serves the OpenAPI document", async () => {
    const r = await req("/api/v1/openapi.json");
    const doc = (await r.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths)).toContain("/api/v1/deals/{id}/ai/coach");
  });

  it("serves the web app with SPA fallback and blocks path traversal", async () => {
    const appServer = createApp(h.env, { staticDir });
    const appBase = await listen(appServer);
    try {
      expect(await (await fetch(`${appBase}/deals/123`)).text()).toContain("Pipeline AI");
      const asset = await fetch(`${appBase}/assets/app.js`);
      expect(asset.headers.get("cache-control")).toContain("immutable");
      expect((await fetch(`${appBase}/missing.js`)).status).toBe(404);
      expect((await fetch(`${appBase}/..%2f..%2fpackage.json`)).status).toBe(404);
      expect((await fetch(`${appBase}/`, { method: "POST" })).status).toBe(405);
    } finally {
      appServer.close();
    }
  });

  it("limits request rates per client", () => {
    const rl = new RateLimiter(2, 1000);
    expect([rl.take("ip", 0), rl.take("ip", 1), rl.take("ip", 2)]).toEqual([0, 0, 1]);
    expect(rl.take("ip", 1001)).toBe(0);
  });
});

describe("OpenAPI document", () => {
  it("documents every route with its parameters, body and errors", () => {
    const doc = openApiDocument();
    const ops = Object.values(doc.paths).flatMap((p) => Object.values(p));
    expect(ops.length).toBe(allRoutes().length);
    const ids = ops.map((o) => (o as { operationId: string }).operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const coach = doc.paths["/api/v1/deals/{id}/ai/coach"]!.post as { responses: Record<string, unknown>; parameters: { name: string }[] };
    expect(Object.keys(coach.responses)).toEqual(expect.arrayContaining(["200", "401", "404", "429"]));
    expect(coach.parameters[0]!.name).toBe("id");
    const createDeal = doc.paths["/api/v1/deals"]!.post as { requestBody: { content: { "application/json": { schema: { required: string[] } } } } };
    expect(createDeal.requestBody.content["application/json"].schema.required).toEqual(["name", "amountMinor", "closeDate"]);
    const login = doc.paths["/api/v1/auth/login"]!.post as { security: unknown[] };
    expect(login.security).toEqual([]);
  });
});
