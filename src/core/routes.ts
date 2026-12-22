// Every endpoint of the API. Importing this module registers the routes.
import { route } from "./api.ts";
import type { Ctx } from "./context.ts";
import { ROLE_LABEL, ROLE_SUMMARY, today } from "./context.ts";
import { AppError } from "./errors.ts";
import { s } from "./schema.ts";
import type { Schema } from "./schema.ts";
import { ROLES } from "./types.ts";
import type { ScoringWeights } from "./types.ts";
import * as auth from "./services/auth.ts";
import * as crm from "./services/crm.ts";
import * as sales from "./services/sales.ts";
import * as analytics from "./services/analytics.ts";
import * as auto from "./services/automation.ts";
import * as ai from "./ai/service.ts";

const id = s.id();
const optId = s.optional(s.nullable(s.id()));
const version = s.optional(s.int({ min: 1, max: 1_000_000_000, description: "The version you last read. The change is refused if the record changed since." }));
const page = { page: s.optional(s.int({ min: 1, max: 10_000 })), pageSize: s.optional(s.int({ min: 1, max: 200 })) };
const name = (max = 120) => s.string({ min: 1, max });
const text = (max: number) => s.string({ max });
const date = s.string({ min: 10, max: 10, format: "date" });
const money = s.int({ min: 0, max: 100_000_000_000, description: "Amount in minor units (cents)." });
const email = s.string({ max: 160, format: "email" });
const employees = s.nullable(s.int({ min: 1, max: 5_000_000 }));
const currency = s.enum(["USD", "EUR", "GBP", "CAD", "AED", "SAR", "TND"] as const);

/** Drops keys whose value is undefined, so optional fields that were not sent do not overwrite anything. */
function strip<T extends object>(o: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as never;
}
function withoutVersion<T extends { version?: number }>(b: T) {
  const { version: _v, ...rest } = b;
  return strip(rest);
}
/** The same fields, all optional (for PATCH bodies). */
function partial<S extends Record<string, Schema<unknown>>>(shape: S): { [K in keyof S]: Schema<unknown> & { optional: true } } {
  return Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional ? v : s.optional(v)])) as never;
}
/** A free-form map of label → points (lead sources). */
const pointsMap: Schema<Record<string, number>> = {
  optional: false,
  json: { type: "object", additionalProperties: { type: "integer", minimum: 0, maximum: 50 }, maxProperties: 30 },
  parse(v, path) {
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new AppError("invalid_input", `${path}: must be an object.`, 400, path);
    const entries = Object.entries(v as Record<string, unknown>);
    if (entries.length > 30) throw new AppError("invalid_input", `${path}: at most 30 entries.`, 400, path);
    return Object.fromEntries(entries.map(([k, n]) => [s.string({ min: 1, max: 60 }).parse(k, path), s.int({ min: 0, max: 50 }).parse(n, `${path}.${k}`)]));
  },
};
/** Stage id → stage id, used when removing stages that still hold deals. */
const idMap: Schema<Record<string, string>> = {
  optional: false,
  json: { type: "object", additionalProperties: { type: "string" } },
  parse(v, path) {
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new AppError("invalid_input", `${path}: must be an object.`, 400, path);
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [id.parse(k, path), id.parse(x, `${path}.${k}`)]));
  },
};

// ---- system and session --------------------------------------------------------------------------------

