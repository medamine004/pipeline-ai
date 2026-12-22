// Module 4: templates, sequences, follow-up rules, e-mail sending and notifications.
import { describe, expect, it } from "vitest";
import { SqliteStore } from "../../server/sqliteStore.ts";
import type { Mailer } from "./context.ts";
import { MemoryStore } from "./store.ts";
import { makeHarness } from "./testing/harness.ts";

const stores = [["memory", () => new MemoryStore()], ["sqlite", () => new SqliteStore(":memory:")]] as const;
const PW = "correct horse battery";

function recordingMailer(fail = false) {
  const sent: { to: string; subject: string; text: string; from: string }[] = [];
  const mailer: Mailer = { label: "test SMTP", async send(m) { if (fail) throw new Error("550 mailbox unavailable"); sent.push(m); } };
  return { sent, mailer };
}

describe.each(stores)("automation (%s store)", (_n, makeStore) => {
  async function setup(opts: { mailer?: Mailer; mailFrom?: string } = {}) {
    const h = makeHarness({ store: makeStore(), ...opts });
    const a = await h.signup("Helio Freight Software", "ana@helio.example");
    const co = await h.ok("POST", "/companies", a.token, { name: "Acme Logistics", domain: "acme.example", industry: "Logistics", employees: 80, country: "France", notes: "" });
    const c = await h.ok("POST", "/contacts", a.token, { firstName: "Lia", lastName: "Moreau", email: "lia@acme.example", phone: "", title: "COO", companyId: co.id });
    const relogin = async () => { a.token = (await h.ok("POST", "/auth/login", null, { email: "ana@helio.example", password: PW })).token; };
    return { h, a, co, c, relogin };
  }

  async function threeStepSequence(h: ReturnType<typeof makeHarness>, token: string) {
    const { templates } = await h.ok("GET", "/templates", token);
    const intro = templates.find((t: { name: string }) => t.name === "Introduction");
    const follow = templates.find((t: { name: string }) => t.name === "Follow-up");
    return h.ok("POST", "/sequences", token, { name: "New logistics leads", active: true, steps: [
      { day: 0, kind: "email", templateId: intro.id },
      { day: 2, kind: "task", taskTitle: "Call to follow up" },
      { day: 5, kind: "email", templateId: follow.id },
    ] });
  }

  it("renders merge fields and rejects unknown ones", async () => {
    const { h, a, c } = await setup();
    const tpl = await h.ok("POST", "/templates", a.token, { name: "Hi", subject: "Hello {{contact.firstName}}", body: "{{company.name}} and {{ me.company }} — {{deal.name}}" });
    const p = await h.ok("POST", `/templates/${tpl.id}/preview`, a.token, { contactId: c.id });
    expect(p.subject).toBe("Hello Lia");
    expect(p.body).toBe("Acme Logistics and Helio Freight Software — ");
    expect(p.missing).toEqual(["deal.name"]);
    const bad = await h.call("POST", "/templates", { token: a.token, body: { name: "x", subject: "{{contact.password}}", body: "b" } });
    expect(bad.json.error).toMatchObject({ code: "unknown_merge_field", field: "subject" });
  });

  it("without a mail service, sequences create drafts and tasks and never claim to send", async () => {
    const { h, a, c, relogin } = await setup();
    const seq = await threeStepSequence(h, a.token);
    await h.ok("POST", "/enrollments", a.token, { sequenceId: seq.id, contactId: c.id });
    let r = await h.ok("POST", "/automation/run", a.token);
    expect(r).toMatchObject({ drafts: 1, emailsQueued: 0 });
    const emails = (await h.ok("GET", "/emails", a.token)).items;
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ status: "draft", origin: "sequence", subject: expect.stringContaining("Acme Logistics") });
    // A second run on the same day does nothing more.
    r = await h.ok("POST", "/automation/run", a.token);
    expect(r).toMatchObject({ drafts: 0, tasks: 0 });
    h.clock.advanceDays(2);
    await relogin();
    r = await h.ok("POST", "/automation/run", a.token);
    expect(r.tasks).toBe(1);
    h.clock.advanceDays(3);
    await relogin();
    r = await h.ok("POST", "/automation/run", a.token);
    expect(r).toMatchObject({ drafts: 1, completed: 1 });
    // Sending a draft with no mail service: marked "not sent", nothing pretends otherwise.
    const sent = await h.ok("POST", `/emails/${emails[0].id}/send`, a.token);
    expect(sent.status).toBe("not_sent");
    expect(sent.error).toMatch(/No e-mail service/);
    expect((await h.ok("GET", "/activities", a.token)).items.filter((x: { type: string }) => x.type === "email")).toHaveLength(0);
  });

  it("with SMTP configured, sends sequence e-mail, logs it on the timeline, and stops on reply", async () => {
    const { sent, mailer } = recordingMailer();
    const { h, a, c, relogin } = await setup({ mailer, mailFrom: "sales@helio.example" });
    const seq = await threeStepSequence(h, a.token);
    const enr = await h.ok("POST", "/enrollments", a.token, { sequenceId: seq.id, contactId: c.id });
    expect((await h.ok("POST", "/automation/run", a.token)).emailsQueued).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "lia@acme.example", from: "sales@helio.example" });
    expect(sent[0]!.text).toContain("Lia");
    const emails = (await h.ok("GET", "/emails", a.token)).items;
    expect(emails[0].status).toBe("sent");
    expect((await h.ok("GET", `/contacts/${c.id}`, a.token)).activities[0]).toMatchObject({ type: "email" });
    await h.ok("POST", "/activities", a.token, { type: "reply", subject: "Re: intro", body: "Interested, call me", contactId: c.id });
    const after = (await h.ok("GET", "/enrollments", a.token)).enrollments.find((e: { id: string }) => e.id === enr.id);
    expect(after).toMatchObject({ status: "stopped", stopReason: "Contact replied" });
    h.clock.advanceDays(6);
    await relogin();
    expect((await h.ok("POST", "/automation/run", a.token)).emailsQueued).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it("records a failed delivery as failed with the server's reason", async () => {
    const { mailer } = recordingMailer(true);
    const { h, a, c } = await setup({ mailer, mailFrom: "sales@helio.example" });
    const draft = await h.ok("POST", "/emails", a.token, { contactId: c.id, subject: "Hello", body: "Text" });
    const out = await h.ok("POST", `/emails/${draft.id}/send`, a.token);
    expect(out).toMatchObject({ status: "failed", error: "550 mailbox unavailable" });
    // A failed e-mail can be edited and retried; a sent one cannot be changed.
    expect((await h.call("PATCH", `/emails/${draft.id}`, { token: a.token, body: { subject: "Hello again" } })).status).toBe(200);
  });

  it("respects opt-out: no enrollment, no sending, active sequences stop", async () => {
    const { mailer, sent } = recordingMailer();
    const { h, a, c } = await setup({ mailer, mailFrom: "sales@helio.example" });
    const seq = await threeStepSequence(h, a.token);
    await h.ok("POST", "/enrollments", a.token, { sequenceId: seq.id, contactId: c.id });
    const draft = await h.ok("POST", "/emails", a.token, { contactId: c.id, subject: "Hello", body: "Text" });
    await h.ok("PATCH", `/contacts/${c.id}`, a.token, { doNotEmail: true });
    expect((await h.ok("GET", "/enrollments", a.token)).enrollments[0].status).toBe("stopped");
    expect((await h.call("POST", `/emails/${draft.id}/send`, { token: a.token })).json.error.code).toBe("do_not_email");
    expect((await h.call("POST", "/enrollments", { token: a.token, body: { sequenceId: seq.id, contactId: c.id } })).json.error.code).toBe("do_not_email");
    await h.ok("POST", "/automation/run", a.token);
    expect(sent).toHaveLength(0);
  });

  it("refuses double enrollment and a paused sequence", async () => {
    const { h, a, c } = await setup();
    const seq = await threeStepSequence(h, a.token);
    await h.ok("POST", "/enrollments", a.token, { sequenceId: seq.id, contactId: c.id });
    expect((await h.call("POST", "/enrollments", { token: a.token, body: { sequenceId: seq.id, contactId: c.id } })).status).toBe(409);
    await h.ok("PUT", `/sequences/${seq.id}`, a.token, { name: seq.name, active: false, steps: seq.steps, version: seq.version });
    const c2 = await h.ok("POST", "/contacts", a.token, { firstName: "Tom", lastName: "", email: "tom@acme.example", phone: "", title: "" });
    expect((await h.call("POST", "/enrollments", { token: a.token, body: { sequenceId: seq.id, contactId: c2.id } })).json.error.code).toBe("sequence_paused");
  });

  it("follow-up rules create one task per stalled deal, and again only after new activity goes quiet", async () => {
    const { h, a, co, relogin } = await setup();
    const deal = await h.ok("POST", "/deals", a.token, { name: "Acme rollout", amountMinor: 1_000_000, closeDate: "2027-02-01", companyId: co.id });
    const lead = await h.ok("POST", "/leads", a.token, { firstName: "Sam", lastName: "", email: "sam@x.example", phone: "", title: "", companyName: "X", industry: "", employees: null, country: "", source: "" });
    h.clock.advanceDays(15);
    await relogin();
    let r = await h.ok("POST", "/automation/run", a.token);
    const titles = (await h.ok("GET", "/tasks", a.token)).items.map((t: { title: string }) => t.title);
    expect(titles).toEqual(expect.arrayContaining([expect.stringContaining("Acme rollout"), expect.stringContaining("Sam")]));
    expect(r.tasks).toBe(2);
    r = await h.ok("POST", "/automation/run", a.token);
    expect(r.tasks).toBe(0);
    await h.ok("POST", "/activities", a.token, { type: "call", subject: "Check-in", body: "", dealId: deal.id });
    h.clock.advanceDays(15);
    await relogin();
    r = await h.ok("POST", "/automation/run", a.token);
    expect(r.tasks).toBe(1);
    expect(lead.id).toBeTruthy();
  });

  it("notifies an owner when a deal is reassigned, and marks notifications read", async () => {
    const { h, a } = await setup();
    const rep = await h.addUser(a.token, "rep@helio.example", "rep");
    await h.ok("POST", "/deals", a.token, { name: "Handover", amountMinor: 1, closeDate: "2026-12-01", ownerId: rep.userId });
    const n = await h.ok("GET", "/notifications", rep.token);
    expect(n.unread).toBe(1);
    expect(n.items[0].text).toMatch(/Handover/);
    expect((await h.ok("POST", "/notifications/read", rep.token, {})).unread).toBe(0);
  });
});
