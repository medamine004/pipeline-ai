// Leads: ranked by score with the reasons behind every point; convert a qualified lead in one step.
import { useState } from "react";
import type { Activity, Lead, Task } from "../../core/types.ts";
import { api, downloadCsv } from "../backend.ts";
import { ago, date, plusDays, toMinor } from "../format.ts";
import { GradeBadge, LogActivity, OwnerSelect, Section, TaskDialog, TaskList, Timeline, useUsers } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Badge, Dialog, Empty, Field, Icon, Loaded, PageHeader, Pager, fieldError, navigate, useAction, useAsync, useDebounced } from "../ui.tsx";

const STATUS: Record<Lead["status"], string> = { new: "New", working: "Working", qualified: "Qualified", unqualified: "Unqualified", converted: "Converted" };
const statusTone = (s: Lead["status"]) => (s === "qualified" ? "good" : s === "converted" ? "accent" : s === "unqualified" ? "neutral" : s === "working" ? "info" : "warn");

export function LeadsList() {
  const { isManager, user } = useMe();
  const { name } = useUsers();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Lead["status"] | "">("");
  const [grade, setGrade] = useState<Lead["grade"] | "">("");
  const [owner, setOwner] = useState(isManager ? "" : user.id);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const list = useAsync(() => api<{ items: Lead[]; total: number; page: number; pageSize: number }>("GET", "/leads", undefined, { q: dq || undefined, status: status || undefined, grade: grade || undefined, ownerId: owner || undefined, page, pageSize: 25 }), [dq, status, grade, owner, page]);
  return (
    <div className="page">
      <PageHeader title="Leads" sub="Best score first. Every point has a reason; change the weights in Settings."
        actions={<>{isManager && <button className="btn" onClick={() => void downloadCsv("/exports/leads")}><Icon name="download" />Export CSV</button>}<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New lead</button></>} />
      <div className="filters" role="group" aria-label="Filters">
        <div className="search-box"><Icon name="search" /><input type="search" aria-label="Search leads" placeholder="Search name, company or e-mail" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <label className="inline-select"><span>Status</span><select value={status} onChange={(e) => { setStatus(e.target.value as Lead["status"] | ""); setPage(1); }}><option value="">Any</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <div className="seg" role="radiogroup" aria-label="Grade">
          {(["", "A", "B", "C", "D"] as const).map((g) => <button key={g || "all"} role="radio" aria-checked={grade === g} className={grade === g ? "on" : ""} onClick={() => { setGrade(g); setPage(1); }}>{g || "All grades"}</button>)}
        </div>
        <label className="inline-select"><span>Owner</span><OwnerSelect value={owner} onChange={(v) => { setOwner(v); setPage(1); }} allowAll="Everyone" /></label>
      </div>
      <Loaded q={list} label="Loading leads">
        {(d) => !d.items.length ? <Empty icon="lead" title="No leads match">Try another filter, or add a lead.</Empty> : (
          <>
            <div className="table-wrap card flush" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)">
              <table className="table">
                <thead><tr><th scope="col">Score</th><th scope="col">Lead</th><th scope="col">Company</th><th scope="col">Why</th><th scope="col">Status</th><th scope="col">Owner</th></tr></thead>
                <tbody>
                  {d.items.map((l) => (
                    <tr key={l.id} className="row-link" onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) navigate(`/leads/${l.id}`); }}>
                      <td><GradeBadge grade={l.grade} score={l.score} /></td>
                      <th scope="row"><a href={`#/leads/${l.id}`}>{l.firstName} {l.lastName}</a><small className="sub">{l.title || "No title"}</small></th>
                      <td>{l.companyName}<small className="sub">{[l.industry, l.country].filter(Boolean).join(" · ")}</small></td>
                      <td className="reasons-cell">{l.scoreReasons.filter((r) => r.points > 0).slice(0, 3).map((r) => <span key={r.label} className="chip">{r.label} +{r.points}</span>)}</td>
                      <td><Badge tone={statusTone(l.status)}>{STATUS[l.status]}</Badge></td>
                      <td>{name(l.ownerId)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </>
        )}
      </Loaded>
      {creating && <LeadDialog onClose={(l) => { setCreating(false); if (l) navigate(`/leads/${l.id}`); }} />}
    </div>
  );
}

