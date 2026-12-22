// Revenue analytics, forecasting and reports. Every figure is computed from deals, activities and
// leads; nothing is estimated by a model.
import type { Ctx } from "../context.ts";
import { addDays, audit, daysBetween, isManager, requireRole, today } from "../context.ts";
import { RawBody } from "../api.ts";
import type { Deal, Pipeline } from "../types.ts";
import { forecastCategory, listPipelines, stageOf } from "./sales.ts";

export function quarterOf(date: string, offset = 0) {
  const y = Number(date.slice(0, 4));
  const q0 = Math.floor((Number(date.slice(5, 7)) - 1) / 3) + offset;
  const year = y + Math.floor(q0 / 4);
  const q = ((q0 % 4) + 4) % 4;
  const m = (n: number) => String(n).padStart(2, "0");
  const start = `${year}-${m(q * 3 + 1)}-01`;
  const end = addDays(`${q === 3 ? year + 1 : year}-${m(q === 3 ? 1 : q * 3 + 4)}-01`, -1);
  return { start, end, label: `Q${q + 1} ${year}`, months: [0, 1, 2].map((i) => `${year}-${m(q * 3 + 1 + i)}`) };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const closedOn = (d: Deal) => (d.closedAt ?? d.updatedAt).slice(0, 10);

function scope(ctx: Ctx, ownerId?: string) {
  const deals = ctx.store.find("deals", ctx.tenant.id, ownerId ? { ownerId } : undefined);
  const pipelines = new Map(listPipelines(ctx).map((p) => [p.id, p]));
  const stage = (d: Deal) => { const p = pipelines.get(d.pipelineId); return p ? stageOf(p, d.stageId) : undefined; };
  return { deals, pipelines, stage };
}

/** Win rate and average cycle over deals closed in the last `days` days. */
function closedStats(deals: Deal[], from: string) {
  const closed = deals.filter((d) => d.status !== "open" && closedOn(d) >= from);
  const won = closed.filter((d) => d.status === "won");
  return {
    closed: closed.length, won: won.length,
    winRate: closed.length ? won.length / closed.length : null,
    avgCycleDays: won.length ? Math.round(sum(won.map((d) => daysBetween(d.createdAt, d.closedAt ?? d.updatedAt))) / won.length) : null,
    avgWonMinor: won.length ? Math.round(sum(won.map((d) => d.amountMinor)) / won.length) : null,
  };
}

export function forecast(ctx: Ctx, f: { ownerId?: string; quarter?: number }) {
  const q = quarterOf(today(ctx), f.quarter ?? 0);
  const { deals, stage } = scope(ctx, f.ownerId);
  const users = ctx.store.find("users", ctx.tenant.id).filter((u) => u.active && (!f.ownerId || u.id === f.ownerId));
  const rows = q.months.map((month) => {
    const inMonth = deals.filter((d) => (d.status === "won" ? closedOn(d) : d.closeDate).startsWith(month));
    const by = (c: string) => sum(inMonth.filter((d) => forecastCategory(d, stage(d)) === c).map((d) => d.amountMinor));
    const open = inMonth.filter((d) => d.status === "open");
    return {
      month, closedWonMinor: by("closed_won"), commitMinor: by("commit"), bestCaseMinor: by("best_case"), pipelineMinor: by("pipeline"),
      weightedMinor: Math.round(sum(open.map((d) => (d.amountMinor * (stage(d)?.probability ?? 0)) / 100))),
    };
  });
  const total = (k: keyof (typeof rows)[number]) => sum(rows.map((r) => r[k] as number));
  const quotaMinor = sum(users.map((u) => u.quotaMinor));
  const closedWon = total("closedWonMinor");
  return {
    quarter: q.label, start: q.start, end: q.end, months: rows, quotaMinor,
    totals: {
      closedWonMinor: closedWon, commitMinor: total("commitMinor"), bestCaseMinor: total("bestCaseMinor"), pipelineMinor: total("pipelineMinor"), weightedMinor: total("weightedMinor"),
      /** Closed plus commit: what the team says will land. */
      expectedMinor: closedWon + total("commitMinor"),
      gapToQuotaMinor: quotaMinor ? Math.max(0, quotaMinor - closedWon - total("commitMinor")) : null,
    },
  };
}

export function dashboard(ctx: Ctx, f: { ownerId?: string; pipelineId?: string }) {
  const d = today(ctx);
  const { deals, pipelines, stage } = scope(ctx, f.ownerId);
  const open = deals.filter((x) => x.status === "open");
  const q = quarterOf(d);
  const last90 = closedStats(deals, addDays(d, -90));
  const users = ctx.store.find("users", ctx.tenant.id).filter((u) => u.active);
  const quotaMinor = sum(users.filter((u) => !f.ownerId || u.id === f.ownerId).map((u) => u.quotaMinor));
  const wonQuarter = sum(deals.filter((x) => x.status === "won" && closedOn(x) >= q.start && closedOn(x) <= q.end).map((x) => x.amountMinor));
  const pipeline: Pipeline | undefined = (f.pipelineId ? pipelines.get(f.pipelineId) : undefined) ?? [...pipelines.values()].find((p) => p.isDefault) ?? [...pipelines.values()][0];
  const funnel = (pipeline?.stages ?? []).filter((s) => s.kind === "open").map((s) => {
    const here = open.filter((x) => x.stageId === s.id);
    return { stageId: s.id, name: s.name, probability: s.probability, count: here.length, amountMinor: sum(here.map((x) => x.amountMinor)) };
  });
  const months = Array.from({ length: 12 }, (_, i) => { const dt = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 12 + i, 1)); return dt.toISOString().slice(0, 7); });
  const revenueByMonth = months.map((month) => {
    const closed = deals.filter((x) => x.status !== "open" && closedOn(x).startsWith(month));
    return { month, wonMinor: sum(closed.filter((x) => x.status === "won").map((x) => x.amountMinor)), wonCount: closed.filter((x) => x.status === "won").length, lostCount: closed.filter((x) => x.status === "lost").length };
  });
  const atRisk = open
    .map((x) => {
      const reasons: string[] = [];
      const since = x.lastActivityAt ?? x.createdAt;
      const idle = daysBetween(since, ctx.now().toISOString());
      if (idle >= 14) reasons.push(`No activity for ${idle} days`);
      if (x.closeDate < d) reasons.push(`Close date ${x.closeDate} has passed`);
      if (!x.contactIds.length) reasons.push("No contact linked");
      return { id: x.id, name: x.name, amountMinor: x.amountMinor, ownerId: x.ownerId, stageName: stage(x)?.name ?? "", reasons };
    })
    .filter((x) => x.reasons.length)
    .sort((a, b) => b.amountMinor - a.amountMinor)
    .slice(0, 6);
  const acts30 = ctx.store.find("activities", ctx.tenant.id).filter((a) => a.at.slice(0, 10) >= addDays(d, -30));
  const allDeals = ctx.store.find("deals", ctx.tenant.id);
  // People who sell: a quota, or deals of their own.
  const leaderboard = users.filter((u) => u.quotaMinor > 0 || allDeals.some((x) => x.ownerId === u.id)).map((u) => {
    const mine = allDeals.filter((x) => x.ownerId === u.id);
    const won = sum(mine.filter((x) => x.status === "won" && closedOn(x) >= q.start && closedOn(x) <= q.end).map((x) => x.amountMinor));
    const stats = closedStats(mine, addDays(d, -90));
    return {
      userId: u.id, name: u.name, role: u.role, wonMinor: won, quotaMinor: u.quotaMinor, attainment: u.quotaMinor ? won / u.quotaMinor : null,
      openMinor: sum(mine.filter((x) => x.status === "open").map((x) => x.amountMinor)), winRate: stats.winRate, activities30d: acts30.filter((a) => a.userId === u.id).length,
    };
  }).sort((a, b) => b.wonMinor - a.wonMinor);
  const openTasks = ctx.store.find("tasks", ctx.tenant.id, { status: "open", ...(f.ownerId ? { ownerId: f.ownerId } : {}) });
  const velocity = last90.winRate !== null && last90.avgCycleDays && last90.avgWonMinor ? Math.round((open.length * last90.winRate * last90.avgWonMinor) / last90.avgCycleDays) : null;
  return {
    currency: ctx.tenant.currency, quarter: q.label, pipelineId: pipeline?.id ?? null,
    kpis: {
      openPipelineMinor: sum(open.map((x) => x.amountMinor)), openDeals: open.length,
      weightedMinor: Math.round(sum(open.map((x) => (x.amountMinor * (stage(x)?.probability ?? 0)) / 100))),
      wonQuarterMinor: wonQuarter, quotaMinor, attainment: quotaMinor ? wonQuarter / quotaMinor : null,
      winRate: last90.winRate, closedLast90: last90.closed, avgCycleDays: last90.avgCycleDays, avgWonMinor: last90.avgWonMinor,
      /** Expected revenue per day from the open pipeline: open deals × win rate × average won deal ÷ average cycle. */
      velocityPerDayMinor: velocity,
      overdueTasks: openTasks.filter((t) => t.due < d).length, dueToday: openTasks.filter((t) => t.due === d).length,
      newLeads7d: ctx.store.find("leads", ctx.tenant.id).filter((l) => l.createdAt.slice(0, 10) >= addDays(d, -7) && (!f.ownerId || l.ownerId === f.ownerId)).length,
    },
    funnel, revenueByMonth, atRisk, leaderboard, forecast: forecast(ctx, f),
  };
}

