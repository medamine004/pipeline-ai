// Modules 2 and 3: CRM records, lead scoring and conversion, pipelines, deals, tasks, activities,
// forecasting, dashboards, reports and exports.
import { describe, expect, it } from "vitest";
import { SqliteStore } from "../../server/sqliteStore.ts";
import { MemoryStore } from "./store.ts";
import { makeHarness } from "./testing/harness.ts";
import { csvCell } from "./services/analytics.ts";

const stores = [["memory", () => new MemoryStore()], ["sqlite", () => new SqliteStore(":memory:")]] as const;
const lia = { firstName: "Lia", lastName: "Moreau", email: "lia@acme.example", phone: "", title: "COO", companyName: "Acme Logistics", industry: "Logistics", employees: 80, country: "France", source: "Referral" };
const relogin = async (h: ReturnType<typeof makeHarness>) => (await h.ok("POST", "/auth/login", null, { email: "ana@helio.example", password: "correct horse battery" })).token as string;
const company = (name: string) => ({ name, domain: "", industry: "", employees: null, country: "", notes: "" });

describe.each(stores)("CRM and sales (%s store)", (_n, makeStore) => {
  const setup = async () => {
    const h = makeHarness({ store: makeStore() });
    const a = await h.signup("Helio Freight Software", "ana@helio.example");
    return { h, a };
  };

  it("scores a lead with reasons, and rescores on engagement and edits", async () => {
    const { h, a } = await setup();
    const lead = await h.ok("POST", "/leads", a.token, lia);
    expect(lead.score).toBe(65);
    expect(lead.grade).toBe("B");
    expect(lead.scoreReasons.map((r: { label: string }) => r.label)).toEqual(["Target industry (Logistics)", "Company size 51-200 employees", 'Decision-maker title ("coo")', "Source: Referral"]);
    await h.ok("POST", "/activities", a.token, { type: "call", subject: "Intro call", body: "", leadId: lead.id });
    await h.ok("POST", "/activities", a.token, { type: "meeting", subject: "Demo", body: "", leadId: lead.id });
    const after = (await h.ok("GET", `/leads/${lead.id}`, a.token)).lead;
    expect(after.score).toBe(73);
    expect(after.grade).toBe("A");
    expect(after.status).toBe("working");
    // Engagement older than 30 days stops counting.
    h.clock.advanceDays(31);
    a.token = await relogin(h);
    const edited = await h.ok("PATCH", `/leads/${lead.id}`, a.token, { title: "Logistics coordinator" });
    expect(edited.score).toBe(50);
  });

  it("rescoring with new weights updates every open lead", async () => {
    const { h, a } = await setup();
    const lead = await h.ok("POST", "/leads", a.token, lia);
    const me = await h.ok("GET", "/auth/me", a.token);
    await h.ok("PATCH", "/tenant", a.token, { scoring: { ...me.tenant.scoring, targetCountries: ["France"], countryMatch: 10 } });
    expect((await h.ok("GET", `/leads/${lead.id}`, a.token)).lead.score).toBe(75);
  });

  it("converts a lead into company, contact and deal, carrying its history", async () => {
    const { h, a } = await setup();
    const lead = await h.ok("POST", "/leads", a.token, lia);
    await h.ok("POST", "/activities", a.token, { type: "call", subject: "Qualified on call", body: "Budget approved", leadId: lead.id });
    const conv = await h.ok("POST", `/leads/${lead.id}/convert`, a.token, { createDeal: true, dealName: "Acme TMS rollout", amountMinor: 4_800_000, closeDate: "2026-12-18" });
    expect(conv.status).toBe("converted");
    const { company: co, contacts, deals, activities } = await h.ok("GET", `/companies/${conv.converted.companyId}`, a.token);
    expect(co.name).toBe("Acme Logistics");
    expect(contacts.map((c: { email: string }) => c.email)).toEqual(["lia@acme.example"]);
    expect(deals[0]).toMatchObject({ name: "Acme TMS rollout", amountMinor: 4_800_000 });
    expect(activities[0]).toMatchObject({ subject: "Qualified on call", dealId: conv.converted.dealId, contactId: conv.converted.contactId });
    expect((await h.call("POST", `/leads/${lead.id}/convert`, { token: a.token, body: { createDeal: false } })).status).toBe(409);
    expect((await h.call("PATCH", `/leads/${lead.id}`, { token: a.token, body: { title: "x" } })).status).toBe(409);
  });

  it("keeps contacts unique by e-mail and refuses deleting a company still in use", async () => {
    const { h, a } = await setup();
    const co = await h.ok("POST", "/companies", a.token, company("Acme"));
    await h.ok("POST", "/contacts", a.token, { firstName: "Lia", lastName: "", email: "lia@acme.example", phone: "", title: "", companyId: co.id });
    expect((await h.call("POST", "/contacts", { token: a.token, body: { firstName: "Dup", lastName: "", email: "LIA@acme.example", phone: "", title: "" } })).status).toBe(409);
    expect((await h.call("POST", "/companies", { token: a.token, body: company("acme") })).status).toBe(409);
    expect((await h.call("DELETE", `/companies/${co.id}`, { token: a.token })).status).toBe(409);
  });

  it("lets reps change only their own records; managers can reassign", async () => {
    const { h, a } = await setup();
    const rep1 = await h.addUser(a.token, "r1@helio.example", "rep");
    const rep2 = await h.addUser(a.token, "r2@helio.example", "rep");
    const mgr = await h.addUser(a.token, "m@helio.example", "manager");
    const deal = await h.ok("POST", "/deals", rep1.token, { name: "Rep 1 deal", amountMinor: 100_000, closeDate: "2026-12-20" });
    expect(deal.ownerId).toBe(rep1.userId);
    expect((await h.call("PATCH", `/deals/${deal.id}`, { token: rep2.token, body: { amountMinor: 1 } })).status).toBe(403);
    expect((await h.call("POST", "/deals", { token: rep2.token, body: { name: "x", amountMinor: 1, closeDate: "2026-12-20", ownerId: rep1.userId } })).status).toBe(403);
    // Reading is shared: the whole team sees the pipeline.
    expect((await h.ok("GET", "/deals", rep2.token)).total).toBe(1);
    const moved = await h.ok("PATCH", `/deals/${deal.id}`, mgr.token, { ownerId: rep2.userId });
    expect(moved.ownerId).toBe(rep2.userId);
    expect((await h.ok("GET", "/notifications", rep2.token)).unread).toBeGreaterThan(0);
  });

  it("moves deals through stages with history; Lost needs a reason; closing sets the date", async () => {
    const { h, a } = await setup();
    const { pipelines: [p] } = await h.ok("GET", "/pipelines", a.token);
    const st = Object.fromEntries(p.stages.map((s: { name: string; id: string }) => [s.name, s.id]));
    const deal = await h.ok("POST", "/deals", a.token, { name: "D", amountMinor: 900_000, closeDate: "2026-12-20" });
    expect(deal.stageId).toBe(st.Qualification);
    const d2 = await h.ok("POST", `/deals/${deal.id}/move`, a.token, { stageId: st.Proposal, version: deal.version });
    expect(d2.stageHistory.map((x: { stageId: string }) => x.stageId)).toEqual([st.Qualification, st.Proposal]);
    expect((await h.call("POST", `/deals/${deal.id}/move`, { token: a.token, body: { stageId: st.Negotiation, version: deal.version } })).status).toBe(409);
    expect((await h.call("POST", `/deals/${deal.id}/move`, { token: a.token, body: { stageId: st.Lost } })).json.error.field).toBe("lostReason");
    h.clock.advanceDays(3);
    a.token = await relogin(h);
    const won = await h.ok("POST", `/deals/${deal.id}/move`, a.token, { stageId: st.Won });
    expect(won.status).toBe("won");
    expect(won.closedAt.slice(0, 10)).toBe("2026-11-19");
    expect((await h.call("POST", "/deals", { token: a.token, body: { name: "x", amountMinor: 1, closeDate: "2026-12-20", stageId: st.Won } })).status).toBe(400);
  });

  it("customises stages: rename and add keep ids, removing a stage in use needs a target", async () => {
    const { h, a } = await setup();
    const { pipelines: [p] } = await h.ok("GET", "/pipelines", a.token);
    const deal = await h.ok("POST", "/deals", a.token, { name: "D", amountMinor: 1, closeDate: "2026-12-20", stageId: p.stages[1].id });
    const stages = p.stages.map((s: object) => ({ ...s }));
    stages[0].name = "Lead in";
    stages.splice(2, 0, { name: "Solution design", probability: 40, kind: "open" });
    const p2 = await h.ok("PATCH", `/pipelines/${p.id}`, a.token, { stages, version: p.version });
    expect(p2.stages[0]).toMatchObject({ id: p.stages[0].id, name: "Lead in" });
    expect(p2.stages).toHaveLength(7);
    const withoutDiscovery = p2.stages.filter((s: { id: string }) => s.id !== p.stages[1].id);
    const refused = await h.call("PATCH", `/pipelines/${p.id}`, { token: a.token, body: { stages: withoutDiscovery } });
    expect(refused.json.error.code).toBe("stage_in_use");
    await h.ok("PATCH", `/pipelines/${p.id}`, a.token, { stages: withoutDiscovery, moveDealsTo: { [p.stages[1].id]: p.stages[0].id } });
    expect((await h.ok("GET", `/deals/${deal.id}`, a.token)).deal.stageId).toBe(p.stages[0].id);
    for (const bad of [
      withoutDiscovery.filter((s: { kind: string }) => s.kind !== "won"),
      withoutDiscovery.map((s: { kind: string; probability: number }) => (s.kind === "won" ? { ...s, probability: 90 } : s)),
      [...withoutDiscovery, { name: "Lead in", probability: 5, kind: "open" }],
    ]) expect((await h.call("PATCH", `/pipelines/${p.id}`, { token: a.token, body: { stages: bad } })).status).toBe(400);
  });

  it("forecasts the quarter by month and category against quota", async () => {
    const { h, a } = await setup();
    await h.ok("PATCH", `/users/${a.userId}`, a.token, { quotaMinor: 10_000_000 });
    const { pipelines: [p] } = await h.ok("GET", "/pipelines", a.token);
    const st = Object.fromEntries(p.stages.map((s: { name: string; id: string }) => [s.name, s.id]));
    const mk = (name: string, amountMinor: number, closeDate: string, stageId: string) => h.ok("POST", "/deals", a.token, { name, amountMinor, closeDate, stageId });
    await mk("Commit Dec", 2_000_000, "2026-12-10", st.Negotiation); // 75% → commit
    await mk("Best case Nov", 1_000_000, "2026-11-28", st.Proposal); // 50% → best case
    await mk("Pipeline Dec", 3_000_000, "2026-12-15", st.Discovery); // 25% → pipeline
    await mk("Next quarter", 9_000_000, "2027-01-15", st.Negotiation); // outside Q4
    const override = await mk("Overridden", 500_000, "2026-12-01", st.Qualification);
    await h.ok("PATCH", `/deals/${override.id}`, a.token, { forecastOverride: "commit" });
    const won = await mk("Won Oct", 1_500_000, "2026-10-20", st.Proposal);
    await h.ok("POST", `/deals/${won.id}/move`, a.token, { stageId: st.Won });
    const f = await h.ok("GET", "/analytics/forecast", a.token);
    expect(f.quarter).toBe("Q4 2026");
    expect(f.totals).toMatchObject({ closedWonMinor: 1_500_000, commitMinor: 2_500_000, bestCaseMinor: 1_000_000, pipelineMinor: 3_000_000 });
    expect(f.quotaMinor).toBe(10_000_000);
    expect(f.totals.expectedMinor).toBe(4_000_000);
    expect(f.totals.gapToQuotaMinor).toBe(6_000_000);
    const dash = await h.ok("GET", "/analytics/dashboard", a.token);
    expect(dash.kpis.openDeals).toBe(5);
    expect(dash.kpis.wonQuarterMinor).toBe(1_500_000);
    expect(dash.kpis.weightedMinor).toBe(Math.round(2_000_000 * 0.75 + 1_000_000 * 0.5 + 3_000_000 * 0.25 + 9_000_000 * 0.75 + 500_000 * 0.1));
    expect(dash.funnel.map((s: { name: string }) => s.name)).toEqual(["Qualification", "Discovery", "Proposal", "Negotiation"]);
  });

  it("flags deals at risk and lists task views", async () => {
    const { h, a } = await setup();
    const deal = await h.ok("POST", "/deals", a.token, { name: "Quiet deal", amountMinor: 700_000, closeDate: "2026-11-20" });
    await h.ok("POST", "/tasks", a.token, { title: "Overdue", due: "2026-11-10" });
    await h.ok("POST", "/tasks", a.token, { title: "Today", due: "2026-11-16" });
    await h.ok("POST", "/tasks", a.token, { title: "Later", due: "2026-11-30", dealId: deal.id });
    expect((await h.ok("GET", "/tasks", a.token, undefined, { view: "overdue" })).items.map((t: { title: string }) => t.title)).toEqual(["Overdue"]);
    expect((await h.ok("GET", "/tasks", a.token, undefined, { view: "today" })).items.map((t: { title: string }) => t.title)).toEqual(["Today"]);
    h.clock.advanceDays(20);
    a.token = await relogin(h);
    const dash = await h.ok("GET", "/analytics/dashboard", a.token);
    expect(dash.atRisk[0].name).toBe("Quiet deal");
    expect(dash.atRisk[0].reasons.join(" ")).toMatch(/activity|close date/i);
    const detail = await h.ok("GET", `/deals/${deal.id}`, a.token);
    expect(detail.signals.map((s: { text: string }) => s.text).join(" ")).toMatch(/No activity for 20 days.*close date/);
  });

  it("refuses activities in the future and activities linked to nothing", async () => {
    const { h, a } = await setup();
    const co = await h.ok("POST", "/companies", a.token, company("Acme"));
    expect((await h.call("POST", "/activities", { token: a.token, body: { type: "call", subject: "x", body: "" } })).status).toBe(400);
    expect((await h.call("POST", "/activities", { token: a.token, body: { type: "call", subject: "x", body: "", companyId: co.id, at: "2026-11-20T09:00:00.000Z" } })).status).toBe(400);
  });

  it("reports win/loss, lost reasons, conversion and activity by rep", async () => {
    const { h, a } = await setup();
    const { pipelines: [p] } = await h.ok("GET", "/pipelines", a.token);
    const st = Object.fromEntries(p.stages.map((s: { name: string; id: string }) => [s.name, s.id]));
    for (const [i, outcome] of ["won", "lost", "lost"].entries()) {
      const d = await h.ok("POST", "/deals", a.token, { name: `D${i}`, amountMinor: 100_000 * (i + 1), closeDate: "2026-11-30" });
      await h.ok("POST", `/deals/${d.id}/move`, a.token, outcome === "won" ? { stageId: st.Won } : { stageId: st.Lost, lostReason: "Price" });
      await h.ok("POST", "/activities", a.token, { type: "call", subject: "c", body: "", dealId: d.id });
    }
    const r = await h.ok("GET", "/reports", a.token);
    expect(r.winLoss).toMatchObject({ won: 1, lost: 2 });
    expect(r.lostReasons).toEqual([{ reason: "Price", count: 2, amountMinor: 500_000 }]);
    expect(r.activityByRep[0]).toMatchObject({ counts: { call: 3 }, total: 3 });
  });

  it("exports CSV safely (formula injection is neutralised) and audits the export", async () => {
    const { h, a } = await setup();
    await h.ok("POST", "/companies", a.token, { ...company('=HYPERLINK("http://evil.example","x")'), notes: 'line1\nline "2"' });
    const r = await h.call("GET", "/exports/companies", { token: a.token });
    expect(r.headers?.["Content-Type"]).toMatch(/text\/csv/);
    expect(r.headers?.["Content-Disposition"]).toMatch(/pipeline-ai-companies-2026-11-16\.csv/);
    expect(r.body as string).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
    expect((await h.ok("GET", "/audit", a.token, undefined, { action: "export" })).total).toBe(1);
    expect(csvCell("+1 555")).toBe(`"'+1 555"`);
    expect(csvCell(42)).toBe(`"42"`);
  });

  it("paginates and searches lists", async () => {
    const { h, a } = await setup();
    for (let i = 0; i < 7; i++) await h.ok("POST", "/companies", a.token, company(`Company ${i}`));
    const page = await h.ok("GET", "/companies", a.token, undefined, { page: "2", pageSize: "3" });
    expect(page).toMatchObject({ total: 7, page: 2, pageSize: 3 });
    expect(page.items).toHaveLength(3);
    expect((await h.ok("GET", "/companies", a.token, undefined, { q: "company 6" })).total).toBe(1);
  });
});