route({ method: "GET", path: "/health", tag: "System", summary: "Liveness check", auth: "public", run: () => ({ ok: true }) });
route({
  method: "GET", path: "/meta", tag: "System", summary: "Server capabilities (sign-up, AI, e-mail), roles and merge fields", auth: "public",
  run: (env) => ({
    signup: env.config.allowSignup, demo: env.config.demo, ai: env.ai ? { provider: env.ai.name, model: env.config.aiModel } : null, email: env.mailer ? env.mailer.label : null,
    roles: ROLES.map((r) => ({ role: r, label: ROLE_LABEL[r], summary: ROLE_SUMMARY[r] })), mergeFields: auto.MERGE_FIELDS,
  }),
});
route({
  method: "POST", path: "/auth/signup", tag: "Session", summary: "Create a company account and its first administrator", auth: "public",
  body: s.object({ company: name(80), currency, name: name(60), email, password: s.string({ min: 10, max: 200, trim: false }) }),
  run: (env, { body }) => auth.signup(env, body),
});
route({
  method: "POST", path: "/auth/login", tag: "Session", summary: "Sign in; returns a bearer token valid for 12 hours", auth: "public", status: 200,
  body: s.object({ email: s.string({ min: 1, max: 160 }), password: s.string({ min: 1, max: 200, trim: false }) }),
  run: (env, { body }) => auth.login(env, body.email, body.password),
});
route({ method: "POST", path: "/auth/logout", tag: "Session", summary: "End this session", status: 200, run: (ctx, { token }) => { auth.logout(ctx, token); return { ok: true }; } });
route({
  method: "POST", path: "/auth/password", tag: "Session", summary: "Change your own password (other sessions are signed out)", status: 200,
  body: s.object({ currentPassword: s.string({ min: 1, max: 200, trim: false }), newPassword: s.string({ min: 10, max: 200, trim: false }) }),
  run: (ctx, { body, token }) => { auth.changeOwnPassword(ctx, token, body.currentPassword, body.newPassword); return { ok: true }; },
});
route({ method: "GET", path: "/auth/me", tag: "Session", summary: "The signed-in user and company", run: (ctx) => ({ user: ctx.user, tenant: ctx.tenant }) });

// ---- team and settings ---------------------------------------------------------------------------------

const role = s.enum(ROLES);
route({ method: "GET", path: "/users", tag: "Team", summary: "Team members (all roles can read, to pick owners)", run: (ctx) => ({ users: auth.listUsers(ctx) }) });
route({
  method: "POST", path: "/users", tag: "Team", summary: "Add a team member", roles: ["admin"],
  body: s.object({ email, name: name(60), role, password: s.string({ min: 10, max: 200, trim: false }), quotaMinor: s.optional(money) }),
  run: (ctx, { body }) => ({ user: auth.createUser(ctx, body) }),
});
route({
  method: "PATCH", path: "/users/{id}", tag: "Team", summary: "Change a member's name, role, quota, password or access", roles: ["admin"],
  body: s.object({ name: s.optional(name(60)), role: s.optional(role), active: s.optional(s.bool()), quotaMinor: s.optional(money), password: s.optional(s.string({ min: 10, max: 200, trim: false })) }),
  run: (ctx, { params, body }) => ({ user: auth.updateUser(ctx, params.id!, strip(body)) }),
});
const points = s.int({ min: 0, max: 50 });
const scoring: Schema<ScoringWeights> = s.object({
  industryMatch: points, targetIndustries: s.array(name(60), { max: 30 }),
  size: s.object({ "1-10": points, "11-50": points, "51-200": points, "201-1000": points, "1000+": points }),
  seniority: points, seniorityKeywords: s.array(name(40), { max: 40 }), targetCountries: s.array(name(60), { max: 60 }), countryMatch: points,
  perActivity: s.int({ min: 0, max: 20 }), engagementCap: points, sources: pointsMap,
});
route({
  method: "PATCH", path: "/tenant", tag: "Settings", summary: "Company name, currency and lead-scoring weights (changing weights rescores every open lead)", roles: ["admin"],
  body: s.object({ name: s.optional(name(80)), currency: s.optional(currency), scoring: s.optional(scoring) }),
  run: (ctx, { body }) => {
    const tenant = auth.updateTenant(ctx, strip(body));
    if (body.scoring) crm.rescoreAll({ ...ctx, tenant });
    return { tenant };
  },
});

// ---- companies, contacts, leads, activities ------------------------------------------------------------

