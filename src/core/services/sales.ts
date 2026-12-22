// Pipelines with editable stages, deals and their stage history, and tasks.
import { AppError } from "../errors.ts";
import type { Ctx, Fields } from "../context.ts";
import { audit, checkOwner, insert, isManager, load, notify, patchDoc, requireOwnerOrManager, requireRole, today } from "../context.ts";
import type { Deal, ForecastCategory, Pipeline, Stage, Task } from "../types.ts";
import { linked, paginate, stopEnrollments } from "./crm.ts";

// ---- pipelines ----------------------------------------------------------------------------------------

export const listPipelines = (ctx: Ctx) => ctx.store.find("pipelines", ctx.tenant.id).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));

export function defaultPipeline(ctx: Ctx): Pipeline {
  const all = listPipelines(ctx);
  if (!all[0]) throw new AppError("no_pipeline", "Create a pipeline first.", 409);
  return all[0];
}

function checkStages(stages: Stage[]) {
  const kinds = (k: Stage["kind"]) => stages.filter((s) => s.kind === k).length;
  if (kinds("open") < 1 || kinds("won") !== 1 || kinds("lost") !== 1) {
    throw new AppError("invalid_stages", "A pipeline needs at least one open stage, exactly one Won stage and exactly one Lost stage.", 400, "stages");
  }
  const names = new Set(stages.map((s) => s.name.toLowerCase()));
  if (names.size !== stages.length) throw new AppError("invalid_stages", "Stage names must be different.", 400, "stages");
  for (const s of stages) {
    if (s.kind === "won" && s.probability !== 100) throw new AppError("invalid_stages", "The Won stage has probability 100.", 400, "stages");
    if (s.kind === "lost" && s.probability !== 0) throw new AppError("invalid_stages", "The Lost stage has probability 0.", 400, "stages");
  }
}

export type StageInput = { id?: string; name: string; probability: number; kind: Stage["kind"] };

export function createPipeline(ctx: Ctx, input: { name: string; stages: StageInput[] }) {
  requireRole(ctx, "admin", "manager");
  const stages = input.stages.map((s) => ({ ...s, id: ctx.newId("stg") }));
  checkStages(stages);
  const p = insert(ctx, "pipelines", "pip", { name: input.name, stages, isDefault: listPipelines(ctx).length === 0 });
  audit(ctx, "create", "pipeline", p.id, `Created pipeline ${p.name}`);
  return p;
}

/**
 * Renames, reorders, adds and removes stages. A removed stage that still holds deals needs a destination
 * (`moveDealsTo`) so no deal is left in a stage that no longer exists.
 */
export function updatePipeline(ctx: Ctx, id: string, input: { name?: string; stages?: StageInput[]; isDefault?: boolean; moveDealsTo?: Record<string, string> }, version?: number) {
  requireRole(ctx, "admin", "manager");
  const cur = load(ctx, "pipelines", id, "Pipeline");
  const patch: Partial<Fields<"pipelines">> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.stages) {
    const known = new Set(cur.stages.map((s) => s.id));
    const stages = input.stages.map((s) => ({ name: s.name, probability: s.probability, kind: s.kind, id: s.id && known.has(s.id) ? s.id : ctx.newId("stg") }));
    checkStages(stages);
    const kept = new Set(stages.map((s) => s.id));
    for (const removed of cur.stages.filter((s) => !kept.has(s.id))) {
      const deals = ctx.store.find("deals", ctx.tenant.id, { stageId: removed.id });
      if (!deals.length) continue;
      const to = input.moveDealsTo?.[removed.id];
      const target = stages.find((s) => s.id === to);
      if (!target) throw new AppError("stage_in_use", `${deals.length} deal(s) are in "${removed.name}". Choose a stage to move them to.`, 409, "moveDealsTo");
      for (const d of deals) applyStage(ctx, d, target, `Stage "${removed.name}" was removed`);
    }
    patch.stages = stages;
  }
  if (input.isDefault) {
    for (const p of listPipelines(ctx)) if (p.id !== id && p.isDefault) patchDoc(ctx, "pipelines", p, { isDefault: false });
    patch.isDefault = true;
  }
  const { doc, changes } = patchDoc(ctx, "pipelines", cur, patch, version);
  if (changes.length) audit(ctx, "update", "pipeline", id, `Updated pipeline ${doc.name}`, changes.map((c) => (c.field === "stages" ? { field: "stages", from: cur.stages.map((s) => s.name), to: doc.stages.map((s) => s.name) } : c)));
  return doc;
}

