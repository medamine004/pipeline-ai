// E-mail templates, sequences (timed e-mail and task steps), follow-up rules, e-mail sending and
// in-app notifications. The scheduler (`runAutomation`) is idempotent: running it twice creates nothing twice.
import { AppError } from "../errors.ts";
import type { Ctx, Env, Fields } from "../context.ts";
import { addDays, audit, daysBetween, insert, isManager, load, patchDoc, requireOwnerOrManager, requireRole, today } from "../context.ts";
import type { Email, PublicUser, Sequence, SequenceStep, Tenant } from "../types.ts";
import { linked, paginate } from "./crm.ts";
import { createTask } from "./sales.ts";

// ---- templates ----------------------------------------------------------------------------------------

export const MERGE_FIELDS = ["contact.firstName", "contact.lastName", "contact.title", "company.name", "deal.name", "me.name", "me.email", "me.company"] as const;
const PLACEHOLDER = /\{\{\s*([a-zA-Z.]+)\s*\}\}/g;

export function checkTemplate(subject: string, body: string) {
  for (const [field, text] of [["subject", subject], ["body", body]] as const) {
    for (const m of text.matchAll(PLACEHOLDER)) {
      if (!(MERGE_FIELDS as readonly string[]).includes(m[1]!)) throw new AppError("unknown_merge_field", `Unknown merge field {{${m[1]}}}. Use one of: ${MERGE_FIELDS.map((f) => `{{${f}}}`).join(", ")}.`, 400, field);
    }
  }
}

export function render(ctx: Ctx, text: string, ids: { contactId?: string | null; dealId?: string | null }, sender: PublicUser = ctx.user) {
  const t = ctx.tenant.id;
  const contact = ids.contactId ? ctx.store.get("contacts", t, ids.contactId) : undefined;
  const deal = ids.dealId ? ctx.store.get("deals", t, ids.dealId) : undefined;
  const companyId = deal?.companyId ?? contact?.companyId;
  const company = companyId ? ctx.store.get("companies", t, companyId) : undefined;
  const values: Record<string, string | undefined> = {
    "contact.firstName": contact?.firstName, "contact.lastName": contact?.lastName, "contact.title": contact?.title,
    "company.name": company?.name, "deal.name": deal?.name, "me.name": sender.name, "me.email": sender.email, "me.company": ctx.tenant.name,
  };
  const missing = new Set<string>();
  const out = text.replace(PLACEHOLDER, (_m, k: string) => { const v = values[k]; if (!v) missing.add(k); return v ?? ""; });
  return { text: out, missing: [...missing] };
}

export const listTemplates = (ctx: Ctx) => ctx.store.find("templates", ctx.tenant.id).sort((a, b) => a.name.localeCompare(b.name));

export function saveTemplate(ctx: Ctx, input: { name: string; subject: string; body: string }, id?: string, version?: number) {
  requireRole(ctx, "admin", "manager");
  checkTemplate(input.subject, input.body);
  if (!id) { const t = insert(ctx, "templates", "tpl", input); audit(ctx, "create", "template", t.id, `Created template ${t.name}`); return t; }
  const { doc, changes } = patchDoc(ctx, "templates", load(ctx, "templates", id, "Template"), input, version);
  if (changes.length) audit(ctx, "update", "template", id, `Updated template ${doc.name}`, changes);
  return doc;
}

export function deleteTemplate(ctx: Ctx, id: string) {
  requireRole(ctx, "admin", "manager");
  const cur = load(ctx, "templates", id, "Template");
  const used = ctx.store.find("sequences", ctx.tenant.id).filter((s) => s.steps.some((st) => st.templateId === id));
  if (used.length) throw new AppError("in_use", `Used by the sequence ${used[0]!.name}.`, 409);
  ctx.store.remove("templates", ctx.tenant.id, id);
  audit(ctx, "delete", "template", id, `Deleted template ${cur.name}`);
}

// ---- sequences ----------------------------------------------------------------------------------------

export type StepInput = { id?: string; day: number; kind: SequenceStep["kind"]; templateId?: string | null; taskTitle?: string };

