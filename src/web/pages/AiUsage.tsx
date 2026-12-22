// AI usage and cost: every call metered in tokens, cost and latency; budget and limits for admins.
import { useState } from "react";
import { api } from "../backend.ts";
import { BarList, ChartCard, ColumnChart, ColumnTable, Meter } from "../charts.tsx";
import { dateTime, num, plural, usd } from "../format.ts";
import { Section } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Badge, Empty, Field, Icon, Loaded, PageHeader, useAction, useAsync } from "../ui.tsx";

interface Group { key: string; calls: number; inputTokens: number; outputTokens: number; costMicros: number; errors: number }
interface Usage {
  month: string; scope: "company" | "you"; configured: boolean; provider: string | null; model: string;
  priced: boolean; price: { inputPerMTok: number; outputPerMTok: number } | null;
  budgetMicros: number; spentMicros: number; enabled: boolean; perUserHourlyLimit: number;
  totals: { calls: number; errors: number; blocked: number; inputTokens: number; outputTokens: number; avgLatencyMs: number | null };
  byFeature: Group[]; byUser: Group[];
  byDay: { day: string; costMicros: number; calls: number }[];
  recent: { id: string; at: string; user: string; feature: string; model: string; inputTokens: number; outputTokens: number; costMicros: number | null; latencyMs: number; status: "ok" | "error" | "blocked"; error: string }[];
}
const FEATURE: Record<string, string> = { deal_coach: "Deal coach", email_draft: "E-mail drafts", assistant: "Assistant" };

function months(n: number) {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
}

