// Deals: a filterable table, and the deal page with its stage path, timeline, tasks, e-mails,
// rule-based signals and the AI deal coach.
import { useState } from "react";
import type { Activity, Company, Contact, Deal, Email, Enrollment, ForecastCategory, Pipeline, Stage, Task } from "../../core/types.ts";
import { api, downloadCsv } from "../backend.ts";
import { date, money, usd } from "../format.ts";
import { AiNotConnected, DealDialog, EmailComposer, EmailStatus, FORECAST_LABEL, LogActivity, OwnerSelect, Section, StatusBadge, TaskDialog, TaskList, Timeline, usePipelines, useUsers } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Avatar, Badge, Dialog, Empty, Icon, Loaded, PageHeader, Pager, navigate, useAction, useAsync, useDebounced } from "../ui.tsx";
import { LostDialog } from "./Pipeline.tsx";

type Row = Deal & { companyName: string; stageName: string; probability: number; forecast: ForecastCategory | "closed_won" | "closed_lost" };

export function DealsList() {
  const { isManager, user } = useMe();
  const { name } = useUsers();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"open" | "won" | "lost" | "">("open");
  const [owner, setOwner] = useState(isManager ? "" : user.id);
  const [sort, setSort] = useState<"closeDate" | "amount" | "updated">("closeDate");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const list = useAsync(() => api<{ items: Row[]; total: number; page: number; pageSize: number }>("GET", "/deals", undefined, { q: dq || undefined, status: status || undefined, ownerId: owner || undefined, sort, page, pageSize: 25 }), [dq, status, owner, sort, page]);
  const exportCsv = isManager ? <button className="btn" onClick={() => void downloadCsv("/exports/deals")}><Icon name="download" />Export CSV</button> : null;
  return (
    <div className="page">
      <PageHeader title="Deals" sub={list.data ? `${list.data.total} deal${list.data.total === 1 ? "" : "s"}` : undefined}
        actions={<>{exportCsv}<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New deal</button></>} />
      <div className="filters" role="group" aria-label="Filters">
        <div className="search-box"><Icon name="search" /><input type="search" aria-label="Search deals" placeholder="Search by deal or company" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <div className="seg" role="radiogroup" aria-label="Status">
          {([["open", "Open"], ["won", "Won"], ["lost", "Lost"], ["", "All"]] as const).map(([v, l]) => <button key={l} role="radio" aria-checked={status === v} className={status === v ? "on" : ""} onClick={() => { setStatus(v); setPage(1); }}>{l}</button>)}
        </div>
        <label className="inline-select"><span>Owner</span><OwnerSelect value={owner} onChange={(v) => { setOwner(v); setPage(1); }} allowAll="Everyone" /></label>
        <label className="inline-select"><span>Sort</span><select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="closeDate">Close date</option><option value="amount">Amount</option><option value="updated">Recently updated</option></select></label>
      </div>
      <Loaded q={list} label="Loading deals">
        {(d) => !d.items.length ? <Empty icon="deal" title="No deals match" action={<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New deal</button>}>Try another filter or create a deal.</Empty> : (
          <>
            <div className="table-wrap card flush" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)">
              <table className="table">
                <thead><tr><th scope="col">Deal</th><th scope="col">Stage</th><th scope="col" className="num">Amount</th><th scope="col">Close date</th><th scope="col">Forecast</th><th scope="col">Owner</th></tr></thead>
                <tbody>
                  {d.items.map((x) => (
                    <tr key={x.id} className="row-link" onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) navigate(`/deals/${x.id}`); }}>
                      <th scope="row"><a href={`#/deals/${x.id}`}>{x.name}</a><small className="sub">{x.companyName || "No company"}</small></th>
                      <td>{x.status === "open" ? <>{x.stageName} <span className="muted">{x.probability}%</span></> : <StatusBadge status={x.status} />}</td>
                      <td className="num">{money(x.amountMinor)}</td>
                      <td className={x.status === "open" && x.closeDate < new Date().toISOString().slice(0, 10) ? "late" : ""}>{date(x.closeDate)}</td>
                      <td>{FORECAST_LABEL[x.forecast]}{x.forecastOverride && <span className="muted" title="Set by hand"> · manual</span>}</td>
                      <td><span className="owner"><Avatar name={name(x.ownerId)} size={22} />{name(x.ownerId)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </>
        )}
      </Loaded>
      {creating && <DealDialog onClose={(x) => { setCreating(false); if (x) navigate(`/deals/${x.id}`); }} />}
    </div>
  );
}