function LeadDialog({ onClose, initial }: { onClose: (l?: Lead) => void; initial?: Lead }) {
  const { user } = useMe();
  const [f, setF] = useState({
    firstName: initial?.firstName ?? "", lastName: initial?.lastName ?? "", email: initial?.email ?? "", phone: initial?.phone ?? "", title: initial?.title ?? "",
    companyName: initial?.companyName ?? "", industry: initial?.industry ?? "", employees: initial?.employees ? String(initial.employees) : "", country: initial?.country ?? "",
    source: initial?.source ?? "Website", ownerId: initial?.ownerId ?? user.id,
  });
  const a = useAction();
  const save = () => a.run(() => {
    const body = { ...f, employees: f.employees ? Number(f.employees) : null };
    return initial ? api<Lead>("PATCH", `/leads/${initial.id}`, { ...body, version: initial.version }) : api<Lead>("POST", "/leads", body);
  }, initial ? "Lead saved and rescored" : "Lead added and scored");
  const text = (k: keyof typeof f, label: string, opts: { type?: string; required?: boolean; autoComplete?: string } = {}) => (
    <Field label={label} error={fieldError(a.error, k)}>{(id, d) => <input id={id} aria-describedby={d} type={opts.type ?? "text"} required={opts.required} autoComplete={opts.autoComplete ?? "off"} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>
  );
  return (
    <Dialog wide title={initial ? "Edit lead" : "New lead"} onClose={() => onClose()} footer={<><button className="btn" onClick={() => onClose()}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((l) => { if (l) onClose(l); })}>Save lead</button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save().then((l) => { if (l) onClose(l); }); }}>
        {text("firstName", "First name", { required: true })}{text("lastName", "Last name")}
        {text("email", "E-mail", { type: "email" })}{text("phone", "Phone", { type: "tel" })}
        {text("title", "Job title")}{text("companyName", "Company")}
        {text("industry", "Industry")}{text("employees", "Employees", { type: "number" })}
        {text("country", "Country")}
        <Field label="Source">{(id) => <select id={id} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>{["Website", "Referral", "Event", "Partner", "Outbound", "Webinar", "Other"].map((s) => <option key={s}>{s}</option>)}</select>}</Field>
        <Field label="Owner">{(id) => <OwnerSelect id={id} value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} />}</Field>
        <button hidden />
      </form>
    </Dialog>
  );
}