const companyBody = { name: name(120), domain: text(120), industry: text(60), employees, country: text(60), notes: text(4000), ownerId: s.optional(id) };
route({ method: "GET", path: "/companies", tag: "CRM", summary: "List companies", query: s.object({ q: s.optional(text(100)), ownerId: s.optional(id), ...page }), run: (ctx, { query }) => crm.listCompanies(ctx, strip(query)) });
route({ method: "POST", path: "/companies", tag: "CRM", summary: "Create a company", body: s.object(companyBody), run: (ctx, { body }) => crm.createCompany(ctx, strip(body)) });
route({ method: "GET", path: "/companies/{id}", tag: "CRM", summary: "A company with its contacts, deals and activities", run: (ctx, { params }) => crm.companyDetail(ctx, params.id!) });
route({
  method: "PATCH", path: "/companies/{id}", tag: "CRM", summary: "Update a company", body: s.object({ ...partial(companyBody), version }),
  run: (ctx, { params, body }) => crm.updateCompany(ctx, params.id!, withoutVersion(body) as never, body.version as number | undefined),
});
route({ method: "DELETE", path: "/companies/{id}", tag: "CRM", summary: "Delete a company with no contacts or deals", run: (ctx, { params }) => { crm.deleteCompany(ctx, params.id!); return { ok: true }; } });

const contactBody = { firstName: name(60), lastName: text(60), email, phone: text(40), title: text(100), companyId: optId, doNotEmail: s.optional(s.bool()), ownerId: s.optional(id) };
route({ method: "GET", path: "/contacts", tag: "CRM", summary: "List contacts", query: s.object({ q: s.optional(text(100)), companyId: s.optional(id), ownerId: s.optional(id), ...page }), run: (ctx, { query }) => crm.listContacts(ctx, strip(query)) });
route({ method: "POST", path: "/contacts", tag: "CRM", summary: "Create a contact", body: s.object(contactBody), run: (ctx, { body }) => crm.createContact(ctx, { doNotEmail: false, companyId: null, ...strip(body) }) });
route({ method: "GET", path: "/contacts/{id}", tag: "CRM", summary: "A contact with company, deals, activities, sequences and e-mails", run: (ctx, { params }) => crm.contactDetail(ctx, params.id!) });
route({
  method: "PATCH", path: "/contacts/{id}", tag: "CRM", summary: "Update a contact (opting out of e-mail stops their sequences)", body: s.object({ ...partial(contactBody), version }),
  run: (ctx, { params, body }) => crm.updateContact(ctx, params.id!, withoutVersion(body) as never, body.version as number | undefined),
});
route({ method: "DELETE", path: "/contacts/{id}", tag: "CRM", summary: "Delete a contact", run: (ctx, { params }) => { crm.deleteContact(ctx, params.id!); return { ok: true }; } });

const leadStatus = s.enum(["new", "working", "qualified", "unqualified", "converted"] as const);
const leadBody = { firstName: name(60), lastName: text(60), email, phone: text(40), title: text(100), companyName: text(120), industry: text(60), employees, country: text(60), source: text(60), ownerId: s.optional(id) };
route({
  method: "GET", path: "/leads", tag: "Leads", summary: "List leads, best score first",
  query: s.object({ q: s.optional(text(100)), status: s.optional(leadStatus), grade: s.optional(s.enum(["A", "B", "C", "D"] as const)), ownerId: s.optional(id), sort: s.optional(s.enum(["score", "newest", "name"] as const)), ...page }),
  run: (ctx, { query }) => crm.listLeads(ctx, strip(query)),
});
route({ method: "POST", path: "/leads", tag: "Leads", summary: "Create a lead (scored at once)", body: s.object(leadBody), run: (ctx, { body }) => crm.createLead(ctx, strip(body)) });
route({ method: "GET", path: "/leads/{id}", tag: "Leads", summary: "A lead with its score reasons, activities and tasks", run: (ctx, { params }) => crm.leadDetail(ctx, params.id!) });
route({
  method: "PATCH", path: "/leads/{id}", tag: "Leads", summary: "Update a lead (rescored)",
  body: s.object({ ...partial(leadBody), status: s.optional(s.enum(["new", "working", "qualified", "unqualified"] as const)), version }),
  run: (ctx, { params, body }) => crm.updateLead(ctx, params.id!, withoutVersion(body) as never, body.version as number | undefined),
});
route({ method: "DELETE", path: "/leads/{id}", tag: "Leads", summary: "Delete a lead", run: (ctx, { params }) => { crm.deleteLead(ctx, params.id!); return { ok: true }; } });
route({
  method: "POST", path: "/leads/{id}/convert", tag: "Leads", summary: "Convert a lead into a contact (and company), optionally opening a deal", status: 200,
  body: s.object({ companyId: s.optional(id), createDeal: s.bool(), dealName: s.optional(name(120)), amountMinor: s.optional(money), closeDate: s.optional(date), pipelineId: s.optional(id) }),
  run: (ctx, { params, body }) => crm.convertLead(ctx, params.id!, strip(body), (c, d) => sales.createDeal(c, d)),
});