interface DealDetailData {
  deal: Deal; pipeline: Pipeline; forecast: ForecastCategory | "closed_won" | "closed_lost"; company: Company | null; contacts: Contact[];
  activities: Activity[]; tasks: Task[]; emails: Email[]; enrollments: Enrollment[]; signals: { level: "warn" | "info"; text: string }[];
}

export function DealDetail({ id }: { id: string }) {
  const q = useAsync(() => api<DealDetailData>("GET", `/deals/${id}`), [id]);
  return <div className="page"><Loaded q={q} label="Loading the deal">{(d) => <DealView d={d} />}</Loaded></div>;
}

function DealView({ d }: { d: DealDetailData }) {
  const { name } = useUsers();
  const { isManager, user } = useMe();
  const pipelines = usePipelines();
  const [editing, setEditing] = useState(false);
  const [task, setTask] = useState(false);
  const [mailTo, setMailTo] = useState<Contact | null>(null);
  const [losing, setLosing] = useState<Stage | null>(null);
  const [linking, setLinking] = useState(false);
  const a = useAction();
  const { deal, pipeline } = d;
  const canEdit = isManager || deal.ownerId === user.id;
  const move = (s: Stage, lostReason?: string) => {
    if (s.kind === "lost" && !lostReason) { setLosing(s); return; }
    void a.run(() => api("POST", `/deals/${deal.id}/move`, { stageId: s.id, version: deal.version, ...(lostReason ? { lostReason } : {}) }), s.kind === "won" ? "Marked won" : s.kind === "lost" ? "Marked lost" : `Moved to ${s.name}`);
  };
  const current = pipeline.stages.findIndex((s) => s.id === deal.stageId);
  const open = pipeline.stages.filter((s) => s.kind === "open");
  const won = pipeline.stages.find((s) => s.kind === "won");
  const lost = pipeline.stages.find((s) => s.kind === "lost");
  const stage = pipeline.stages[current];
  return (
    <>
      <PageHeader back={{ to: "/deals", label: "Deals" }}
        title={<>{deal.name} <StatusBadge status={deal.status} /></>}
        sub={<>{d.company ? <a href={`#/companies/${d.company.id}`}>{d.company.name}</a> : "No company"} · {money(deal.amountMinor)} · closes {date(deal.closeDate, true)} · {name(deal.ownerId)}{pipelines.length > 1 && ` · ${pipeline.name}`}</>}
        actions={canEdit ? <>
          <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" />Edit</button>
          {deal.status === "open" && won && <button className="btn good" disabled={a.busy} onClick={() => move(won)}><Icon name="check" />Won</button>}
          {deal.status === "open" && lost && <button className="btn" disabled={a.busy} onClick={() => move(lost)}>Lost</button>}
          {deal.status !== "open" && open[0] && <button className="btn" disabled={a.busy} onClick={() => move(open[open.length - 1]!)}>Reopen</button>}
        </> : undefined} />

      {deal.status === "open" ? (
        <ol className="stage-path" aria-label="Stage">
          {open.map((s) => {
            const i = pipeline.stages.indexOf(s);
            const state = i < current ? "done" : i === current ? "current" : "next";
            return (
              <li key={s.id} className={state}>
                <button disabled={!canEdit || a.busy || state === "current"} onClick={() => move(s)} aria-current={state === "current" ? "step" : undefined} title={state === "current" ? "Current stage" : `Move to ${s.name}`}>
                  {state === "done" && <Icon name="check" />}<span>{s.name}</span><small>{s.probability}%</small>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className={`closed-banner ${deal.status}`}>
          <Icon name={deal.status === "won" ? "check" : "close"} />
          <span>{deal.status === "won" ? "Won" : "Lost"} on {date(deal.closedAt, true)}{deal.status === "lost" && deal.lostReason && <> · Reason: <b>{deal.lostReason}</b></>}</span>
        </div>
      )}

      <div className="detail-grid">
        <div className="detail-main">
          {d.signals.length > 0 && (
            <section className="signals" aria-label="Signals">
              <header><Icon name="info" /><b>Signals</b><small>Simple rules on this deal's data, not AI</small></header>
              <ul>{d.signals.map((s) => <li key={s.text} className={s.level}><Icon name={s.level === "warn" ? "alert" : "info"} />{s.text}</li>)}</ul>
            </section>
          )}
          <AiCoach dealId={deal.id} open={deal.status === "open"} />
          <Section title="Log activity"><LogActivity links={{ dealId: deal.id, companyId: deal.companyId, contactId: d.contacts[0]?.id ?? null }} /></Section>
          <Section title="Timeline"><Timeline items={d.activities} empty="No calls, meetings or notes yet." /></Section>
        </div>
        <aside className="detail-side">
          <Section title="Details">
            <dl className="facts">
              <dt>Amount</dt><dd className="num">{money(deal.amountMinor)}</dd>
              <dt>Stage</dt><dd>{stage?.name ?? "—"} {stage && <span className="muted">({stage.probability}%)</span>}</dd>
              <dt>Forecast</dt><dd>{FORECAST_LABEL[d.forecast]}{deal.forecastOverride && <span className="muted"> · set by hand</span>}</dd>
              <dt>Close date</dt><dd>{date(deal.closeDate, true)}</dd>
              <dt>Owner</dt><dd>{name(deal.ownerId)}</dd>
              <dt>Created</dt><dd>{date(deal.createdAt, true)}</dd>
            </dl>
          </Section>
          <Section title="People" actions={canEdit ? <button className="btn ghost small" onClick={() => setLinking(true)}><Icon name="plus" />Add</button> : undefined}>
            {!d.contacts.length ? <p className="muted">No one linked yet.</p> : (
              <ul className="people">
                {d.contacts.map((c) => (
                  <li key={c.id}>
                    <Avatar name={`${c.firstName} ${c.lastName}`} />
                    <div><a href={`#/contacts/${c.id}`}>{c.firstName} {c.lastName}</a><small>{c.title || "No title"}{c.doNotEmail && " · no e-mail"}</small></div>
                    {c.email && !c.doNotEmail && <button className="btn ghost icon-only" aria-label={`E-mail ${c.firstName}`} onClick={() => setMailTo(c)}><Icon name="mail" /></button>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Tasks" actions={<button className="btn ghost small" onClick={() => setTask(true)}><Icon name="plus" />Add</button>}>
            <TaskList tasks={d.tasks} showLinks={false} />
          </Section>
          <Section title="E-mail">
            {!d.emails.length ? <p className="muted">No e-mails for this deal.</p> : (
              <ul className="mini-list">{d.emails.map((e) => <li key={e.id}><a href="#/emails">{e.subject || "(no subject)"}</a><EmailStatus e={e} /></li>)}</ul>
            )}
            {d.enrollments.filter((x) => x.status === "active").length > 0 && <p className="muted small">In an active sequence. It stops when the contact replies or the deal closes.</p>}
          </Section>
          <Section title="Stage history">
            <ol className="history">
              {[...deal.stageHistory].reverse().map((h, i) => <li key={i}><b>{pipeline.stages.find((s) => s.id === h.stageId)?.name ?? "Removed stage"}</b><small>{date(h.at, true)} · {name(h.by)}</small></li>)}
            </ol>
          </Section>
        </aside>
      </div>
      {editing && <DealDialog initial={deal} onClose={() => setEditing(false)} />}
      {task && <TaskDialog links={{ dealId: deal.id }} onClose={() => setTask(false)} />}
      {mailTo && <EmailComposer contact={mailTo} dealId={deal.id} onClose={() => setMailTo(null)} />}
      {losing && <LostDialog deal={deal} onClose={(r) => { const s = losing; setLosing(null); if (r) move(s, r); }} />}
      {linking && <LinkContact deal={deal} companyId={deal.companyId} onClose={() => setLinking(false)} />}
    </>
  );
}

function LinkContact({ deal, companyId, onClose }: { deal: Deal; companyId: string | null; onClose: () => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const list = useAsync(() => api<{ items: Contact[] }>("GET", "/contacts", undefined, { q: dq || undefined, companyId: !dq && companyId ? companyId : undefined, pageSize: 20 }), [dq, companyId]);
  const a = useAction();
  return (
    <Dialog title="Add a person to this deal" onClose={onClose}>
      <div className="search-box"><Icon name="search" /><input type="search" aria-label="Search contacts" placeholder="Search contacts" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
      <Loaded q={list}>{(d) => !d.items.length ? <p className="muted">No contacts found.</p> : (
        <ul className="pick-list">
          {d.items.filter((c) => !deal.contactIds.includes(c.id)).map((c) => (
            <li key={c.id}><button disabled={a.busy} onClick={() => void a.run(() => api("PATCH", `/deals/${deal.id}`, { contactIds: [...deal.contactIds, c.id], version: deal.version }), "Contact added").then((r) => { if (r) onClose(); })}>
              <Avatar name={`${c.firstName} ${c.lastName}`} /><span><b>{c.firstName} {c.lastName}</b><small>{c.title}</small></span>
            </button></li>
          ))}
        </ul>
      )}</Loaded>
    </Dialog>
  );
}

interface Coaching {
  summary: string; health: "on_track" | "at_risk" | "stalled";
  risks: { risk: string; evidence: string }[];
  nextSteps: { action: string; why: string; type: "call" | "email" | "meeting" | "task"; dueInDays: number }[];
  questionsToAsk: string[];
}

/** The AI deal coach. Calls the server, which calls OpenAI; nothing is generated in the browser. */
function AiCoach({ dealId, open }: { dealId: string; open: boolean }) {
  const { meta } = useMe();
  const [result, setResult] = useState<{ coaching: Coaching; usage: { inputTokens: number; outputTokens: number; costMicros: number | null; model: string } } | null>(null);
  const [accepted, setAccepted] = useState<string[]>([]);
  const a = useAction();
  if (!open) return null;
  if (!meta?.ai) return <section className="card ai-card"><header className="card-head"><h2><Icon name="spark" />AI deal coach</h2></header><AiNotConnected what="coach this deal" /></section>;
  const healthLabel = { on_track: ["On track", "good"], at_risk: ["At risk", "warn"], stalled: ["Stalled", "bad"] } as const;
  return (
    <section className="card ai-card" aria-live="polite">
      <header className="card-head">
        <h2><Icon name="spark" />AI deal coach</h2>
        <div className="card-actions"><button className="btn primary" disabled={a.busy} onClick={() => void a.run(() => api<typeof result>("POST", `/deals/${dealId}/ai/coach`)).then((r) => { if (r) { setResult(r); setAccepted([]); } })}>{a.busy ? "Reading the deal…" : result ? "Ask again" : "Coach this deal"}</button></div>
      </header>
      {!result && !a.busy && <p className="muted">Reads this deal's stage, history, activity and tasks (no contact e-mails or phone numbers) and suggests next steps with the evidence behind them. Each run is metered against your company's AI budget.</p>}
      {a.error && <p className="form-error" role="alert"><Icon name="alert" />{a.error.message}</p>}
      {result && (
        <div className="coach">
          <p className="coach-summary"><Badge tone={healthLabel[result.coaching.health][1]}>{healthLabel[result.coaching.health][0]}</Badge> {result.coaching.summary}</p>
          {result.coaching.risks.length > 0 && <>
            <h3>Risks</h3>
            <ul className="coach-risks">{result.coaching.risks.map((r) => <li key={r.risk}><b>{r.risk}</b><small>Evidence: {r.evidence}</small></li>)}</ul>
          </>}
          <h3>Suggested next steps</h3>
          <ul className="coach-steps">
            {result.coaching.nextSteps.map((s) => (
              <li key={s.action}>
                <div><b>{s.action}</b><small>{s.why} · in {s.dueInDays === 0 ? "today" : `${s.dueInDays} day${s.dueInDays === 1 ? "" : "s"}`}</small></div>
                {accepted.includes(s.action) ? <Badge tone="good"><Icon name="check" />Task added</Badge> : (
                  <button className="btn small" onClick={() => void a.run(() => api("POST", `/deals/${dealId}/ai/accept`, { action: s.action, dueInDays: s.dueInDays }), "Task added").then((r) => { if (r) setAccepted((x) => [...x, s.action]); })}>Add as task</button>
                )}
              </li>
            ))}
          </ul>
          {result.coaching.questionsToAsk.length > 0 && <><h3>Questions to ask</h3><ul className="bullets">{result.coaching.questionsToAsk.map((x) => <li key={x}>{x}</li>)}</ul></>}
          <p className="ai-meta">Generated by {result.usage.model} · {result.usage.inputTokens + result.usage.outputTokens} tokens · {usd(result.usage.costMicros)}. AI can be wrong; check before acting.</p>
        </div>
      )}
    </section>
  );
}
