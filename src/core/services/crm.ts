// Companies, contacts, leads and activities.
import { AppError } from "../errors.ts";
import type { Ctx, Fields } from "../context.ts";
import { audit, checkOwner, insert, isManager, load, notify, patchDoc, requireOwnerOrManager } from "../context.ts";
import type { Activity, Company, Contact, Lead } from "../types.ts";
import { scoreLead } from "./scoring.ts";

export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export function paginate<T>(items: T[], page = 1, pageSize = 50): Page<T> {
  const size = Math.min(Math.max(pageSize, 1), 200);
  return { items: items.slice((page - 1) * size, page * size), total: items.length, page, pageSize: size };
}
const text = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" ").toLowerCase();
const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

/** Checks that a linked record exists in this tenant (never another tenant's). */
export function linked(ctx: Ctx, table: "companies" | "contacts" | "deals" | "leads", id: string | null | undefined, field: string): string | null {
  if (!id) return null;
  if (!ctx.store.get(table, ctx.tenant.id, id)) throw new AppError("invalid_link", "The linked record does not exist.", 400, field);
  return id;
}

// ---- companies ----------------------------------------------------------------------------------------

export type CompanyInput = Omit<Fields<"companies">, "ownerId"> & { ownerId?: string };

export function listCompanies(ctx: Ctx, q: { q?: string; ownerId?: string; page?: number; pageSize?: number }) {
  const all = ctx.store.find("companies", ctx.tenant.id, q.ownerId ? { ownerId: q.ownerId } : undefined)
    .filter((c) => !q.q || text(c.name, c.domain, c.industry, c.country).includes(q.q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  return paginate(all, q.page, q.pageSize);
}

export function createCompany(ctx: Ctx, input: CompanyInput): Company {
  const dup = ctx.store.find("companies", ctx.tenant.id).find((c) => c.name.toLowerCase() === input.name.toLowerCase());
  if (dup) throw new AppError("duplicate_company", `${dup.name} already exists.`, 409, "name");
  const c = insert(ctx, "companies", "com", { ...input, ownerId: checkOwner(ctx, input.ownerId) });
  audit(ctx, "create", "company", c.id, `Created company ${c.name}`);
  return c;
}

export function updateCompany(ctx: Ctx, id: string, patch: Partial<CompanyInput>, version?: number) {
  const cur = load(ctx, "companies", id, "Company");
  requireOwnerOrManager(ctx, cur);
  if (patch.ownerId !== undefined) checkOwner(ctx, patch.ownerId);
  const { doc, changes } = patchDoc(ctx, "companies", cur, patch, version);
  if (changes.length) audit(ctx, "update", "company", id, `Updated company ${doc.name}`, changes);
  if (patch.ownerId && patch.ownerId !== cur.ownerId) notify(ctx, patch.ownerId, "assigned", `${ctx.user.name} assigned you the company ${doc.name}`, `/companies/${id}`);
  return doc;
}

export function deleteCompany(ctx: Ctx, id: string) {
  const cur = load(ctx, "companies", id, "Company");
  requireOwnerOrManager(ctx, cur);
  const contacts = ctx.store.find("contacts", ctx.tenant.id, { companyId: id }).length;
  const deals = ctx.store.find("deals", ctx.tenant.id, { companyId: id }).length;
  if (contacts || deals) throw new AppError("in_use", `${cur.name} still has ${contacts} contact(s) and ${deals} deal(s). Move or delete them first.`, 409);
  ctx.store.remove("companies", ctx.tenant.id, id);
  audit(ctx, "delete", "company", id, `Deleted company ${cur.name}`);
}

export function companyDetail(ctx: Ctx, id: string) {
  const company = load(ctx, "companies", id, "Company");
  const t = ctx.tenant.id;
  return {
    company,
    contacts: ctx.store.find("contacts", t, { companyId: id }),
    deals: ctx.store.find("deals", t, { companyId: id }),
    activities: ctx.store.find("activities", t, { companyId: id }).sort((a, b) => b.at.localeCompare(a.at)),
  };
}

// ---- contacts -----------------------------------------------------------------------------------------

export type ContactInput = Omit<Fields<"contacts">, "ownerId"> & { ownerId?: string };

function uniqueEmail(ctx: Ctx, email: string, exceptId?: string) {
  if (!email) return;
  const dup = ctx.store.find("contacts", ctx.tenant.id, { email: email.toLowerCase() }).find((c) => c.id !== exceptId);
  if (dup) throw new AppError("duplicate_email", `${fullName(dup)} already uses this e-mail.`, 409, "email");
}

export function listContacts(ctx: Ctx, q: { q?: string; companyId?: string; ownerId?: string; page?: number; pageSize?: number }) {
  const companies = new Map(ctx.store.find("companies", ctx.tenant.id).map((c) => [c.id, c.name]));
  const where: Record<string, string> = {};
  if (q.companyId) where.companyId = q.companyId;
  if (q.ownerId) where.ownerId = q.ownerId;
  const all = ctx.store.find("contacts", ctx.tenant.id, where)
    .map((c) => ({ ...c, companyName: c.companyId ? companies.get(c.companyId) ?? "" : "" }))
    .filter((c) => !q.q || text(fullName(c), c.email, c.title, c.companyName).includes(q.q.toLowerCase()))
    .sort((a, b) => fullName(a).localeCompare(fullName(b)));
  return paginate(all, q.page, q.pageSize);
}

export function createContact(ctx: Ctx, input: ContactInput): Contact {
  const email = input.email.toLowerCase();
  uniqueEmail(ctx, email);
  const c = insert(ctx, "contacts", "con", { ...input, email, companyId: linked(ctx, "companies", input.companyId, "companyId"), ownerId: checkOwner(ctx, input.ownerId) });
  audit(ctx, "create", "contact", c.id, `Created contact ${fullName(c)}`);
  return c;
}

export function updateContact(ctx: Ctx, id: string, patch: Partial<ContactInput>, version?: number) {
  const cur = load(ctx, "contacts", id, "Contact");
  requireOwnerOrManager(ctx, cur);
  if (patch.email !== undefined) { patch = { ...patch, email: patch.email.toLowerCase() }; uniqueEmail(ctx, patch.email!, id); }
  if (patch.companyId !== undefined) linked(ctx, "companies", patch.companyId, "companyId");
  if (patch.ownerId !== undefined) checkOwner(ctx, patch.ownerId);
  const { doc, changes } = patchDoc(ctx, "contacts", cur, patch, version);
  if (changes.length) audit(ctx, "update", "contact", id, `Updated contact ${fullName(doc)}`, changes);
  if (patch.doNotEmail && !cur.doNotEmail) stopEnrollments(ctx, { contactId: id }, "Contact opted out of e-mail");
  return doc;
}

export function deleteContact(ctx: Ctx, id: string) {
  const cur = load(ctx, "contacts", id, "Contact");
  requireOwnerOrManager(ctx, cur);
  for (const d of ctx.store.find("deals", ctx.tenant.id).filter((d) => d.contactIds.includes(id))) {
    patchDoc(ctx, "deals", d, { contactIds: d.contactIds.filter((c) => c !== id) });
  }
  stopEnrollments(ctx, { contactId: id }, "Contact deleted");
  ctx.store.remove("contacts", ctx.tenant.id, id);
  audit(ctx, "delete", "contact", id, `Deleted contact ${fullName(cur)}`);
}

export function contactDetail(ctx: Ctx, id: string) {
  const contact = load(ctx, "contacts", id, "Contact");
  const t = ctx.tenant.id;
  return {
    contact,
    company: contact.companyId ? ctx.store.get("companies", t, contact.companyId) ?? null : null,
    deals: ctx.store.find("deals", t).filter((d) => d.contactIds.includes(id)),
    activities: ctx.store.find("activities", t, { contactId: id }).sort((a, b) => b.at.localeCompare(a.at)),
    enrollments: ctx.store.find("enrollments", t, { contactId: id }),
    emails: ctx.store.find("emails", t, { contactId: id }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

/** Stops active sequence enrollments matching `where` (used on reply, opt-out, won/lost deals). */
export function stopEnrollments(ctx: Ctx, where: { contactId?: string; dealId?: string }, reason: string) {
  for (const e of ctx.store.find("enrollments", ctx.tenant.id, { ...where, status: "active" })) {
    patchDoc(ctx, "enrollments", e, { status: "stopped", stopReason: reason });
    audit(ctx, "update", "enrollment", e.id, `Sequence stopped: ${reason}`);
  }
}

// ---- leads --------------------------------------------------------------------------------------------

export type LeadInput = Omit<Fields<"leads">, "ownerId" | "score" | "grade" | "scoreReasons" | "converted" | "status"> & { ownerId?: string; status?: Lead["status"] };

export function rescore(ctx: Ctx, lead: Lead): Lead {
  const acts = ctx.store.find("activities", ctx.tenant.id, { leadId: lead.id });
  const s = scoreLead(lead, acts, ctx.tenant.scoring, ctx.now());
  if (s.score === lead.score && JSON.stringify(s.scoreReasons) === JSON.stringify(lead.scoreReasons)) return lead;
  return patchDoc(ctx, "leads", lead, s).doc;
}

export function rescoreAll(ctx: Ctx) {
  for (const l of ctx.store.find("leads", ctx.tenant.id)) if (l.status !== "converted") rescore(ctx, l);
}

export function listLeads(ctx: Ctx, q: { q?: string; status?: Lead["status"]; grade?: Lead["grade"]; ownerId?: string; sort?: "score" | "newest" | "name"; page?: number; pageSize?: number }) {
  const where: Record<string, string> = {};
  if (q.status) where.status = q.status;
  if (q.grade) where.grade = q.grade;
  if (q.ownerId) where.ownerId = q.ownerId;
  const all = ctx.store.find("leads", ctx.tenant.id, where)
    .filter((l) => !q.q || text(fullName(l), l.email, l.companyName, l.title, l.industry).includes(q.q.toLowerCase()))
    .sort((a, b) => q.sort === "name" ? fullName(a).localeCompare(fullName(b)) : q.sort === "newest" ? b.createdAt.localeCompare(a.createdAt) : b.score - a.score || b.createdAt.localeCompare(a.createdAt));
  return paginate(all, q.page, q.pageSize);
}

export function createLead(ctx: Ctx, input: LeadInput): Lead {
  const email = input.email.toLowerCase();
  if (email && ctx.store.find("leads", ctx.tenant.id, { email }).some((l) => l.status !== "converted")) {
    throw new AppError("duplicate_lead", "An open lead with this e-mail already exists.", 409, "email");
  }
  const base = { ...input, email, status: input.status ?? "new", ownerId: checkOwner(ctx, input.ownerId), converted: null };
  const s = scoreLead(base, [], ctx.tenant.scoring, ctx.now());
  const lead = insert(ctx, "leads", "led", { ...base, ...s });
  audit(ctx, "create", "lead", lead.id, `Created lead ${fullName(lead)} (${lead.companyName || "no company"}), score ${lead.score}`);
  if (lead.ownerId !== ctx.user.id) notify(ctx, lead.ownerId, "assigned", `${ctx.user.name} assigned you the lead ${fullName(lead)}`, `/leads/${lead.id}`);
  return lead;
}

export function updateLead(ctx: Ctx, id: string, patch: Partial<LeadInput>, version?: number) {
  const cur = load(ctx, "leads", id, "Lead");
  requireOwnerOrManager(ctx, cur);
  if (cur.status === "converted") throw new AppError("lead_converted", "This lead was converted; edit the contact instead.", 409);
  if (patch.status === "converted") throw new AppError("invalid_status", "Use Convert to turn a lead into a contact and deal.", 400, "status");
  if (patch.ownerId !== undefined) checkOwner(ctx, patch.ownerId);
  if (patch.email !== undefined) patch = { ...patch, email: patch.email.toLowerCase() };
  const { doc, changes } = patchDoc(ctx, "leads", cur, patch, version);
  const scored = rescore(ctx, doc);
  if (changes.length) audit(ctx, "update", "lead", id, `Updated lead ${fullName(doc)}`, changes);
  if (patch.ownerId && patch.ownerId !== cur.ownerId) notify(ctx, patch.ownerId, "assigned", `${ctx.user.name} assigned you the lead ${fullName(doc)}`, `/leads/${id}`);
  return scored;
}

export function deleteLead(ctx: Ctx, id: string) {
  const cur = load(ctx, "leads", id, "Lead");
  requireOwnerOrManager(ctx, cur);
  ctx.store.remove("leads", ctx.tenant.id, id);
  audit(ctx, "delete", "lead", id, `Deleted lead ${fullName(cur)}`);
}

export function leadDetail(ctx: Ctx, id: string) {
  const lead = load(ctx, "leads", id, "Lead");
  return { lead, activities: ctx.store.find("activities", ctx.tenant.id, { leadId: id }).sort((a, b) => b.at.localeCompare(a.at)), tasks: ctx.store.find("tasks", ctx.tenant.id, { leadId: id }) };
}

export interface ConvertInput { companyId?: string; createDeal: boolean; dealName?: string; amountMinor?: number; closeDate?: string; pipelineId?: string }

/**
 * Turns a qualified lead into a contact, links or creates the company, optionally opens a deal, and moves
 * the lead's history to the contact. All in one transaction.
 */
export function convertLead(ctx: Ctx, id: string, input: ConvertInput, openDeal: (ctx: Ctx, d: { name: string; amountMinor: number; closeDate: string; companyId: string; contactIds: string[]; ownerId: string; pipelineId?: string }) => { id: string }) {
  const lead = load(ctx, "leads", id, "Lead");
  requireOwnerOrManager(ctx, lead);
  if (lead.status === "converted") throw new AppError("lead_converted", "This lead was already converted.", 409);
  if (lead.status === "unqualified") throw new AppError("lead_unqualified", "Mark the lead as qualified (or working) before converting it.", 409);
  let companyId = input.companyId ? linked(ctx, "companies", input.companyId, "companyId")! : null;
  if (!companyId) {
    const name = lead.companyName || `${fullName(lead)} (individual)`;
    const existing = ctx.store.find("companies", ctx.tenant.id).find((c) => c.name.toLowerCase() === name.toLowerCase());
    companyId = existing?.id ?? createCompany(ctx, { name, domain: lead.email.split("@")[1] ?? "", industry: lead.industry, employees: lead.employees, country: lead.country, notes: "", ownerId: lead.ownerId }).id;
  }
  const email = lead.email.toLowerCase();
  const existingContact = email ? ctx.store.find("contacts", ctx.tenant.id, { email })[0] : undefined;
  const contactId = existingContact?.id ?? createContact(ctx, {
    firstName: lead.firstName, lastName: lead.lastName, email, phone: lead.phone, title: lead.title, companyId, doNotEmail: false, ownerId: lead.ownerId,
  }).id;
  let dealId: string | null = null;
  if (input.createDeal) {
    if (!input.dealName || input.amountMinor === undefined || !input.closeDate) throw new AppError("invalid_input", "A deal needs a name, an amount and a close date.", 400, "dealName");
    dealId = openDeal(ctx, { name: input.dealName, amountMinor: input.amountMinor, closeDate: input.closeDate, companyId, contactIds: [contactId], ownerId: lead.ownerId, ...(input.pipelineId ? { pipelineId: input.pipelineId } : {}) }).id;
  }
  for (const a of ctx.store.find("activities", ctx.tenant.id, { leadId: id })) patchDoc(ctx, "activities", a, { contactId, companyId, dealId: a.dealId ?? dealId });
  for (const t of ctx.store.find("tasks", ctx.tenant.id, { leadId: id })) patchDoc(ctx, "tasks", t, { contactId, dealId: t.dealId ?? dealId });
  const { doc } = patchDoc(ctx, "leads", lead, { status: "converted", converted: { companyId, contactId, dealId } });
  audit(ctx, "convert", "lead", id, `Converted lead ${fullName(lead)}${dealId ? " and opened a deal" : ""}`);
  return doc;
}

// ---- activities ---------------------------------------------------------------------------------------

export type ActivityInput = Omit<Fields<"activities">, "userId" | "at"> & { at?: string };

export function logActivity(ctx: Ctx, input: ActivityInput): Activity {
  const links = {
    dealId: linked(ctx, "deals", input.dealId, "dealId"),
    contactId: linked(ctx, "contacts", input.contactId, "contactId"),
    companyId: linked(ctx, "companies", input.companyId, "companyId"),
    leadId: linked(ctx, "leads", input.leadId, "leadId"),
  };
  if (!links.dealId && !links.contactId && !links.companyId && !links.leadId) throw new AppError("invalid_link", "Link the activity to a deal, contact, company or lead.", 400, "dealId");
  const at = input.at ?? ctx.now().toISOString();
  if (Date.parse(at) > ctx.now().getTime() + 5 * 60_000) throw new AppError("invalid_input", "An activity cannot be in the future. Use a task to plan it.", 400, "at");
  // A deal's company is implied: fill it in so the company timeline is complete.
  if (links.dealId && !links.companyId) links.companyId = ctx.store.get("deals", ctx.tenant.id, links.dealId)!.companyId;
  if (links.contactId && !links.companyId) links.companyId = ctx.store.get("contacts", ctx.tenant.id, links.contactId)!.companyId;
  const a = insert(ctx, "activities", "act", { ...input, ...links, at, userId: ctx.user.id });
  if (links.dealId) {
    const d = ctx.store.get("deals", ctx.tenant.id, links.dealId)!;
    if (!d.lastActivityAt || d.lastActivityAt < at) patchDoc(ctx, "deals", d, { lastActivityAt: at });
  }
  if (links.leadId) {
    const l = ctx.store.get("leads", ctx.tenant.id, links.leadId)!;
    const next = l.status === "new" && a.type !== "note" ? patchDoc(ctx, "leads", l, { status: "working" }).doc : l;
    rescore(ctx, next);
  }
  if (a.type === "reply" && links.contactId) stopEnrollments(ctx, { contactId: links.contactId }, "Contact replied");
  audit(ctx, "create", "activity", a.id, `Logged ${a.type}: ${a.subject}`);
  return a;
}

export function deleteActivity(ctx: Ctx, id: string) {
  const a = load(ctx, "activities", id, "Activity");
  if (!isManager(ctx) && a.userId !== ctx.user.id) throw new AppError("forbidden", "You can only delete activities you logged.", 403);
  ctx.store.remove("activities", ctx.tenant.id, id);
  audit(ctx, "delete", "activity", id, `Deleted ${a.type}: ${a.subject}`);
}