const activityType = s.enum(["call", "meeting", "email", "reply", "note"] as const);
route({
  method: "POST", path: "/activities", tag: "Activities", summary: "Log a call, meeting, e-mail, reply or note (a reply stops the contact's sequences)",
  body: s.object({ type: activityType, subject: name(150), body: text(5000), at: s.optional(s.string({ min: 10, max: 40, pattern: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/ })), dealId: optId, contactId: optId, companyId: optId, leadId: optId }),
  run: (ctx, { body }) => crm.logActivity(ctx, { dealId: null, contactId: null, companyId: null, leadId: null, ...strip(body) }),
});
route({
  method: "GET", path: "/activities", tag: "Activities", summary: "Recent activity across the company",
  query: s.object({ userId: s.optional(id), type: s.optional(activityType), ...page }),
  run: (ctx, { query }) => crm.paginate(ctx.store.find("activities", ctx.tenant.id, strip({ userId: query.userId, type: query.type })).sort((a, b) => b.at.localeCompare(a.at)), query.page, query.pageSize),
});
route({ method: "DELETE", path: "/activities/{id}", tag: "Activities", summary: "Delete an activity you logged", run: (ctx, { params }) => { crm.deleteActivity(ctx, params.id!); return { ok: true }; } });

// ---- pipelines, deals, tasks ---------------------------------------------------------------------------

const stage = s.object({ id: s.optional(id), name: name(40), probability: s.int({ min: 0, max: 100 }), kind: s.enum(["open", "won", "lost"] as const) });
route({ method: "GET", path: "/pipelines", tag: "Pipelines", summary: "Pipelines and their stages", run: (ctx) => ({ pipelines: sales.listPipelines(ctx) }) });
route({ method: "POST", path: "/pipelines", tag: "Pipelines", summary: "Create a pipeline", roles: ["admin", "manager"], body: s.object({ name: name(60), stages: s.array(stage, { min: 3, max: 12 }) }), run: (ctx, { body }) => sales.createPipeline(ctx, body) });
route({
  method: "PATCH", path: "/pipelines/{id}", tag: "Pipelines", summary: "Rename, reorder, add or remove stages; deals in a removed stage must be moved", roles: ["admin", "manager"],
  body: s.object({ name: s.optional(name(60)), stages: s.optional(s.array(stage, { min: 3, max: 12 })), isDefault: s.optional(s.bool()), moveDealsTo: s.optional(idMap), version }),
  run: (ctx, { params, body }) => sales.updatePipeline(ctx, params.id!, withoutVersion(body), body.version),
});
route({ method: "DELETE", path: "/pipelines/{id}", tag: "Pipelines", summary: "Delete an empty pipeline", roles: ["admin", "manager"], run: (ctx, { params }) => { sales.deletePipeline(ctx, params.id!); return { ok: true }; } });

