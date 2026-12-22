// Module 1: accounts, sessions, roles, tenant isolation, optimistic concurrency, audit.
// Runs against both stores so the SQLite implementation is held to the same behaviour.
import { describe, expect, it } from "vitest";
import { SqliteStore } from "../../server/sqliteStore.ts";
import { MemoryStore } from "./store.ts";
import { makeHarness } from "./testing/harness.ts";

const stores = [["memory", () => new MemoryStore()], ["sqlite", () => new SqliteStore(":memory:")]] as const;

describe.each(stores)("foundation (%s store)", (_name, makeStore) => {
  const setup = () => makeHarness({ store: makeStore() });

  it("signs up a company with a default pipeline, rules and templates", async () => {
    const h = setup();
    const a = await h.signup("Helio Freight Software", "ana@helio.example");
    const me = await h.ok("GET", "/auth/me", a.token);
    expect(me.user).toMatchObject({ email: "ana@helio.example", role: "admin" });
    expect(me.user.passwordHash).toBeUndefined();
    const { pipelines } = await h.ok("GET", "/pipelines", a.token);
    expect(pipelines).toHaveLength(1);
    expect(pipelines[0].stages.map((s: { name: string }) => s.name)).toEqual(["Qualification", "Discovery", "Proposal", "Negotiation", "Won", "Lost"]);
    expect((await h.ok("GET", "/rules", a.token)).rules).toHaveLength(3);
    expect((await h.ok("GET", "/templates", a.token)).templates).toHaveLength(2);
  });

  it("refuses sign-up when closed, duplicate e-mails and short passwords", async () => {
    const h = setup();
    await h.signup("A", "x@a.example");
    expect((await h.call("POST", "/auth/signup", { body: { company: "B", currency: "USD", name: "B", email: "X@a.example", password: "0123456789" } })).status).toBe(409);
    expect((await h.call("POST", "/auth/signup", { body: { company: "B", currency: "USD", name: "B", email: "b@b.example", password: "short" } })).json.error.code).toBe("invalid_input");
    h.env.config.allowSignup = false;
    expect((await h.call("POST", "/auth/signup", { body: { company: "C", currency: "USD", name: "C", email: "c@c.example", password: "0123456789ab" } })).status).toBe(403);
  });

  it("gives one answer for unknown e-mail and wrong password, and audits sign-ins", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const unknown = await h.call("POST", "/auth/login", { body: { email: "nobody@a.example", password: "whatever12" } });
    const wrong = await h.call("POST", "/auth/login", { body: { email: "x@a.example", password: "whatever12" } });
    expect(unknown.status).toBe(401);
    expect(wrong.json).toEqual(unknown.json);
    await h.ok("POST", "/auth/login", null, { email: " X@A.example ", password: "correct horse battery" });
    const audit = await h.ok("GET", "/audit", a.token, undefined, { action: "login" });
    expect(audit.total).toBe(1);
  });

  it("ends sessions on logout, on expiry and when a user is deactivated", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const rep = await h.addUser(a.token, "rep@a.example", "rep");
    await h.ok("POST", "/auth/logout", a.token);
    expect((await h.call("GET", "/auth/me", { token: a.token })).status).toBe(401);
    const a2 = (await h.ok("POST", "/auth/login", null, { email: "x@a.example", password: "correct horse battery" })).token;
    await h.ok("PATCH", `/users/${rep.userId}`, a2, { active: false });
    expect((await h.call("GET", "/auth/me", { token: rep.token })).status).toBe(401);
    expect((await h.call("POST", "/auth/login", { body: { email: "rep@a.example", password: "long enough pw" } })).status).toBe(401);
    h.clock.advanceDays(0.6);
    expect((await h.call("GET", "/auth/me", { token: a2 })).status).toBe(401);
  });

  it("lets any user change their own password, with the current one, ending their other sessions", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const rep = await h.addUser(a.token, "rep@a.example", "rep");
    const other = (await h.ok("POST", "/auth/login", null, { email: "rep@a.example", password: "long enough pw" })).token;
    const wrong = await h.call("POST", "/auth/password", { token: rep.token, body: { currentPassword: "nope", newPassword: "a brand new password" } });
    expect(wrong.status).toBe(400);
    expect(wrong.json.error.field).toBe("currentPassword");
    expect((await h.call("POST", "/auth/password", { token: rep.token, body: { currentPassword: "long enough pw", newPassword: "short" } })).status).toBe(400);
    await h.ok("POST", "/auth/password", rep.token, { currentPassword: "long enough pw", newPassword: "a brand new password" });
    expect((await h.call("GET", "/auth/me", { token: rep.token })).status).toBe(200);
    expect((await h.call("GET", "/auth/me", { token: other })).status).toBe(401);
    expect((await h.call("POST", "/auth/login", { body: { email: "rep@a.example", password: "long enough pw" } })).status).toBe(401);
    expect((await h.call("POST", "/auth/login", { body: { email: "rep@a.example", password: "a brand new password" } })).status).toBe(200);
  });

  it("protects the last administrator and the admin's own access", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    expect((await h.call("PATCH", `/users/${a.userId}`, { token: a.token, body: { role: "rep" } })).json.error.code).toMatch(/last_admin|self_lockout/);
    expect((await h.call("PATCH", `/users/${a.userId}`, { token: a.token, body: { active: false } })).status).toBe(409);
  });

  it("enforces roles: reps cannot manage the team, settings, pipelines or the audit log", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const rep = await h.addUser(a.token, "rep@a.example", "rep");
    const mgr = await h.addUser(a.token, "mgr@a.example", "manager");
    for (const [m, p, body] of [
      ["POST", "/users", { email: "z@a.example", name: "Z", role: "admin", password: "0123456789" }],
      ["PATCH", "/tenant", { name: "Hijacked" }],
      ["POST", "/pipelines", { name: "P", stages: [{ name: "Open", probability: 20, kind: "open" }, { name: "Won", probability: 100, kind: "won" }, { name: "Lost", probability: 0, kind: "lost" }] }],
      ["GET", "/audit", undefined],
      ["GET", "/exports/deals", undefined],
      ["PATCH", "/ai/settings", { enabled: false }],
    ] as const) {
      expect((await h.call(m, p, { token: rep.token, body })).status, `${m} ${p}`).toBe(403);
    }
    expect((await h.call("GET", "/exports/deals", { token: mgr.token })).status).toBe(200);
    expect((await h.call("GET", "/exports/audit", { token: mgr.token })).status).toBe(403);
    expect((await h.call("GET", "/audit", { token: mgr.token })).status).toBe(403);
  });

  it("isolates tenants: another company's records cannot be read, changed, linked or listed", async () => {
    const h = setup();
    const a = await h.signup("Helio", "a@helio.example");
    const b = await h.signup("Brightlane", "b@bright.example");
    const co = await h.ok("POST", "/companies", a.token, { name: "Secret Customer", domain: "", industry: "", employees: null, country: "", notes: "" });
    const deal = await h.ok("POST", "/deals", a.token, { name: "Secret deal", amountMinor: 500000, closeDate: "2026-12-20", companyId: co.id });
    expect((await h.call("GET", `/companies/${co.id}`, { token: b.token })).status).toBe(404);
    expect((await h.call("PATCH", `/companies/${co.id}`, { token: b.token, body: { name: "x" } })).status).toBe(404);
    expect((await h.call("DELETE", `/deals/${deal.id}`, { token: b.token })).status).toBe(404);
    expect((await h.call("POST", `/deals/${deal.id}/move`, { token: b.token, body: { stageId: "stg_x01" } })).status).toBe(404);
    expect((await h.call("POST", "/contacts", { token: b.token, body: { firstName: "Eve", lastName: "", email: "", phone: "", title: "", companyId: co.id } })).status).toBe(400);
    expect((await h.ok("GET", "/companies", b.token)).total).toBe(0);
    expect((await h.ok("GET", "/deals", b.token)).total).toBe(0);
    expect((await h.ok("GET", "/analytics/dashboard", b.token)).kpis.openPipelineMinor).toBe(0);
    const csv = (await h.call("GET", "/exports/companies", { token: b.token })).body as string;
    expect(csv).not.toContain("Secret");
    // Owner ids from another tenant are refused too.
    expect((await h.call("POST", "/deals", { token: b.token, body: { name: "x", amountMinor: 1, closeDate: "2026-12-01", ownerId: a.userId } })).status).toBe(400);
  });

  it("refuses a stale update with 409 and keeps the newer data", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const co = await h.ok("POST", "/companies", a.token, { name: "Acme", domain: "", industry: "", employees: null, country: "", notes: "" });
    await h.ok("PATCH", `/companies/${co.id}`, a.token, { notes: "first", version: co.version });
    const stale = await h.call("PATCH", `/companies/${co.id}`, { token: a.token, body: { notes: "second", version: co.version } });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe("version_conflict");
    expect((await h.ok("GET", `/companies/${co.id}`, a.token)).company.notes).toBe("first");
  });

  it("rolls back every write of a request that fails half-way", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const lead = await h.ok("POST", "/leads", a.token, { firstName: "Lia", lastName: "Moreau", email: "lia@acme.example", phone: "", title: "COO", companyName: "Acme", industry: "Logistics", employees: 80, country: "France", source: "Referral" });
    const before = (await h.ok("GET", "/companies", a.token)).total;
    // Converting with a deal but an impossible pipeline: company and contact are created first, then the deal fails.
    const r = await h.call("POST", `/leads/${lead.id}/convert`, { token: a.token, body: { createDeal: true, dealName: "Acme", amountMinor: 1000, closeDate: "2026-12-31", pipelineId: "pip_nope" } });
    expect(r.status).toBe(404);
    expect((await h.ok("GET", "/companies", a.token)).total).toBe(before);
    expect((await h.ok("GET", "/contacts", a.token)).total).toBe(0);
    expect((await h.ok("GET", `/leads/${lead.id}`, a.token)).lead.status).toBe("new");
  });

  it("records an audit trail with field changes and masks secrets", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const rep = await h.addUser(a.token, "rep@a.example", "rep");
    await h.ok("PATCH", `/users/${rep.userId}`, a.token, { password: "a new long password" });
    const co = await h.ok("POST", "/companies", a.token, { name: "Acme", domain: "", industry: "", employees: null, country: "", notes: "" });
    await h.ok("PATCH", `/companies/${co.id}`, a.token, { industry: "Retail" });
    const log = await h.ok("GET", "/audit", a.token);
    const upd = log.items.find((x: { entity: string; action: string }) => x.entity === "company" && x.action === "update");
    expect(upd.changes).toEqual([{ field: "industry", from: "", to: "Retail" }]);
    expect(JSON.stringify(log)).not.toContain("a new long password");
    expect(JSON.stringify(log)).not.toContain("plain$");
  });

  it("validates input strictly: unknown fields, wrong types, bad ids and bad dates", async () => {
    const h = setup();
    const a = await h.signup("A", "x@a.example");
    const bad = [
      { name: "x", amountMinor: 1, closeDate: "2026-12-01", isAdmin: true },
      { name: "x", amountMinor: -5, closeDate: "2026-12-01" },
      { name: "x", amountMinor: 1, closeDate: "2026-13-45" },
      { name: "", amountMinor: 1, closeDate: "2026-12-01" },
      { name: "x", amountMinor: "lots", closeDate: "2026-12-01" },
    ];
    for (const body of bad) expect((await h.call("POST", "/deals", { token: a.token, body })).status, JSON.stringify(body)).toBe(400);
    expect((await h.call("GET", "/deals/__proto__", { token: a.token })).status).toBe(404);
    expect((await h.call("GET", "/deals/../../etc", { token: a.token })).status).toBe(404);
    expect((await h.call("PUT", "/deals", { token: a.token })).status).toBe(405);
    expect((await h.call("GET", "/nope", { token: a.token })).status).toBe(404);
    expect((await h.call("GET", "/deals")).status).toBe(401);
  });
});