export function AiUsage() {
  const { isAdmin } = useMe();
  const [month, setMonth] = useState(months(1)[0]!);
  const q = useAsync(() => api<Usage>("GET", "/ai/usage", undefined, { month }), [month]);
  return (
    <div className="page">
      <PageHeader title="AI usage & cost" sub={q.data ? (q.data.scope === "company" ? "Everyone in your company" : "Your own usage") : undefined}
        actions={<label className="inline-select"><span>Month</span><select value={month} onChange={(e) => setMonth(e.target.value)}>{months(12).map((m) => <option key={m} value={m}>{new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</option>)}</select></label>} />
      <Loaded q={q} label="Loading usage">
        {(u) => (
          <>
            <div className="explain">
              <Icon name="info" />
              <p>
                {u.configured ? <>Connected to <b>{u.provider}</b>, model <code>{u.model}</code>{u.price ? <> at ${u.price.inputPerMTok} input / ${u.price.outputPerMTok} output per million tokens (as set on the server)</> : <>, with no price set, so cost shows as “not priced” and only tokens are counted</>}. </> : <>No OpenAI key is set on {u.scope === "company" ? "this server" : "the server"}, so no AI calls are made. </>}
                Budgets and the hourly limit are checked before every call; a refused call is recorded as “blocked” and costs nothing.
              </p>
            </div>
            <div className="kpi-row">
              <div className="kpi"><span className="kpi-label">Cost</span><span className="kpi-value">{u.priced || u.spentMicros ? usd(u.spentMicros) : "not priced"}</span></div>
              <div className="kpi"><span className="kpi-label">Successful calls</span><span className="kpi-value">{num(u.totals.calls)}</span><span className="kpi-sub">{u.totals.errors} errors · {u.totals.blocked} blocked</span></div>
              <div className="kpi"><span className="kpi-label">Tokens</span><span className="kpi-value">{num(u.totals.inputTokens + u.totals.outputTokens)}</span><span className="kpi-sub">{num(u.totals.inputTokens)} in · {num(u.totals.outputTokens)} out</span></div>
              <div className="kpi"><span className="kpi-label">Average latency</span><span className="kpi-value">{u.totals.avgLatencyMs === null ? "—" : `${(u.totals.avgLatencyMs / 1000).toFixed(1)} s`}</span></div>
            </div>
            <div className="grid-2">
              <ChartCard title="Cost by day" table={<ColumnTable columns={u.byDay.map((d) => ({ label: d.day.slice(8), values: { costMicros: d.costMicros, calls: d.calls } }))} series={[{ key: "costMicros", label: "Cost (USD)", color: "var(--series-1)" }]} format={usd} caption="Cost by day" />}>
                {u.byDay.every((d) => d.calls === 0 && d.costMicros === 0) ? <Empty icon="meter" title="No AI calls this month" /> : (
                  <ColumnChart height={190} columns={u.byDay.map((d) => ({ label: String(Number(d.day.slice(8))), values: { costMicros: d.costMicros }, note: `${d.day} · ${plural(d.calls, "call")}` }))} series={[{ key: "costMicros", label: "Cost", color: "var(--series-1)" }]} format={usd} ariaLabel="AI cost by day" />
                )}
              </ChartCard>
              <Section title="Budget and limits">
                {u.budgetMicros > 0 ? <Meter value={u.spentMicros} max={u.budgetMicros} label="Monthly budget" format={usd} /> : <p className="muted">No monthly budget is set{isAdmin ? "; set one below" : ""}.</p>}
                <dl className="facts">
                  <dt>AI for this company</dt><dd>{u.enabled ? <Badge tone="good">On</Badge> : <Badge tone="neutral">Off</Badge>}</dd>
                  <dt>Per-user limit</dt><dd>{u.perUserHourlyLimit} calls an hour</dd>
                </dl>
                {isAdmin && <AiSettings u={u} />}
              </Section>
            </div>
            <div className="grid-2">
              <Section title="By feature">{!u.byFeature.length ? <p className="muted">No calls.</p> : <BarList rows={u.byFeature.map((g) => ({ key: g.key, label: FEATURE[g.key] ?? g.key, sub: `${plural(g.calls, "call")} · ${num(g.inputTokens + g.outputTokens)} tokens`, value: g.costMicros }))} format={usd} />}</Section>
              {u.scope === "company" && <Section title="By person">{!u.byUser.length ? <p className="muted">No calls.</p> : <BarList rows={u.byUser.map((g) => ({ key: g.key, label: g.key, sub: `${plural(g.calls, "call")}${g.errors ? ` · ${g.errors} errors/blocked` : ""}`, value: g.costMicros }))} format={usd} />}</Section>}
            </div>
            <Section title="Recent calls">
              {!u.recent.length ? <p className="muted">None this month.</p> : (
                <div className="table-wrap" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)"><table className="table compact">
                  <thead><tr><th scope="col">When</th>{u.scope === "company" && <th scope="col">Who</th>}<th scope="col">Feature</th><th scope="col">Model</th><th scope="col" className="num">Tokens in / out</th><th scope="col" className="num">Cost</th><th scope="col" className="num">Latency</th><th scope="col">Result</th></tr></thead>
                  <tbody>{u.recent.map((r) => (
                    <tr key={r.id}>
                      <td>{dateTime(r.at)}</td>{u.scope === "company" && <td>{r.user}</td>}<td>{FEATURE[r.feature] ?? r.feature}</td><td><code>{r.model}</code></td>
                      <td className="num">{num(r.inputTokens)} / {num(r.outputTokens)}</td><td className="num">{usd(r.costMicros)}</td><td className="num">{r.latencyMs ? `${(r.latencyMs / 1000).toFixed(1)} s` : "—"}</td>
                      <td>{r.status === "ok" ? <Badge tone="good"><Icon name="check" />OK</Badge> : <span title={r.error}><Badge tone={r.status === "blocked" ? "warn" : "bad"}><Icon name="alert" />{r.status === "blocked" ? "Blocked" : "Error"}</Badge></span>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Section>
          </>
        )}
      </Loaded>
    </div>
  );
}

function AiSettings({ u }: { u: Usage }) {
  const [enabled, setEnabled] = useState(u.enabled);
  const [budget, setBudget] = useState(String(u.budgetMicros / 1_000_000));
  const [limit, setLimit] = useState(String(u.perUserHourlyLimit));
  const a = useAction();
  return (
    <form className="form-grid one ai-settings" onSubmit={(e) => { e.preventDefault(); void a.run(() => api("PATCH", "/ai/settings", { enabled, monthlyBudgetMicros: Math.round(Number(budget || "0") * 1_000_000), perUserHourlyLimit: Number(limit) }), "AI settings saved"); }}>
      <label className="check"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Allow AI features for this company</label>
      <Field label="Monthly budget (USD)" hint="0 means no limit. Calls are refused once the month's spend reaches it.">{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />}</Field>
      <Field label="Calls per person per hour">{(id) => <input id={id} type="number" min={1} max={1000} value={limit} onChange={(e) => setLimit(e.target.value)} />}</Field>
      <div className="form-actions"><button className="btn primary" disabled={a.busy}>Save AI settings</button></div>
    </form>
  );
}
