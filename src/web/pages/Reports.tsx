// Reports for managers: forecast by quarter, win/loss, lost reasons, stage conversion, lead sources,
// activity by rep, and CSV exports.
import { useState } from "react";
import { api, downloadCsv } from "../backend.ts";
import { BarList, ChartCard, ColumnChart, ColumnTable } from "../charts.tsx";
import { money, pct, plural, plusDays, todayIso } from "../format.ts";
import { OwnerSelect, Section, moneyCompact } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Empty, Icon, Loaded, PageHeader, useAsync } from "../ui.tsx";
import { FORECAST_SERIES, forecastColumns } from "./Home.tsx";
import type { Forecast } from "./Home.tsx";

interface ReportData {
  from: string; to: string;
  winLoss: { won: number; lost: number; wonMinor: number; lostMinor: number };
  lostReasons: { reason: string; count: number; amountMinor: number }[];
  stageConversion: { pipelineId: string; pipeline: string; stages: { stageId: string; name: string; reached: number; advanced: number; rate: number | null }[] }[];
  leadSources: { source: string; leads: number; converted: number; conversionRate: number; avgScore: number }[];
  activityByRep: { userId: string; name: string; counts: Record<string, number>; total: number }[];
}

const RANGES = [["90", "Last 90 days"], ["180", "Last 6 months"], ["365", "Last 12 months"]] as const;
const ACT_SERIES = [
  { key: "call", label: "Calls", color: "var(--series-1)" },
  { key: "meeting", label: "Meetings", color: "var(--series-2)" },
];

