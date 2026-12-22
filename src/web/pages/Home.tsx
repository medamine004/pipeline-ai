// Home: the quarter at a glance. KPIs, forecast against quota, revenue trend, funnel, deals at risk,
// leaderboard and today's tasks.
import { useState } from "react";
import type { Task } from "../../core/types.ts";
import { api } from "../backend.ts";
import { BarList, ChartCard, ColumnChart, ColumnTable } from "../charts.tsx";
import type { Column, Series } from "../charts.tsx";
import { money, monthLabel, pct, plural } from "../format.ts";
import { OwnerSelect, Section, TaskList, moneyCompact, useUsers } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Empty, Icon, Loaded, PageHeader, useAsync } from "../ui.tsx";

export interface Dashboard {
  quarter: string;
  kpis: {
    openPipelineMinor: number; openDeals: number; weightedMinor: number; wonQuarterMinor: number; quotaMinor: number; attainment: number | null;
    winRate: number | null; closedLast90: number; avgCycleDays: number | null; avgWonMinor: number | null; velocityPerDayMinor: number | null;
    overdueTasks: number; dueToday: number; newLeads7d: number;
  };
  funnel: { stageId: string; name: string; probability: number; count: number; amountMinor: number }[];
  revenueByMonth: { month: string; wonMinor: number; wonCount: number; lostCount: number }[];
  atRisk: { id: string; name: string; amountMinor: number; ownerId: string; stageName: string; reasons: string[] }[];
  leaderboard: { userId: string; name: string; wonMinor: number; quotaMinor: number; attainment: number | null; openMinor: number; winRate: number | null; activities30d: number }[];
  forecast: Forecast;
}
export interface Forecast {
  quarter: string; quotaMinor: number;
  months: { month: string; closedWonMinor: number; commitMinor: number; bestCaseMinor: number; pipelineMinor: number; weightedMinor: number }[];
  totals: { closedWonMinor: number; commitMinor: number; bestCaseMinor: number; pipelineMinor: number; weightedMinor: number; expectedMinor: number; gapToQuotaMinor: number | null };
}

/** Ordinal ramp, darkest = most certain. Validated light and dark in styles.css. */
export const FORECAST_SERIES: Series[] = [
  { key: "closedWonMinor", label: "Closed won", color: "var(--fc-won)" },
  { key: "commitMinor", label: "Commit", color: "var(--fc-commit)" },
  { key: "bestCaseMinor", label: "Best case", color: "var(--fc-best)" },
  { key: "pipelineMinor", label: "Pipeline", color: "var(--fc-pipe)" },
];

export function forecastColumns(f: Forecast): Column[] {
  return f.months.map((m) => ({ label: monthLabel(m.month), values: { closedWonMinor: m.closedWonMinor, commitMinor: m.commitMinor, bestCaseMinor: m.bestCaseMinor, pipelineMinor: m.pipelineMinor } }));
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "warn" | "bad" }) {
  return (
    <div className={`kpi${tone ? ` ${tone}` : ""}`}>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  );
}