const forecastCat = s.nullable(s.enum(["pipeline", "best_case", "commit", "omitted"] as const));
route({
  method: "GET", path: "/deals", tag: "Deals", summary: "List deals with stage, probability and forecast category",
  query: s.object({ q: s.optional(text(100)), pipelineId: s.optional(id), stageId: s.optional(id), ownerId: s.optional(id), companyId: s.optional(id), status: s.optional(s.enum(["open", "won", "lost"] as const)), closingBefore: s.optional(date), sort: s.optional(s.enum(["amount", "closeDate", "updated"] as const)), ...page }),
  run: (ctx, { query }) => sales.listDeals(ctx, strip(query)),
});
route({
  method: "POST", path: "/deals", tag: "Deals", summary: "Create a deal",
  body: s.object({ name: name(120), amountMinor: money, closeDate: date, ownerId: s.optional(id), companyId: optId, contactIds: s.optional(s.array(id, { max: 20 })), pipelineId: s.optional(id), stageId: s.optional(id), forecastOverride: s.optional(forecastCat) }),
  run: (ctx, { body }) => sales.createDeal(ctx, strip(body)),
});
route({ method: "GET", path: "/deals/{id}", tag: "Deals", summary: "A deal with its pipeline, contacts, activity, tasks, e-mails and rule-based signals", run: (ctx, { params }) => ({ ...sales.dealDetail(ctx, params.id!), signals: dealSignals(ctx, params.id!) }) });
route({
  method: "PATCH", path: "/deals/{id}", tag: "Deals", summary: "Update a deal's details",
  body: s.object({ name: s.optional(name(120)), amountMinor: s.optional(money), closeDate: s.optional(date), ownerId: s.optional(id), companyId: optId, contactIds: s.optional(s.array(id, { max: 20 })), forecastOverride: s.optional(forecastCat), version }),
  run: (ctx, { params, body }) => sales.updateDeal(ctx, params.id!, withoutVersion(body), body.version),
});
route({
  method: "POST", path: "/deals/{id}/move", tag: "Deals", summary: "Move a deal to another stage (Lost needs a reason)", status: 200,
  body: s.object({ stageId: id, lostReason: s.optional(text(200)), version }),
  run: (ctx, { params, body }) => sales.moveDeal(ctx, params.id!, strip({ stageId: body.stageId, lostReason: body.lostReason }), body.version),
});
route({ method: "DELETE", path: "/deals/{id}", tag: "Deals", summary: "Delete a deal", run: (ctx, { params }) => { sales.deleteDeal(ctx, params.id!); return { ok: true }; } });

const taskBody = { title: name(200), due: date, priority: s.optional(s.enum(["low", "normal", "high"] as const)), ownerId: s.optional(id), dealId: optId, contactId: optId, leadId: optId };
route({
  method: "GET", path: "/tasks", tag: "Tasks", summary: "Tasks; `view` picks overdue, today or upcoming open tasks",
  query: s.object({ ownerId: s.optional(id), status: s.optional(s.enum(["open", "done"] as const)), view: s.optional(s.enum(["overdue", "today", "upcoming"] as const)), dealId: s.optional(id), ...page }),
  run: (ctx, { query }) => sales.listTasks(ctx, strip(query)),
});
route({ method: "POST", path: "/tasks", tag: "Tasks", summary: "Create a task", body: s.object(taskBody), run: (ctx, { body }) => sales.createTask(ctx, strip(body)) });
route({
  method: "PATCH", path: "/tasks/{id}", tag: "Tasks", summary: "Update or complete a task",
  body: s.object({ ...partial(taskBody), status: s.optional(s.enum(["open", "done"] as const)), version }),
  run: (ctx, { params, body }) => sales.updateTask(ctx, params.id!, withoutVersion(body) as never, body.version as number | undefined),
});
route({ method: "DELETE", path: "/tasks/{id}", tag: "Tasks", summary: "Delete a task", run: (ctx, { params }) => { sales.deleteTask(ctx, params.id!); return { ok: true }; } });

// ---- analytics and reports ------------------------------------------------------------------------------

route({ method: "GET", path: "/analytics/dashboard", tag: "Analytics", summary: "KPIs, funnel, monthly revenue, deals at risk, leaderboard and this quarter's forecast", query: s.object({ ownerId: s.optional(id), pipelineId: s.optional(id) }), run: (ctx, { query }) => analytics.dashboard(ctx, strip(query)) });
route({ method: "GET", path: "/analytics/forecast", tag: "Analytics", summary: "Quarter forecast by month and category; `quarter` is an offset (0 = this quarter)", query: s.object({ ownerId: s.optional(id), quarter: s.optional(s.int({ min: -8, max: 4 })) }), run: (ctx, { query }) => analytics.forecast(ctx, strip(query)) });
route({ method: "GET", path: "/reports", tag: "Analytics", summary: "Win/loss, lost reasons, stage conversion, lead sources and activity by rep", roles: ["admin", "manager"], query: s.object({ from: s.optional(date), to: s.optional(date) }), run: (ctx, { query }) => analytics.reports(ctx, strip(query)) });
const exportKind = s.enum(["deals", "leads", "contacts", "companies", "activities", "tasks", "audit"] as const);
route({
  method: "GET", path: "/exports/{kind}", tag: "Analytics", summary: "CSV export (managers; the audit log needs an administrator)", roles: ["admin", "manager"], csv: true,
  run: (ctx, { params }) => analytics.exportCsv(ctx, exportKind.parse(params.kind, "kind")),
});