export function deletePipeline(ctx: Ctx, id: string) {
  requireRole(ctx, "admin", "manager");
  const cur = load(ctx, "pipelines", id, "Pipeline");
  const deals = ctx.store.find("deals", ctx.tenant.id, { pipelineId: id }).length;
  if (deals) throw new AppError("in_use", `${cur.name} still has ${deals} deal(s).`, 409);
  if (listPipelines(ctx).length === 1) throw new AppError("last_pipeline", "Keep at least one pipeline.", 409);
  ctx.store.remove("pipelines", ctx.tenant.id, id);
  if (cur.isDefault) { const next = listPipelines(ctx)[0]!; patchDoc(ctx, "pipelines", next, { isDefault: true }); }
  audit(ctx, "delete", "pipeline", id, `Deleted pipeline ${cur.name}`);
}

// ---- deals --------------------------------------------------------------------------------------------

/** The forecast category: the rep's override, or derived from the stage probability. */
export function forecastCategory(deal: Deal, stage: Stage | undefined): ForecastCategory | "closed_won" | "closed_lost" {
  if (deal.status === "won") return "closed_won";
  if (deal.status === "lost") return "closed_lost";
  if (deal.forecastOverride) return deal.forecastOverride;
  const p = stage?.probability ?? 0;
  return p >= 75 ? "commit" : p >= 40 ? "best_case" : "pipeline";
}

export const stageOf = (p: Pipeline, stageId: string) => p.stages.find((s) => s.id === stageId);

export interface DealFilter { q?: string; pipelineId?: string; stageId?: string; ownerId?: string; status?: Deal["status"]; closingBefore?: string; companyId?: string; page?: number; pageSize?: number; sort?: "amount" | "closeDate" | "updated" }

export function listDeals(ctx: Ctx, f: DealFilter) {
  const where: Record<string, string> = {};
  for (const k of ["pipelineId", "stageId", "ownerId", "status", "companyId"] as const) if (f[k]) where[k] = f[k]!;
  const companies = new Map(ctx.store.find("companies", ctx.tenant.id).map((c) => [c.id, c.name]));
  const pipelines = new Map(listPipelines(ctx).map((p) => [p.id, p]));
  const items = ctx.store.find("deals", ctx.tenant.id, where)
    .filter((d) => !f.closingBefore || d.closeDate <= f.closingBefore)
    .map((d) => {
      const p = pipelines.get(d.pipelineId);
      const stage = p && stageOf(p, d.stageId);
      return { ...d, companyName: d.companyId ? companies.get(d.companyId) ?? "" : "", stageName: stage?.name ?? "", probability: stage?.probability ?? 0, forecast: forecastCategory(d, stage) };
    })
    .filter((d) => !f.q || `${d.name} ${d.companyName}`.toLowerCase().includes(f.q.toLowerCase()))
    .sort((a, b) => f.sort === "amount" ? b.amountMinor - a.amountMinor : f.sort === "updated" ? b.updatedAt.localeCompare(a.updatedAt) : a.closeDate.localeCompare(b.closeDate));
  return paginate(items, f.page, f.pageSize);
}

export interface DealInput { name: string; amountMinor: number; closeDate: string; ownerId?: string; companyId?: string | null; contactIds?: string[]; pipelineId?: string; stageId?: string; forecastOverride?: ForecastCategory | null }

export function createDeal(ctx: Ctx, input: DealInput): Deal {
  const pipeline = input.pipelineId ? load(ctx, "pipelines", input.pipelineId, "Pipeline") : defaultPipeline(ctx);
  const stage = input.stageId ? stageOf(pipeline, input.stageId) : pipeline.stages.find((s) => s.kind === "open");
  if (!stage) throw new AppError("invalid_stage", "Choose a stage of this pipeline.", 400, "stageId");
  if (stage.kind !== "open") throw new AppError("invalid_stage", "New deals start in an open stage.", 400, "stageId");
  const contactIds = [...new Set(input.contactIds ?? [])];
  contactIds.forEach((c, i) => linked(ctx, "contacts", c, `contactIds[${i}]`));
  const at = ctx.now().toISOString();
  const deal = insert(ctx, "deals", "dea", {
    name: input.name, amountMinor: input.amountMinor, closeDate: input.closeDate, ownerId: checkOwner(ctx, input.ownerId),
    companyId: linked(ctx, "companies", input.companyId, "companyId"), contactIds, pipelineId: pipeline.id, stageId: stage.id, status: "open",
    forecastOverride: input.forecastOverride ?? null, lostReason: "", stageHistory: [{ stageId: stage.id, at, by: ctx.user.id }], lastActivityAt: null, closedAt: null,
  });
  audit(ctx, "create", "deal", deal.id, `Created deal ${deal.name} in ${stage.name}`);
  if (deal.ownerId !== ctx.user.id) notify(ctx, deal.ownerId, "assigned", `${ctx.user.name} assigned you the deal ${deal.name}`, `/deals/${deal.id}`);
  return deal;
}