export function Home() {
  const { user, isManager } = useMe();
  const { name } = useUsers();
  const [owner, setOwner] = useState(isManager ? "" : user.id);
  const q = useAsync(() => api<Dashboard>("GET", "/analytics/dashboard", undefined, { ownerId: owner || undefined }), [owner]);
  const tasks = useAsync(() => api<{ items: Task[] }>("GET", "/tasks", undefined, { ownerId: user.id, status: "open", pageSize: 8 }), [user.id]);
  const hour = new Date().getHours();
  return (
    <div className="page">
      <PageHeader
        title={`Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, ${user.name.split(" ")[0]}`}
        sub={q.data ? `${q.data.forecast.quarter} · ${owner ? (owner === user.id ? "your numbers" : name(owner)) : "whole team"}` : undefined}
        actions={<label className="inline-select"><span>Show</span><OwnerSelect value={owner} onChange={setOwner} allowAll="Whole team" /></label>}
      />
      <Loaded q={q} label="Loading your dashboard">
        {(d) => (
          <>
            <div className="kpi-row">
              <Kpi label="Won this quarter" value={money(d.kpis.wonQuarterMinor)} sub={d.kpis.quotaMinor ? `${pct(d.kpis.attainment)} of ${moneyCompact(d.kpis.quotaMinor)} quota` : "No quota set"} {...(d.kpis.attainment !== null && d.kpis.attainment >= 1 ? { tone: "good" as const } : {})} />
              <Kpi label="Open pipeline" value={moneyCompact(d.kpis.openPipelineMinor)} sub={`${plural(d.kpis.openDeals, "deal")} · ${moneyCompact(d.kpis.weightedMinor)} weighted`} />
              <Kpi label="Win rate, last 90 days" value={pct(d.kpis.winRate)} sub={`${plural(d.kpis.closedLast90, "deal")} closed${d.kpis.avgCycleDays !== null ? ` · ${d.kpis.avgCycleDays}-day cycle` : ""}`} />
              <Kpi label="Tasks" value={String(d.kpis.overdueTasks + d.kpis.dueToday)} sub={`${d.kpis.overdueTasks} overdue · ${d.kpis.dueToday} due today`} {...(d.kpis.overdueTasks ? { tone: "warn" as const } : {})} />
            </div>

            <div className="grid-2">
              <ChartCard
                title={`Forecast, ${d.forecast.quarter}`}
                sub={<>Expected {money(d.forecast.totals.expectedMinor)} (closed + commit){d.forecast.totals.gapToQuotaMinor !== null && <> · gap to quota <b>{money(d.forecast.totals.gapToQuotaMinor)}</b></>}</>}
                series={FORECAST_SERIES}
                table={<ColumnTable columns={forecastColumns(d.forecast)} series={FORECAST_SERIES} format={(n) => money(n)} caption="Forecast by month" />}
              >
                <ColumnChart columns={forecastColumns(d.forecast)} series={FORECAST_SERIES} format={moneyCompact} ariaLabel={`Forecast for ${d.forecast.quarter} by month`}
                  {...(d.forecast.quotaMinor ? { reference: { value: Math.round(d.forecast.quotaMinor / 3), label: "Monthly quota" } } : {})} />
              </ChartCard>
              <ChartCard
                title="Won revenue, last 12 months"
                sub={`${plural(d.revenueByMonth.reduce((a, m) => a + m.wonCount, 0), "deal")} won · ${d.revenueByMonth.reduce((a, m) => a + m.lostCount, 0)} lost`}
                table={<ColumnTable columns={d.revenueByMonth.map((m) => ({ label: monthLabel(m.month), values: { wonMinor: m.wonMinor } }))} series={[{ key: "wonMinor", label: "Won", color: "var(--series-1)" }]} format={(n) => money(n)} caption="Won revenue by month" />}
              >
                <ColumnChart
                  columns={d.revenueByMonth.map((m) => ({ label: monthLabel(m.month), values: { wonMinor: m.wonMinor }, note: `${m.wonCount} won · ${m.lostCount} lost` }))}
                  series={[{ key: "wonMinor", label: "Won", color: "var(--series-1)" }]} format={moneyCompact} ariaLabel="Won revenue by month, last 12 months" />
              </ChartCard>
            </div>

            <div className="grid-3">
              <Section title="Open pipeline by stage" actions={<a className="btn ghost small" href="#/pipeline">Board<Icon name="right" /></a>}>
                {d.funnel.every((s) => s.count === 0) ? <Empty title="No open deals" /> : (
                  <BarList rows={d.funnel.map((s) => ({ key: s.stageId, label: s.name, sub: `${plural(s.count, "deal")} · ${s.probability}%`, value: s.amountMinor }))} format={moneyCompact} />
                )}
              </Section>
              <Section title="Deals at risk" actions={<span className="badge-note" title="Rules, not AI: no activity for 14+ days, close date passed, or no contact linked."><Icon name="info" />Rule-based</span>}>
                {!d.atRisk.length ? <Empty icon="check" title="Nothing at risk">Every open deal has recent activity, a future close date and a contact.</Empty> : (
                  <ul className="risk-list">
                    {d.atRisk.map((r) => (
                      <li key={r.id}>
                        <a href={`#/deals/${r.id}`}><b>{r.name}</b><span className="num">{moneyCompact(r.amountMinor)}</span></a>
                        <small>{r.stageName} · {name(r.ownerId)}</small>
                        <ul className="reasons">{r.reasons.map((x) => <li key={x}><Icon name="alert" />{x}</li>)}</ul>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Your open tasks" actions={<a className="btn ghost small" href="#/tasks">All tasks<Icon name="right" /></a>}>
                <Loaded q={tasks}>{(t) => (t.items.length ? <TaskList tasks={t.items} /> : <Empty icon="check" title="All clear">No open tasks.</Empty>)}</Loaded>
              </Section>
            </div>

            {d.leaderboard.length > 0 && (
              <Section title={`Team, ${d.forecast.quarter}`} className="leaderboard">
                <div className="table-wrap" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)">
                  <table className="table">
                    <thead><tr><th scope="col">Rep</th><th scope="col" className="num">Won</th><th scope="col">Quota attainment</th><th scope="col" className="num">Open pipeline</th><th scope="col" className="num">Win rate (90 d)</th><th scope="col" className="num">Activities (30 d)</th></tr></thead>
                    <tbody>
                      {d.leaderboard.map((l) => (
                        <tr key={l.userId}>
                          <th scope="row">{l.name}</th>
                          <td className="num">{money(l.wonMinor)}</td>
                          <td>{l.attainment === null ? <span className="muted">No quota</span> : (
                            <div className="attain"><div className="attain-track" aria-hidden="true"><span style={{ width: `${Math.min(100, l.attainment * 100)}%` }} /></div><span className="num">{pct(l.attainment)}</span></div>
                          )}</td>
                          <td className="num">{money(l.openMinor)}</td>
                          <td className="num">{pct(l.winRate)}</td>
                          <td className="num">{l.activities30d}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}
