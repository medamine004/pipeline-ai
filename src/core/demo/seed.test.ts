// The demo data must be valid, rich enough for every screen, and fictional.
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../store.ts";
import { makeHarness } from "../testing/harness.ts";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, seedDemo } from "./seed.ts";

describe("demo seed", () => {
  it("creates a year of consistent, fictional history for two separate companies", async () => {
    const h = makeHarness({ store: new MemoryStore(), start: "2026-12-22T10:00:00.000Z" });
    const t0 = Date.now();
    seedDemo(h.env, h.clock.now);
    const ms = Date.now() - t0;
    const tokens: Record<string, string> = {};
    for (const a of DEMO_ACCOUNTS) tokens[a.email] = (await h.ok("POST", "/auth/login", null, { email: a.email, password: DEMO_PASSWORD })).token;
    const admin = tokens["nadia@helio.example"]!;
    const dash = await h.ok("GET", "/analytics/dashboard", admin);
    expect(dash.kpis.openDeals).toBeGreaterThan(15);
    expect(dash.revenueByMonth.filter((m: { wonMinor: number }) => m.wonMinor > 0).length).toBeGreaterThan(5);
    expect(dash.leaderboard.length).toBe(3);
    const r = await h.ok("GET", "/reports", admin);
    expect(r.winLoss.won).toBeGreaterThan(5);
    expect(r.winLoss.lost).toBeGreaterThan(5);
    expect((await h.ok("GET", "/leads", admin)).total).toBe(42);
    expect((await h.ok("GET", "/enrollments", admin)).enrollments.length).toBeGreaterThan(0);
    // Nothing is in the future and every e-mail address is on the reserved .example domain.
    const deals = (await h.ok("GET", "/deals", admin, undefined, { pageSize: "200" })).items;
    for (const d of deals) for (const s of d.stageHistory) expect(s.at <= "2026-12-22T23:59:59Z").toBe(true);
    const contacts = (await h.ok("GET", "/contacts", admin, undefined, { pageSize: "200" })).items;
    for (const c of contacts) expect(c.email).toMatch(/\.example$/);
    // The second company sees only its own two deals.
    expect((await h.ok("GET", "/deals", tokens["owen@brightlane.example"]!)).total).toBe(2);
    expect(ms).toBeLessThan(4000);
  });
});