export function updateDeal(ctx: Ctx, id: string, patch: Omit<Partial<DealInput>, "pipelineId" | "stageId">, version?: number) {
  const cur = load(ctx, "deals", id, "Deal");
  requireOwnerOrManager(ctx, cur);
  if (patch.ownerId !== undefined) checkOwner(ctx, patch.ownerId);
  if (patch.companyId !== undefined) linked(ctx, "companies", patch.companyId, "companyId");
  if (patch.contactIds) { patch = { ...patch, contactIds: [...new Set(patch.contactIds)] }; patch.contactIds!.forEach((c, i) => linked(ctx, "contacts", c, `contactIds[${i}]`)); }
  const { doc, changes } = patchDoc(ctx, "deals", cur, patch as Partial<Fields<"deals">>, version);
  if (changes.length) audit(ctx, "update", "deal", id, `Updated deal ${doc.name}`, changes);
  if (patch.ownerId && patch.ownerId !== cur.ownerId) notify(ctx, patch.ownerId, "assigned", `${ctx.user.name} assigned you the deal ${doc.name}`, `/deals/${id}`);
  return doc;
}

function applyStage(ctx: Ctx, deal: Deal, stage: Stage, note: string, lostReason = "") {
  const at = ctx.now().toISOString();
  const closing = stage.kind !== "open";
  const { doc } = patchDoc(ctx, "deals", deal, {
    stageId: stage.id, status: stage.kind, lostReason: stage.kind === "lost" ? lostReason : "",
    closedAt: closing ? at : null, stageHistory: [...deal.stageHistory, { stageId: stage.id, at, by: ctx.user.id }],
  });
  audit(ctx, "update", "deal", deal.id, `${note}: ${deal.name} moved to ${stage.name}`, [{ field: "stage", from: deal.stageId, to: stage.id }]);
  if (closing) stopEnrollments(ctx, { dealId: deal.id }, `Deal ${stage.kind}`);
  return doc;
}

/** Moves a deal to another stage of its pipeline. Losing a deal needs a reason. */
export function moveDeal(ctx: Ctx, id: string, input: { stageId: string; lostReason?: string }, version?: number) {
  const deal = load(ctx, "deals", id, "Deal");
  requireOwnerOrManager(ctx, deal);
  if (version !== undefined && version !== deal.version) throw new AppError("version_conflict", "Someone else changed this deal since you opened it. Reload to see their changes.", 409);
  const pipeline = load(ctx, "pipelines", deal.pipelineId, "Pipeline");
  const stage = stageOf(pipeline, input.stageId);
  if (!stage) throw new AppError("invalid_stage", "Choose a stage of this deal's pipeline.", 400, "stageId");
  if (stage.id === deal.stageId) return deal;
  if (stage.kind === "lost" && !input.lostReason?.trim()) throw new AppError("lost_reason_required", "Say why the deal was lost.", 400, "lostReason");
  const doc = applyStage(ctx, deal, stage, `${ctx.user.name}`, input.lostReason?.trim() ?? "");
  if (deal.ownerId !== ctx.user.id) notify(ctx, deal.ownerId, "deal_moved", `${ctx.user.name} moved ${deal.name} to ${stage.name}`, `/deals/${id}`);
  return doc;
}

export function deleteDeal(ctx: Ctx, id: string) {
  const cur = load(ctx, "deals", id, "Deal");
  requireOwnerOrManager(ctx, cur);
  stopEnrollments(ctx, { dealId: id }, "Deal deleted");
  for (const t of ctx.store.find("tasks", ctx.tenant.id, { dealId: id })) patchDoc(ctx, "tasks", t, { dealId: null });
  for (const a of ctx.store.find("activities", ctx.tenant.id, { dealId: id })) patchDoc(ctx, "activities", a, { dealId: null });
  ctx.store.remove("deals", ctx.tenant.id, id);
  audit(ctx, "delete", "deal", id, `Deleted deal ${cur.name}`);
}