export function LeadDetail({ id }: { id: string }) {
  const q = useAsync(() => api<{ lead: Lead; activities: Activity[]; tasks: Task[] }>("GET", `/leads/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [task, setTask] = useState(false);
  const { name } = useUsers();
  const a = useAction();
  return (
    <div className="page">
      <Loaded q={q} label="Loading the lead">
        {({ lead, activities, tasks }) => (
          <>
            <PageHeader back={{ to: "/leads", label: "Leads" }}
              title={<>{lead.firstName} {lead.lastName} <Badge tone={statusTone(lead.status)}>{STATUS[lead.status]}</Badge></>}
              sub={`${lead.title || "No title"} · ${lead.companyName || "No company"} · ${lead.source || "Unknown source"} · added ${ago(lead.createdAt)}`}
              actions={lead.status !== "converted" ? <>
                <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" />Edit</button>
                {lead.status !== "unqualified" && <button className="btn" disabled={a.busy} onClick={() => void a.run(() => api("PATCH", `/leads/${lead.id}`, { status: "unqualified", version: lead.version }), "Marked unqualified")}>Disqualify</button>}
                <button className="btn primary" onClick={() => setConverting(true)}><Icon name="right" />Convert</button>
              </> : undefined} />
            {lead.converted && (
              <div className="closed-banner won"><Icon name="check" /><span>Converted: <a href={`#/contacts/${lead.converted.contactId}`}>contact</a> · <a href={`#/companies/${lead.converted.companyId}`}>company</a>{lead.converted.dealId && <> · <a href={`#/deals/${lead.converted.dealId}`}>deal</a></>}</span></div>
            )}
            <div className="detail-grid">
              <div className="detail-main">
                <Section title="Score" className="score-card">
                  <div className="score-head">
                    <GradeBadge grade={lead.grade} score={lead.score} />
                    <p className="muted">The score is the sum of the points below, capped at 100. Grades: A from 70, B from 50, C from 30.</p>
                  </div>
                  <table className="table compact">
                    <caption className="sr-only">Score breakdown</caption>
                    <tbody>
                      {lead.scoreReasons.map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td className={`num ${r.points > 0 ? "pos" : r.points < 0 ? "neg" : ""}`}>{r.points > 0 ? `+${r.points}` : r.points}</td></tr>)}
                      {!lead.scoreReasons.length && <tr><td className="muted">Nothing matched the scoring rules yet.</td></tr>}
                    </tbody>
                  </table>
                </Section>
                {lead.status !== "converted" && <Section title="Log activity"><LogActivity links={{ leadId: lead.id }} /></Section>}
                <Section title="Timeline"><Timeline items={activities} empty="No activity yet. Recent activity raises the score." /></Section>
              </div>
              <aside className="detail-side">
                <Section title="Details">
                  <dl className="facts">
                    <dt>E-mail</dt><dd>{lead.email ? <a href={`mailto:${lead.email}`}>{lead.email}</a> : "—"}</dd>
                    <dt>Phone</dt><dd>{lead.phone || "—"}</dd>
                    <dt>Company</dt><dd>{lead.companyName || "—"}</dd>
                    <dt>Industry</dt><dd>{lead.industry || "—"}</dd>
                    <dt>Employees</dt><dd>{lead.employees ?? "—"}</dd>
                    <dt>Country</dt><dd>{lead.country || "—"}</dd>
                    <dt>Owner</dt><dd>{name(lead.ownerId)}</dd>
                    <dt>Updated</dt><dd>{date(lead.updatedAt, true)}</dd>
                  </dl>
                </Section>
                <Section title="Tasks" actions={lead.status !== "converted" ? <button className="btn ghost small" onClick={() => setTask(true)}><Icon name="plus" />Add</button> : undefined}><TaskList tasks={tasks} showLinks={false} /></Section>
              </aside>
            </div>
            {editing && <LeadDialog initial={lead} onClose={() => setEditing(false)} />}
            {converting && <ConvertDialog lead={lead} onClose={() => setConverting(false)} />}
            {task && <TaskDialog links={{ leadId: lead.id }} onClose={() => setTask(false)} />}
          </>
        )}
      </Loaded>
    </div>
  );
}

function ConvertDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { tenant } = useMe();
  const [createDeal, setCreateDeal] = useState(true);
  const [dealName, setDealName] = useState(`${lead.companyName || `${lead.firstName} ${lead.lastName}`} · new business`);
  const [amount, setAmount] = useState("");
  const [closeDate, setCloseDate] = useState(plusDays(60));
  const a = useAction();
  const go = () => a.run(() => api<Lead>("POST", `/leads/${lead.id}/convert`, { createDeal, ...(createDeal ? { dealName, amountMinor: toMinor(amount || "0"), closeDate } : {}) }), "Lead converted");
  return (
    <Dialog title={`Convert ${lead.firstName} ${lead.lastName}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void go().then((l) => { if (l?.converted) { onClose(); navigate(l.converted.dealId ? `/deals/${l.converted.dealId}` : `/contacts/${l.converted.contactId}`); } })}>Convert</button></>}>
      <p className="muted">Creates a contact{lead.companyName ? ` at ${lead.companyName} (the company is reused if it already exists)` : ""} and moves this lead's activity and tasks to them.</p>
      <label className="check"><input type="checkbox" checked={createDeal} onChange={(e) => setCreateDeal(e.target.checked)} />Open a deal now</label>
      {createDeal && (
        <div className="form-grid">
          <Field label="Deal name" error={fieldError(a.error, "dealName")}>{(id, d) => <input id={id} aria-describedby={d} value={dealName} onChange={(e) => setDealName(e.target.value)} maxLength={120} />}</Field>
          <Field label={`Amount (${tenant.currency})`} error={fieldError(a.error, "amountMinor")}>{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="15000" />}</Field>
          <Field label="Expected close date" error={fieldError(a.error, "closeDate")}>{(id, d) => <input id={id} aria-describedby={d} type="date" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />}</Field>
        </div>
      )}
    </Dialog>
  );
}