export function Reports() {
  const { isAdmin } = useMe();
  const [range, setRange] = useState<(typeof RANGES)[number][0]>("180");
  const [quarter, setQuarter] = useState(0);
  const [owner, setOwner] = useState("");
  const q = useAsync(() => api<ReportData>("GET", "/reports", undefined, { from: plusDays(-Number(range)), to: todayIso() }), [range]);
  const f = useAsync(() => api<Forecast>("GET", "/analytics/forecast", undefined, { quarter, ownerId: owner || undefined }), [quarter, owner]);
  return (
    <div className="page">
      <PageHeader title="Reports" actions={<label className="inline-select"><span>Period</span><select value={range} onChange={(e) => setRange(e.target.value as typeof range)}>{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>} />

      <Loaded q={f} label="Loading the forecast">
        {(fc) => (
          <ChartCard title={`Forecast, ${fc.quarter}`}
            sub={<>Closed {money(fc.totals.closedWonMinor)} · commit {money(fc.totals.commitMinor)} · best case {money(fc.totals.bestCaseMinor)} · pipeline {money(fc.totals.pipelineMinor)} · weighted {money(fc.totals.weightedMinor)}</>}
            series={FORECAST_SERIES}
            actions={<>
              <label className="inline-select small"><span className="sr-only">Owner</span><OwnerSelect value={owner} onChange={setOwner} allowAll="Whole team" /></label>
              <button className="btn ghost small icon-only" aria-label="Previous quarter" disabled={quarter <= -8} onClick={() => setQuarter((x) => x - 1)}><Icon name="left" /></button>
              <button className="btn ghost small" disabled={quarter === 0} onClick={() => setQuarter(0)}>This quarter</button>
              <button className="btn ghost small icon-only" aria-label="Next quarter" disabled={quarter >= 4} onClick={() => setQuarter((x) => x + 1)}><Icon name="right" /></button>
            </>}
            table={<ColumnTable columns={forecastColumns(fc)} series={FORECAST_SERIES} format={(n) => money(n)} caption={`Forecast ${fc.quarter}`} />}>
            <ColumnChart columns={forecastColumns(fc)} series={FORECAST_SERIES} format={moneyCompact} ariaLabel={`Forecast ${fc.quarter} by month`}
              {...(fc.quotaMinor ? { reference: { value: Math.round(fc.quotaMinor / 3), label: "Monthly quota" } } : {})} />
            <p className="chart-foot">Commit and best case come from each deal's stage probability (75%+ commit, 40%+ best case) unless the owner set the category by hand. {fc.totals.gapToQuotaMinor !== null && <>Quota {money(fc.quotaMinor)}, gap after closed + commit: <b>{money(fc.totals.gapToQuotaMinor)}</b>.</>}</p>
          </ChartCard>
        )}
      </Loaded>

      <Loaded q={q} label="Loading reports">
        {(r) => (
          <>
            <div className="kpi-row">
              <div className="kpi"><span className="kpi-label">Won</span><span className="kpi-value">{r.winLoss.won}</span><span className="kpi-sub">{money(r.winLoss.wonMinor)}</span></div>
              <div className="kpi"><span className="kpi-label">Lost</span><span className="kpi-value">{r.winLoss.lost}</span><span className="kpi-sub">{money(r.winLoss.lostMinor)}</span></div>
              <div className="kpi"><span className="kpi-label">Win rate</span><span className="kpi-value">{pct(r.winLoss.won + r.winLoss.lost ? r.winLoss.won / (r.winLoss.won + r.winLoss.lost) : null)}</span><span className="kpi-sub">by deal count</span></div>
              <div className="kpi"><span className="kpi-label">Win rate by value</span><span className="kpi-value">{pct(r.winLoss.wonMinor + r.winLoss.lostMinor ? r.winLoss.wonMinor / (r.winLoss.wonMinor + r.winLoss.lostMinor) : null)}</span></div>
            </div>
            <div className="grid-2">
              <Section title="Why deals were lost">
                {!r.lostReasons.length ? <Empty icon="check" title="No lost deals in this period" /> : (
                  <BarList rows={r.lostReasons.map((x) => ({ key: x.reason, label: x.reason, sub: money(x.amountMinor), value: x.count }))} format={(n) => `${n} deal${n === 1 ? "" : "s"}`} />
                )}
              </Section>
              <Section title="Stage conversion" actions={<span className="badge-note"><Icon name="info" />Of the deals that reached a stage, the share that moved on</span>}>
                {r.stageConversion.map((p) => (
                  <div key={p.pipelineId}>
                    {r.stageConversion.length > 1 && <h3 className="sub-head">{p.pipeline}</h3>}
                    <BarList max={1} rows={p.stages.map((s) => ({ key: s.stageId, label: s.name, sub: `${s.advanced} of ${s.reached}`, value: s.rate ?? 0 }))} format={(n) => pct(n)} />
                  </div>
                ))}
              </Section>
            </div>
            <div className="grid-2">
              <Section title="Lead sources">
                {!r.leadSources.length ? <Empty title="No leads in this period" /> : (
                  <div className="table-wrap" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)"><table className="table compact">
                    <thead><tr><th scope="col">Source</th><th scope="col" className="num">Leads</th><th scope="col" className="num">Converted</th><th scope="col" className="num">Rate</th><th scope="col" className="num">Avg score</th></tr></thead>
                    <tbody>{r.leadSources.map((s) => <tr key={s.source}><th scope="row">{s.source}</th><td className="num">{s.leads}</td><td className="num">{s.converted}</td><td className="num">{pct(s.conversionRate)}</td><td className="num">{s.avgScore}</td></tr>)}</tbody>
                  </table></div>
                )}
              </Section>
              <ChartCard title="Calls and meetings by rep" series={ACT_SERIES}
                table={<div className="table-wrap" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)"><table className="table compact"><thead><tr><th scope="col">Rep</th>{["call", "meeting", "email", "reply", "note"].map((k) => <th key={k} scope="col" className="num">{k[0]!.toUpperCase() + k.slice(1)}s</th>)}<th scope="col" className="num">Total</th></tr></thead>
                  <tbody>{r.activityByRep.map((x) => <tr key={x.userId}><th scope="row">{x.name}</th>{["call", "meeting", "email", "reply", "note"].map((k) => <td key={k} className="num">{x.counts[k] ?? 0}</td>)}<td className="num">{x.total}</td></tr>)}</tbody></table></div>}>
                {!r.activityByRep.length ? <Empty title="No activity in this period" /> : (
                  <ColumnChart height={200} columns={r.activityByRep.map((x) => ({ label: x.name.split(" ")[0]!, values: { call: x.counts.call ?? 0, meeting: x.counts.meeting ?? 0 }, note: `${plural(x.total, "activity", "activities")} in all` }))} series={ACT_SERIES} format={(n) => String(Math.round(n))} ariaLabel="Calls and meetings by rep" />
                )}
              </ChartCard>
            </div>
            <Section title="Exports" className="exports">
              <p className="muted">CSV files open in Excel, Numbers and Google Sheets. Cells that start with = + - or @ are escaped so a spreadsheet cannot run them as formulas.</p>
              <div className="export-buttons">
                {(["deals", "leads", "contacts", "companies", "activities", "tasks"] as const).map((k) => <button key={k} className="btn" onClick={() => void downloadCsv(`/exports/${k}`)}><Icon name="download" />{k[0]!.toUpperCase() + k.slice(1)}</button>)}
                {isAdmin && <button className="btn" onClick={() => void downloadCsv("/exports/audit")}><Icon name="download" />Audit log</button>}
              </div>
            </Section>
          </>
        )}
      </Loaded>
    </div>
  );
}