export function dealDetail(ctx: Ctx, id: string) {
  const deal = load(ctx, "deals", id, "Deal");
  const t = ctx.tenant.id;
  const pipeline = load(ctx, "pipelines", deal.pipelineId, "Pipeline");
  return {
    deal, pipeline, forecast: forecastCategory(deal, stageOf(pipeline, deal.stageId)),
    company: deal.companyId ? ctx.store.get("companies", t, deal.companyId) ?? null : null,
    contacts: deal.contactIds.map((c) => ctx.store.get("contacts", t, c)).filter((c) => !!c),
    activities: ctx.store.find("activities", t, { dealId: id }).sort((a, b) => b.at.localeCompare(a.at)),
    tasks: ctx.store.find("tasks", t, { dealId: id }).sort((a, b) => a.due.localeCompare(b.due)),
    emails: ctx.store.find("emails", t, { dealId: id }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    enrollments: ctx.store.find("enrollments", t, { dealId: id }),
  };
}

// ---- tasks --------------------------------------------------------------------------------------------

export interface TaskInput { title: string; due: string; priority?: Task["priority"]; ownerId?: string; dealId?: string | null; contactId?: string | null; leadId?: string | null }

export function listTasks(ctx: Ctx, f: { ownerId?: string; status?: Task["status"]; view?: "overdue" | "today" | "upcoming"; dealId?: string; page?: number; pageSize?: number }) {
  const where: Record<string, string> = {};
  if (f.ownerId) where.ownerId = f.ownerId;
  if (f.status) where.status = f.status;
  if (f.dealId) where.dealId = f.dealId;
  const d = today(ctx);
  const items = ctx.store.find("tasks", ctx.tenant.id, where)
    .filter((t) => !f.view || (t.status === "open" && (f.view === "overdue" ? t.due < d : f.view === "today" ? t.due === d : t.due > d)))
    .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || a.due.localeCompare(b.due) || (b.priority === "high" ? 1 : 0) - (a.priority === "high" ? 1 : 0));
  return paginate(items, f.page, f.pageSize);
}

export function createTask(ctx: Ctx, input: TaskInput, origin = "manual"): Task {
  const t = insert(ctx, "tasks", "tsk", {
    title: input.title, due: input.due, priority: input.priority ?? "normal", status: "open", ownerId: checkOwner(ctx, input.ownerId),
    dealId: linked(ctx, "deals", input.dealId, "dealId"), contactId: linked(ctx, "contacts", input.contactId, "contactId"), leadId: linked(ctx, "leads", input.leadId, "leadId"),
    origin, doneAt: null,
  });
  audit(ctx, "create", "task", t.id, `Created task "${t.title}" due ${t.due}`);
  notify(ctx, t.ownerId, "task", `${ctx.user.name} gave you a task: ${t.title}`, "/tasks");
  return t;
}

export function updateTask(ctx: Ctx, id: string, patch: Partial<TaskInput> & { status?: Task["status"] }, version?: number) {
  const cur = load(ctx, "tasks", id, "Task");
  requireOwnerOrManager(ctx, cur);
  if (patch.ownerId !== undefined) checkOwner(ctx, patch.ownerId);
  for (const k of ["dealId", "contactId", "leadId"] as const) if (patch[k] !== undefined) linked(ctx, k === "dealId" ? "deals" : k === "contactId" ? "contacts" : "leads", patch[k], k);
  const extra = patch.status ? { doneAt: patch.status === "done" ? ctx.now().toISOString() : null } : {};
  const { doc, changes } = patchDoc(ctx, "tasks", cur, { ...patch, ...extra } as Partial<Fields<"tasks">>, version);
  if (changes.length) audit(ctx, "update", "task", id, patch.status === "done" ? `Completed task "${doc.title}"` : `Updated task "${doc.title}"`, changes);
  if (patch.ownerId && patch.ownerId !== cur.ownerId) notify(ctx, patch.ownerId, "task", `${ctx.user.name} gave you a task: ${doc.title}`, "/tasks");
  return doc;
}

export function deleteTask(ctx: Ctx, id: string) {
  const cur = load(ctx, "tasks", id, "Task");
  if (!isManager(ctx) && cur.ownerId !== ctx.user.id) throw new AppError("forbidden", "You can only delete your own tasks.", 403);
  ctx.store.remove("tasks", ctx.tenant.id, id);
  audit(ctx, "delete", "task", id, `Deleted task "${cur.title}"`);
}