function checkSteps(ctx: Ctx, steps: StepInput[], existing: SequenceStep[] = []): SequenceStep[] {
  const known = new Set(existing.map((s) => s.id));
  const out = steps.map((s, i) => {
    if (s.kind === "email" && (!s.templateId || !ctx.store.get("templates", ctx.tenant.id, s.templateId))) throw new AppError("invalid_step", `Step ${i + 1}: choose a template.`, 400, `steps[${i}].templateId`);
    if (s.kind === "task" && !s.taskTitle?.trim()) throw new AppError("invalid_step", `Step ${i + 1}: give the task a title.`, 400, `steps[${i}].taskTitle`);
    return { id: s.id && known.has(s.id) ? s.id : ctx.newId("stp"), day: s.day, kind: s.kind, templateId: s.kind === "email" ? s.templateId! : null, taskTitle: s.kind === "task" ? s.taskTitle!.trim() : "" };
  });
  return out.sort((a, b) => a.day - b.day);
}

export function listSequences(ctx: Ctx) {
  const enr = ctx.store.find("enrollments", ctx.tenant.id);
  return ctx.store.find("sequences", ctx.tenant.id).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({
    ...s, active_: enr.filter((e) => e.sequenceId === s.id && e.status === "active").length, completed: enr.filter((e) => e.sequenceId === s.id && e.status === "completed").length,
  }));
}

export function saveSequence(ctx: Ctx, input: { name: string; active: boolean; steps: StepInput[] }, id?: string, version?: number) {
  requireRole(ctx, "admin", "manager");
  if (!id) { const s = insert(ctx, "sequences", "seq", { name: input.name, active: input.active, steps: checkSteps(ctx, input.steps) }); audit(ctx, "create", "sequence", s.id, `Created sequence ${s.name}`); return s; }
  const cur = load(ctx, "sequences", id, "Sequence");
  const { doc, changes } = patchDoc(ctx, "sequences", cur, { name: input.name, active: input.active, steps: checkSteps(ctx, input.steps, cur.steps) }, version);
  if (changes.length) audit(ctx, "update", "sequence", id, `Updated sequence ${doc.name}`, changes.map((c) => (c.field === "steps" ? { field: "steps", from: `${cur.steps.length} steps`, to: `${doc.steps.length} steps` } : c)));
  return doc;
}

export function enroll(ctx: Ctx, input: { sequenceId: string; contactId: string; dealId?: string | null }) {
  const seq = load(ctx, "sequences", input.sequenceId, "Sequence");
  if (!seq.active) throw new AppError("sequence_paused", "This sequence is paused.", 409);
  const contact = load(ctx, "contacts", input.contactId, "Contact");
  requireOwnerOrManager(ctx, contact);
  if (contact.doNotEmail && seq.steps.some((s) => s.kind === "email")) throw new AppError("do_not_email", "This contact does not want e-mail.", 409);
  if (!contact.email && seq.steps.some((s) => s.kind === "email")) throw new AppError("no_email", "This contact has no e-mail address.", 409);
  if (ctx.store.find("enrollments", ctx.tenant.id, { contactId: contact.id, status: "active" }).length) throw new AppError("already_enrolled", "This contact is already in an active sequence.", 409);
  const e = insert(ctx, "enrollments", "enr", {
    sequenceId: seq.id, contactId: contact.id, dealId: linked(ctx, "deals", input.dealId, "dealId"), ownerId: contact.ownerId,
    startedAt: ctx.now().toISOString(), status: "active", stopReason: "", doneSteps: [],
  });
  audit(ctx, "create", "enrollment", e.id, `Enrolled ${contact.firstName} ${contact.lastName} in ${seq.name}`);
  return e;
}

export function stopEnrollment(ctx: Ctx, id: string, reason = "Stopped by user") {
  const e = load(ctx, "enrollments", id, "Enrollment");
  requireOwnerOrManager(ctx, e);
  if (e.status !== "active") return e;
  const { doc } = patchDoc(ctx, "enrollments", e, { status: "stopped", stopReason: reason });
  audit(ctx, "update", "enrollment", id, `Sequence stopped: ${reason}`);
  return doc;
}

// ---- e-mail -------------------------------------------------------------------------------------------

export function listEmails(ctx: Ctx, f: { status?: Email["status"]; mine?: boolean; page?: number; pageSize?: number }) {
  const where: Record<string, string> = {};
  if (f.status) where.status = f.status;
  if (f.mine || !isManager(ctx)) where.createdBy = ctx.user.id;
  return paginate(ctx.store.find("emails", ctx.tenant.id, where).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), f.page, f.pageSize);
}