export function reports(ctx: Ctx, f: { from?: string; to?: string }) {
  requireRole(ctx, "admin", "manager");
  const d = today(ctx);
  const from = f.from ?? addDays(d, -180);
  const to = f.to ?? d;
  const { deals, pipelines } = scope(ctx);
  const closed = deals.filter((x) => x.status !== "open" && closedOn(x) >= from && closedOn(x) <= to);
  const lostReasons = new Map<string, { count: number; amountMinor: number }>();
  for (const x of closed.filter((x) => x.status === "lost")) {
    const r = lostReasons.get(x.lostReason || "No reason") ?? { count: 0, amountMinor: 0 };
    r.count++; r.amountMinor += x.amountMinor;
    lostReasons.set(x.lostReason || "No reason", r);
  }
  // Stage conversion: of the deals that entered a stage, how many went on to a later stage or were won.
  const stageConversion = [...pipelines.values()].map((p) => {
    const order = new Map(p.stages.map((s, i) => [s.id, i]));
    const deals_ = deals.filter((x) => x.pipelineId === p.id);
    const open = p.stages.filter((s) => s.kind === "open");
    return {
      pipelineId: p.id, pipeline: p.name,
      stages: open.map((s) => {
        const reached = deals_.filter((x) => x.stageHistory.some((h) => h.stageId === s.id));
        const advanced = reached.filter((x) => x.status === "won" || x.stageHistory.some((h) => (order.get(h.stageId) ?? -1) > (order.get(s.id) ?? 0) && p.stages[order.get(h.stageId)!]?.kind !== "lost"));
        return { stageId: s.id, name: s.name, reached: reached.length, advanced: advanced.length, rate: reached.length ? advanced.length / reached.length : null };
      }),
    };
  });
  const leads = ctx.store.find("leads", ctx.tenant.id).filter((l) => l.createdAt.slice(0, 10) >= from && l.createdAt.slice(0, 10) <= to);
  const sources = new Map<string, { leads: number; converted: number; scoreSum: number }>();
  for (const l of leads) {
    const s = sources.get(l.source || "Unknown") ?? { leads: 0, converted: 0, scoreSum: 0 };
    s.leads++; s.scoreSum += l.score; if (l.status === "converted") s.converted++;
    sources.set(l.source || "Unknown", s);
  }
  const users = new Map(ctx.store.find("users", ctx.tenant.id).map((u) => [u.id, u.name]));
  const acts = ctx.store.find("activities", ctx.tenant.id).filter((a) => a.at.slice(0, 10) >= from && a.at.slice(0, 10) <= to);
  const byRep = new Map<string, Record<string, number>>();
  for (const a of acts) { const r = byRep.get(a.userId) ?? {}; r[a.type] = (r[a.type] ?? 0) + 1; byRep.set(a.userId, r); }
  return {
    from, to,
    winLoss: { won: closed.filter((x) => x.status === "won").length, lost: closed.filter((x) => x.status === "lost").length, wonMinor: sum(closed.filter((x) => x.status === "won").map((x) => x.amountMinor)), lostMinor: sum(closed.filter((x) => x.status === "lost").map((x) => x.amountMinor)) },
    lostReasons: [...lostReasons].map(([reason, v]) => ({ reason, ...v })).sort((a, b) => b.count - a.count),
    stageConversion,
    leadSources: [...sources].map(([source, v]) => ({ source, leads: v.leads, converted: v.converted, conversionRate: v.leads ? v.converted / v.leads : 0, avgScore: Math.round(v.scoreSum / v.leads) })).sort((a, b) => b.leads - a.leads),
    activityByRep: [...byRep].map(([userId, counts]) => ({ userId, name: users.get(userId) ?? "Former user", counts, total: sum(Object.values(counts)) })).sort((a, b) => b.total - a.total),
  };
}