// ---- automation and e-mail ------------------------------------------------------------------------------

const tplBody = { name: name(80), subject: name(150), body: s.string({ min: 1, max: 5000 }) };
route({ method: "GET", path: "/templates", tag: "Automation", summary: "E-mail templates", run: (ctx) => ({ templates: auto.listTemplates(ctx) }) });
route({ method: "POST", path: "/templates", tag: "Automation", summary: "Create a template (merge fields are checked)", roles: ["admin", "manager"], body: s.object(tplBody), run: (ctx, { body }) => auto.saveTemplate(ctx, body) });
route({ method: "PUT", path: "/templates/{id}", tag: "Automation", summary: "Replace a template", roles: ["admin", "manager"], body: s.object({ ...tplBody, version }), run: (ctx, { params, body }) => auto.saveTemplate(ctx, withoutVersion(body), params.id!, body.version) });
route({ method: "DELETE", path: "/templates/{id}", tag: "Automation", summary: "Delete an unused template", roles: ["admin", "manager"], run: (ctx, { params }) => { auto.deleteTemplate(ctx, params.id!); return { ok: true }; } });
route({
  method: "POST", path: "/templates/{id}/preview", tag: "Automation", summary: "Render a template for a contact and deal", status: 200, body: s.object({ contactId: optId, dealId: optId }),
  run: (ctx, { params, body }) => {
    const tpl = ctx.store.get("templates", ctx.tenant.id, params.id!);
    if (!tpl) throw new AppError("not_found", "Template not found.", 404);
    const subject = auto.render(ctx, tpl.subject, body);
    const b = auto.render(ctx, tpl.body, body);
    return { subject: subject.text, body: b.text, missing: [...new Set([...subject.missing, ...b.missing])] };
  },
});

const stepSchema = s.object({ id: s.optional(id), day: s.int({ min: 0, max: 90 }), kind: s.enum(["email", "task"] as const), templateId: optId, taskTitle: s.optional(text(200)) });
const seqBody = { name: name(80), active: s.bool(), steps: s.array(stepSchema, { min: 1, max: 12 }) };
route({ method: "GET", path: "/sequences", tag: "Automation", summary: "Sequences with enrollment counts", run: (ctx) => ({ sequences: auto.listSequences(ctx) }) });
route({ method: "POST", path: "/sequences", tag: "Automation", summary: "Create a sequence", roles: ["admin", "manager"], body: s.object(seqBody), run: (ctx, { body }) => auto.saveSequence(ctx, body) });
route({ method: "PUT", path: "/sequences/{id}", tag: "Automation", summary: "Replace a sequence", roles: ["admin", "manager"], body: s.object({ ...seqBody, version }), run: (ctx, { params, body }) => auto.saveSequence(ctx, withoutVersion(body), params.id!, body.version) });
route({ method: "GET", path: "/enrollments", tag: "Automation", summary: "Sequence enrollments", query: s.object({ sequenceId: s.optional(id), status: s.optional(s.enum(["active", "completed", "stopped"] as const)) }), run: (ctx, { query }) => ({ enrollments: ctx.store.find("enrollments", ctx.tenant.id, strip(query)).sort((a, b) => b.startedAt.localeCompare(a.startedAt)) }) });
route({ method: "POST", path: "/enrollments", tag: "Automation", summary: "Enroll a contact in a sequence", body: s.object({ sequenceId: id, contactId: id, dealId: optId }), run: (ctx, { body }) => auto.enroll(ctx, body) });
route({ method: "POST", path: "/enrollments/{id}/stop", tag: "Automation", summary: "Stop an enrollment", status: 200, body: s.object({ reason: s.optional(text(200)) }), run: (ctx, { params, body }) => auto.stopEnrollment(ctx, params.id!, body.reason || undefined) });