export function draftEmail(ctx: Ctx, input: { contactId: string; dealId?: string | null; templateId?: string; subject?: string; body?: string }, origin: Email["origin"] = "manual") {
  const contact = load(ctx, "contacts", input.contactId, "Contact");
  if (!contact.email) throw new AppError("no_email", "This contact has no e-mail address.", 409, "contactId");
  const dealId = linked(ctx, "deals", input.dealId, "dealId");
  let subject = input.subject ?? "";
  let body = input.body ?? "";
  if (input.templateId) {
    const tpl = load(ctx, "templates", input.templateId, "Template");
    subject = render(ctx, tpl.subject, { contactId: contact.id, dealId }).text;
    body = render(ctx, tpl.body, { contactId: contact.id, dealId }).text;
  }
  if (!subject.trim() || !body.trim()) throw new AppError("invalid_input", "Write a subject and a message, or choose a template.", 400, "subject");
  const e = insert(ctx, "emails", "eml", {
    to: contact.email, toName: `${contact.firstName} ${contact.lastName}`, subject, body, status: "draft", contactId: contact.id, dealId,
    enrollmentId: null, stepId: null, createdBy: ctx.user.id, origin, sentAt: null, error: "",
  });
  audit(ctx, "create", "email", e.id, `Drafted e-mail "${subject}" to ${e.toName}`);
  return e;
}

export function updateEmail(ctx: Ctx, id: string, patch: { subject?: string; body?: string }, version?: number) {
  const e = load(ctx, "emails", id, "E-mail");
  if (e.createdBy !== ctx.user.id && !isManager(ctx)) throw new AppError("forbidden", "You can only edit your own e-mails.", 403);
  if (e.status !== "draft" && e.status !== "not_sent" && e.status !== "failed") throw new AppError("email_locked", "This e-mail was already sent.", 409);
  return patchDoc(ctx, "emails", e, patch, version).doc;
}

export function deleteEmail(ctx: Ctx, id: string) {
  const e = load(ctx, "emails", id, "E-mail");
  if (e.createdBy !== ctx.user.id && !isManager(ctx)) throw new AppError("forbidden", "You can only delete your own e-mails.", 403);
  if (e.status === "sent" || e.status === "queued") throw new AppError("email_locked", "Sent e-mails are kept for the record.", 409);
  ctx.store.remove("emails", ctx.tenant.id, id);
  audit(ctx, "delete", "email", id, `Deleted e-mail draft "${e.subject}"`);
}

/**
 * Sends a draft. With no mail service configured, nothing is sent: the e-mail is marked "not sent" and
 * the user is told to send it from their own mailbox. A sent e-mail is logged on the contact and deal.
 */
export async function sendEmail(ctx: Ctx, id: string): Promise<Email> {
  const e = ctx.store.transaction(() => {
    const cur = load(ctx, "emails", id, "E-mail");
    if (cur.createdBy !== ctx.user.id && !isManager(ctx)) throw new AppError("forbidden", "You can only send your own e-mails.", 403);
    if (cur.status === "sent" || cur.status === "queued") throw new AppError("email_locked", "This e-mail was already sent.", 409);
    const contact = cur.contactId ? ctx.store.get("contacts", ctx.tenant.id, cur.contactId) : undefined;
    if (contact?.doNotEmail) throw new AppError("do_not_email", "This contact does not want e-mail.", 409);
    if (!ctx.mailer || !ctx.config.mailFrom) {
      return patchDoc(ctx, "emails", cur, { status: "not_sent", error: "No e-mail service is configured on this server. Copy the text and send it from your own mailbox." }).doc;
    }
    return patchDoc(ctx, "emails", cur, { status: "queued", error: "" }).doc;
  });
  if (e.status === "not_sent") return e;
  return deliver(ctx, e, ctx.user);
}

async function deliver(ctx: Ctx, e: Email, sender: PublicUser): Promise<Email> {
  let error = "";
  try {
    await ctx.mailer!.send({ to: e.to, toName: e.toName, subject: e.subject, text: e.body, from: ctx.config.mailFrom });
  } catch (err) {
    error = err instanceof Error ? err.message.slice(0, 300) : "Sending failed.";
  }
  return ctx.store.transaction(() => {
    const cur = load(ctx, "emails", e.id, "E-mail");
    if (error) {
      audit(ctx, "update", "email", e.id, `E-mail to ${e.toName} failed: ${error}`);
      return patchDoc(ctx, "emails", cur, { status: "failed", error }).doc;
    }
    const at = ctx.now().toISOString();
    const sent = patchDoc(ctx, "emails", cur, { status: "sent", sentAt: at, error: "" }).doc;
    const contact = e.contactId ? ctx.store.get("contacts", ctx.tenant.id, e.contactId) : undefined;
    insert(ctx, "activities", "act", { type: "email", subject: e.subject, body: e.body, at, userId: sender.id, dealId: e.dealId, contactId: e.contactId, companyId: contact?.companyId ?? null, leadId: null });
    if (e.dealId) { const d = ctx.store.get("deals", ctx.tenant.id, e.dealId); if (d) patchDoc(ctx, "deals", d, { lastActivityAt: at }); }
    audit(ctx, "update", "email", e.id, `Sent e-mail "${e.subject}" to ${e.toName}`);
    return sent;
  });
}