// ---- CSV exports --------------------------------------------------------------------------------------

/** CSV cell: quoted, and protected against spreadsheet formula injection (=, +, -, @ at the start). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

export type ExportKind = "deals" | "leads" | "contacts" | "companies" | "activities" | "tasks" | "audit";

export function exportCsv(ctx: Ctx, kind: ExportKind): RawBody {
  if (kind === "audit") requireRole(ctx, "admin");
  else if (!isManager(ctx)) requireRole(ctx, "admin", "manager");
  const t = ctx.tenant.id;
  const users = new Map(ctx.store.find("users", t).map((u) => [u.id, u.name]));
  const companies = new Map(ctx.store.find("companies", t).map((c) => [c.id, c.name]));
  const money = (m: number) => (m / 100).toFixed(2);
  let csv: string;
  switch (kind) {
    case "deals": {
      const { stage } = scope(ctx);
      const pipes = new Map(listPipelines(ctx).map((p) => [p.id, p.name]));
      csv = toCsv(["Deal", "Company", "Pipeline", "Stage", "Status", `Amount (${ctx.tenant.currency})`, "Close date", "Owner", "Forecast", "Lost reason", "Created", "Closed"],
        ctx.store.find("deals", t).map((d) => [d.name, d.companyId ? companies.get(d.companyId) : "", pipes.get(d.pipelineId), stage(d)?.name, d.status, money(d.amountMinor), d.closeDate, users.get(d.ownerId), forecastCategory(d, stage(d)), d.lostReason, d.createdAt.slice(0, 10), d.closedAt?.slice(0, 10)]));
      break;
    }
    case "leads":
      csv = toCsv(["First name", "Last name", "E-mail", "Company", "Title", "Industry", "Employees", "Country", "Source", "Status", "Score", "Grade", "Owner", "Created"],
        ctx.store.find("leads", t).map((l) => [l.firstName, l.lastName, l.email, l.companyName, l.title, l.industry, l.employees, l.country, l.source, l.status, l.score, l.grade, users.get(l.ownerId), l.createdAt.slice(0, 10)]));
      break;
    case "contacts":
      csv = toCsv(["First name", "Last name", "E-mail", "Phone", "Title", "Company", "Owner", "Do not e-mail"],
        ctx.store.find("contacts", t).map((c) => [c.firstName, c.lastName, c.email, c.phone, c.title, c.companyId ? companies.get(c.companyId) : "", users.get(c.ownerId), c.doNotEmail ? "yes" : "no"]));
      break;
    case "companies":
      csv = toCsv(["Name", "Domain", "Industry", "Employees", "Country", "Owner"], ctx.store.find("companies", t).map((c) => [c.name, c.domain, c.industry, c.employees, c.country, users.get(c.ownerId)]));
      break;
    case "activities":
      csv = toCsv(["When", "Type", "Subject", "By", "Deal", "Company"], ctx.store.find("activities", t).sort((a, b) => b.at.localeCompare(a.at)).map((a) => [a.at, a.type, a.subject, users.get(a.userId), a.dealId ? ctx.store.get("deals", t, a.dealId)?.name : "", a.companyId ? companies.get(a.companyId) : ""]));
      break;
    case "tasks":
      csv = toCsv(["Title", "Due", "Status", "Priority", "Owner", "Origin"], ctx.store.find("tasks", t).map((x) => [x.title, x.due, x.status, x.priority, users.get(x.ownerId), x.origin]));
      break;
    case "audit":
      csv = toCsv(["When", "Who", "Action", "Entity", "Summary", "Changes"], ctx.store.find("audit", t).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((a) => [a.createdAt, a.actorName, a.action, a.entity, a.summary, a.changes.map((c) => `${c.field}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`)]));
      break;
  }
  audit(ctx, "export", kind, "-", `Exported ${kind} as CSV`);
  return new RawBody("text/csv; charset=utf-8", csv, `pipeline-ai-${kind}-${today(ctx)}.csv`);
}