const ruleBody = { name: name(100), kind: s.enum(["stalled_deal", "uncontacted_lead", "close_date_passed"] as const), active: s.bool(), days: s.int({ min: 1, max: 365 }), taskTitle: name(120) };
route({ method: "GET", path: "/rules", tag: "Automation", summary: "Follow-up rules", run: (ctx) => ({ rules: auto.listRules(ctx) }) });
route({ method: "POST", path: "/rules", tag: "Automation", summary: "Create a follow-up rule", roles: ["admin", "manager"], body: s.object(ruleBody), run: (ctx, { body }) => auto.saveRule(ctx, body) });
route({ method: "PUT", path: "/rules/{id}", tag: "Automation", summary: "Replace a follow-up rule", roles: ["admin", "manager"], body: s.object({ ...ruleBody, version }), run: (ctx, { params, body }) => auto.saveRule(ctx, withoutVersion(body), params.id!, body.version) });
route({ method: "DELETE", path: "/rules/{id}", tag: "Automation", summary: "Delete a follow-up rule", roles: ["admin", "manager"], run: (ctx, { params }) => { auto.deleteRule(ctx, params.id!); return { ok: true }; } });
route({ method: "POST", path: "/automation/run", tag: "Automation", summary: "Run follow-up rules and due sequence steps now (the server also runs them every minute)", roles: ["admin", "manager"], status: 200, async: true, run: (ctx) => auto.runAutomation(ctx) });

route({ method: "GET", path: "/emails", tag: "E-mail", summary: "E-mails (reps see their own)", query: s.object({ status: s.optional(s.enum(["draft", "queued", "sent", "failed", "not_sent"] as const)), mine: s.optional(s.bool()), ...page }), run: (ctx, { query }) => auto.listEmails(ctx, strip(query)) });
route({ method: "POST", path: "/emails", tag: "E-mail", summary: "Draft an e-mail from a template or your own text", body: s.object({ contactId: id, dealId: optId, templateId: s.optional(id), subject: s.optional(text(150)), body: s.optional(text(5000)) }), run: (ctx, { body }) => auto.draftEmail(ctx, strip(body)) });
route({ method: "PATCH", path: "/emails/{id}", tag: "E-mail", summary: "Edit a draft", body: s.object({ subject: s.optional(name(150)), body: s.optional(s.string({ min: 1, max: 5000 })), version }), run: (ctx, { params, body }) => auto.updateEmail(ctx, params.id!, withoutVersion(body), body.version) });
route({ method: "POST", path: "/emails/{id}/send", tag: "E-mail", summary: "Send a draft (marked 'not sent' when no mail service is configured)", status: 200, async: true, run: (ctx, { params }) => auto.sendEmail(ctx, params.id!) });
route({ method: "DELETE", path: "/emails/{id}", tag: "E-mail", summary: "Delete an unsent e-mail", run: (ctx, { params }) => { auto.deleteEmail(ctx, params.id!); return { ok: true }; } });

route({ method: "GET", path: "/notifications", tag: "Notifications", summary: "Your latest notifications", run: (ctx) => auto.myNotifications(ctx) });
route({ method: "POST", path: "/notifications/read", tag: "Notifications", summary: "Mark one (`id`) or all notifications read", status: 200, body: s.object({ id: s.optional(id) }), run: (ctx, { body }) => { auto.markRead(ctx, body.id); return auto.myNotifications(ctx); } });

// ---- AI -------------------------------------------------------------------------------------------------