// ---- follow-up rules ----------------------------------------------------------------------------------

export const listRules = (ctx: Ctx) => ctx.store.find("rules", ctx.tenant.id).sort((a, b) => a.name.localeCompare(b.name));

export function saveRule(ctx: Ctx, input: Fields<"rules">, id?: string, version?: number) {
  requireRole(ctx, "admin", "manager");
  if (!id) { const r = insert(ctx, "rules", "rul", input); audit(ctx, "create", "rule", r.id, `Created follow-up rule ${r.name}`); return r; }
  const { doc, changes } = patchDoc(ctx, "rules", load(ctx, "rules", id, "Rule"), input, version);
  if (changes.length) audit(ctx, "update", "rule", id, `Updated follow-up rule ${doc.name}`, changes);
  return doc;
}

export function deleteRule(ctx: Ctx, id: string) {
  requireRole(ctx, "admin", "manager");
  const cur = load(ctx, "rules", id, "Rule");
  ctx.store.remove("rules", ctx.tenant.id, id);
  audit(ctx, "delete", "rule", id, `Deleted follow-up rule ${cur.name}`);
}

// ---- scheduler ----------------------------------------------------------------------------------------

const SYSTEM = (tenantId: string): PublicUser => ({ id: "system", tenantId, name: "Automation", email: "", role: "admin", active: true, quotaMinor: 0, version: 1, createdAt: "", updatedAt: "" });

/** Fires once per (rule, target, state). The target key includes the state, so a deal that goes quiet again is flagged again. */
function fireOnce(ctx: Ctx, ruleId: string, targetId: string, create: () => void) {
  if (ctx.store.find("rule_firings", ctx.tenant.id, { ruleId, targetId }).length) return false;
  insert(ctx, "rule_firings", "rf", { ruleId, targetId });
  create();
  return true;
}

export interface AutomationResult { tasks: number; emailsQueued: number; drafts: number; completed: number; stopped: number }