route({ method: "POST", path: "/deals/{id}/ai/coach", tag: "AI", summary: "AI deal coach: health, risks with evidence, next steps (OpenAI, metered)", status: 200, async: true, run: (ctx, { params }) => ai.coachDeal(ctx, params.id!) });
route({
  method: "POST", path: "/deals/{id}/ai/accept", tag: "AI", summary: "Turn a suggested next step into a task",
  body: s.object({ action: name(200), dueInDays: s.int({ min: 0, max: 30 }) }),
  run: (ctx, { params, body }) => ai.acceptSuggestion(ctx, params.id!, body, (c, t, origin) => sales.createTask(c, t, origin)),
});
route({
  method: "POST", path: "/ai/email", tag: "AI", summary: "Draft an e-mail with AI; saved as a draft for you to review and send", async: true,
  body: s.object({ contactId: id, dealId: optId, goal: name(400), tone: s.enum(["friendly", "formal", "direct"] as const) }),
  run: (ctx, { body }) => ai.draftEmailWithAi(ctx, body),
});
route({ method: "GET", path: "/ai/threads", tag: "AI", summary: "Your assistant conversations", run: (ctx) => ({ threads: ai.listThreads(ctx) }) });
route({ method: "GET", path: "/ai/threads/{id}", tag: "AI", summary: "One conversation", run: (ctx, { params }) => ai.getThread(ctx, params.id!) });
route({ method: "DELETE", path: "/ai/threads/{id}", tag: "AI", summary: "Delete a conversation", run: (ctx, { params }) => { ai.deleteThread(ctx, params.id!); return { ok: true }; } });
route({ method: "POST", path: "/ai/ask", tag: "AI", summary: "Ask the sales assistant; it reads the CRM with read-only tools", status: 200, async: true, body: s.object({ threadId: s.optional(id), message: name(2000) }), run: (ctx, { body }) => ai.ask(ctx, body) });
route({ method: "GET", path: "/ai/usage", tag: "AI", summary: "AI calls, tokens, cost and budget (administrators see the company, others themselves)", query: s.object({ month: s.optional(s.string({ min: 7, max: 7, pattern: /^\d{4}-\d{2}$/ })) }), run: (ctx, { query }) => ai.usageReport(ctx, strip(query)) });
route({
  method: "PATCH", path: "/ai/settings", tag: "AI", summary: "Turn AI on or off, set the monthly budget and the per-user hourly limit", roles: ["admin"],
  body: s.object({ enabled: s.optional(s.bool()), monthlyBudgetMicros: s.optional(s.int({ min: 0, max: 100_000_000_000, description: "Millionths of a US dollar; 0 = no budget limit." })), perUserHourlyLimit: s.optional(s.int({ min: 1, max: 1000 })) }),
  run: (ctx, { body }) => ({ ai: ai.updateAiSettings(ctx, strip(body)) }),
});

// ---- audit ----------------------------------------------------------------------------------------------

route({
  method: "GET", path: "/audit", tag: "Audit", summary: "Audit log, newest first", roles: ["admin"],
  query: s.object({ actorId: s.optional(s.string({ min: 1, max: 64 })), entity: s.optional(text(40)), action: s.optional(text(20)), ...page }),
  run: (ctx, { query }) => crm.paginate(ctx.store.find("audit", ctx.tenant.id, strip({ actorId: query.actorId, entity: query.entity, action: query.action })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), query.page, query.pageSize ?? 100),
});

// ---- rule-based deal signals (no AI) --------------------------------------------------------------------

/** Plain rules over the deal's data, always available, labelled as rules in the interface. */
export function dealSignals(ctx: Ctx, dealId: string) {
  const { deal, pipeline } = sales.dealDetail(ctx, dealId);
  if (deal.status !== "open") return [];
  const out: { level: "warn" | "info"; text: string }[] = [];
  const d = today(ctx);
  const idle = Math.floor((ctx.now().getTime() - Date.parse(deal.lastActivityAt ?? deal.createdAt)) / 86_400_000);
  if (idle >= 14) out.push({ level: "warn", text: `No activity for ${idle} days.` });
  if (deal.closeDate < d) out.push({ level: "warn", text: `The close date (${deal.closeDate}) has passed. Update it or close the deal.` });
  if (!deal.contactIds.length) out.push({ level: "warn", text: "No contact is linked. Add the people you are talking to." });
  const entered = deal.stageHistory.at(-1)?.at ?? deal.createdAt;
  const inStage = Math.floor((ctx.now().getTime() - Date.parse(entered)) / 86_400_000);
  const stg = sales.stageOf(pipeline, deal.stageId);
  if (inStage >= 30) out.push({ level: "info", text: `In ${stg?.name ?? "this stage"} for ${inStage} days.` });
  if (!ctx.store.find("tasks", ctx.tenant.id, { dealId, status: "open" }).length) out.push({ level: "info", text: "No open task: plan the next step." });
  return out;
}