function runTenant(ctx: Ctx, result: AutomationResult): Email[] {
  const t = ctx.tenant.id;
  const d = today(ctx);
  const nowIso = ctx.now().toISOString();
  for (const rule of ctx.store.find("rules", t, { active: true })) {
    if (rule.kind === "stalled_deal") {
      for (const deal of ctx.store.find("deals", t, { status: "open" })) {
        const since = deal.lastActivityAt ?? deal.createdAt;
        if (daysBetween(since, nowIso) < rule.days) continue;
        if (fireOnce(ctx, rule.id, `${deal.id}@${since}`, () => createTask(ctx, { title: `${rule.taskTitle}: ${deal.name}`, due: d, priority: "high", ownerId: deal.ownerId, dealId: deal.id }, `rule:${rule.id}`))) result.tasks++;
      }
    } else if (rule.kind === "uncontacted_lead") {
      for (const lead of ctx.store.find("leads", t, { status: "new" })) {
        if (daysBetween(lead.createdAt, nowIso) < rule.days || ctx.store.find("activities", t, { leadId: lead.id }).length) continue;
        if (fireOnce(ctx, rule.id, lead.id, () => createTask(ctx, { title: `${rule.taskTitle}: ${lead.firstName} ${lead.lastName}`, due: d, ownerId: lead.ownerId, leadId: lead.id }, `rule:${rule.id}`))) result.tasks++;
      }
    } else {
      for (const deal of ctx.store.find("deals", t, { status: "open" })) {
        if (deal.closeDate >= addDays(d, 1 - rule.days)) continue;
        if (fireOnce(ctx, rule.id, `${deal.id}@${deal.closeDate}`, () => createTask(ctx, { title: `${rule.taskTitle}: ${deal.name}`, due: d, ownerId: deal.ownerId, dealId: deal.id }, `rule:${rule.id}`))) result.tasks++;
      }
    }
  }
  const toSend: Email[] = [];
  const sequences = new Map(ctx.store.find("sequences", t).map((s) => [s.id, s] as [string, Sequence]));
  for (const enr of ctx.store.find("enrollments", t, { status: "active" })) {
    const seq = sequences.get(enr.sequenceId);
    const contact = ctx.store.get("contacts", t, enr.contactId);
    const owner = ctx.store.get("users", t, enr.ownerId);
    if (!seq || !seq.active || !contact || !owner?.active) continue;
    let cur = enr;
    for (const step of seq.steps) {
      if (cur.doneSteps.includes(step.id)) continue;
      if (Date.parse(cur.startedAt) + step.day * 86_400_000 > ctx.now().getTime()) break;
      if (step.kind === "email") {
        if (contact.doNotEmail || !contact.email) {
          cur = patchDoc(ctx, "enrollments", cur, { status: "stopped", stopReason: contact.doNotEmail ? "Contact opted out of e-mail" : "Contact has no e-mail address" }).doc;
          result.stopped++;
          break;
        }
        const tpl = step.templateId ? ctx.store.get("templates", t, step.templateId) : undefined;
        if (!tpl) { cur = patchDoc(ctx, "enrollments", cur, { status: "stopped", stopReason: "Template deleted" }).doc; result.stopped++; break; }
        const sender = { ...owner, passwordHash: undefined } as unknown as PublicUser;
        const canSend = !!ctx.mailer && !!ctx.config.mailFrom;
        const email = insert(ctx, "emails", "eml", {
          to: contact.email, toName: `${contact.firstName} ${contact.lastName}`,
          subject: render(ctx, tpl.subject, { contactId: contact.id, dealId: cur.dealId }, sender).text,
          body: render(ctx, tpl.body, { contactId: contact.id, dealId: cur.dealId }, sender).text,
          status: canSend ? "queued" : "draft", contactId: contact.id, dealId: cur.dealId, enrollmentId: cur.id, stepId: step.id,
          createdBy: owner.id, origin: "sequence", sentAt: null, error: "",
        });
        if (canSend) { toSend.push(email); result.emailsQueued++; }
        else {
          createTask(ctx, { title: `Send the "${seq.name}" e-mail to ${contact.firstName} ${contact.lastName} (draft ready)`, due: d, ownerId: owner.id, contactId: contact.id, dealId: cur.dealId }, `sequence:${seq.id}`);
          result.drafts++;
        }
      } else {
        createTask(ctx, { title: step.taskTitle, due: d, ownerId: owner.id, contactId: contact.id, dealId: cur.dealId }, `sequence:${seq.id}`);
        result.tasks++;
      }
      cur = patchDoc(ctx, "enrollments", cur, { doneSteps: [...cur.doneSteps, step.id] }).doc;
    }
    if (cur.status === "active" && seq.steps.every((s) => cur.doneSteps.includes(s.id))) {
      patchDoc(ctx, "enrollments", cur, { status: "completed" });
      result.completed++;
    }
  }
  return toSend;
}

/** Runs follow-up rules and due sequence steps for every tenant, then delivers queued e-mail. */
export async function runAutomation(env: Env): Promise<AutomationResult> {
  const result: AutomationResult = { tasks: 0, emailsQueued: 0, drafts: 0, completed: 0, stopped: 0 };
  for (const tenant of env.store.findAcrossTenants("tenants", {}) as Tenant[]) {
    const ctx: Ctx = { ...env, tenant, user: SYSTEM(tenant.id) };
    const queued = env.store.transaction(() => runTenant(ctx, result));
    for (const e of queued) {
      const owner = env.store.get("users", tenant.id, e.createdBy);
      await deliver(ctx, e, owner ? ({ ...owner, passwordHash: undefined } as unknown as PublicUser) : ctx.user);
    }
  }
  return result;
}

// ---- notifications ------------------------------------------------------------------------------------

export function myNotifications(ctx: Ctx) {
  const all = ctx.store.find("notifications", ctx.tenant.id, { userId: ctx.user.id }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { unread: all.filter((n) => !n.read).length, items: all.slice(0, 50) };
}

export function markRead(ctx: Ctx, id?: string) {
  for (const n of ctx.store.find("notifications", ctx.tenant.id, { userId: ctx.user.id, read: false })) {
    if (!id || n.id === id) patchDoc(ctx, "notifications", n, { read: true });
  }
}
