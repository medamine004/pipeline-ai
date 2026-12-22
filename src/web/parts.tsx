// Shared pieces used by several screens: reference data, record forms, activity timeline, badges.
import { useState } from "react";
import type { ReactNode } from "react";
import type { Activity, Company, Contact, Deal, Email, ForecastCategory, Pipeline, PublicUser, Task } from "../core/types.ts";
import { api } from "./backend.ts";
import { ago, date, money, plusDays, toMinor, todayIso } from "./format.ts";
import { useMe } from "./session.tsx";
import { Badge, Dialog, Field, Icon, fieldError, useAction, useAsync } from "./ui.tsx";
import type { IconName } from "./ui.tsx";

// ---------- reference data ----------
export function useUsers() {
  const q = useAsync(() => api<{ users: PublicUser[] }>("GET", "/users"), []);
  const users = q.data?.users ?? [];
  return { users, name: (id: string | null | undefined) => users.find((u) => u.id === id)?.name ?? (id === "system" ? "Automation" : "—") };
}
export function usePipelines() {
  const q = useAsync(() => api<{ pipelines: Pipeline[] }>("GET", "/pipelines"), []);
  return q.data?.pipelines ?? [];
}

export function OwnerSelect({ value, onChange, id, describedBy, allowAll }: { value: string; onChange: (v: string) => void; id?: string; describedBy?: string | undefined; allowAll?: string }) {
  const { users } = useUsers();
  return (
    <select id={id} aria-describedby={describedBy} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowAll !== undefined && <option value="">{allowAll}</option>}
      {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  );
}

// ---------- badges ----------
export const FORECAST_LABEL: Record<ForecastCategory | "closed_won" | "closed_lost", string> = {
  pipeline: "Pipeline", best_case: "Best case", commit: "Commit", omitted: "Omitted", closed_won: "Closed won", closed_lost: "Closed lost",
};
export function StatusBadge({ status }: { status: Deal["status"] }) {
  return status === "won" ? <Badge tone="good"><Icon name="check" />Won</Badge> : status === "lost" ? <Badge tone="bad"><Icon name="close" />Lost</Badge> : <Badge tone="info">Open</Badge>;
}
export function GradeBadge({ grade, score }: { grade: string; score: number }) {
  const tone = grade === "A" ? "good" : grade === "B" ? "accent" : grade === "C" ? "warn" : "neutral";
  return <span className={`grade g-${grade}`} title={`Score ${score} of 100`}><Badge tone={tone}>{grade}</Badge><span className="grade-score">{score}</span></span>;
}
export function EmailStatus({ e }: { e: Pick<Email, "status"> }) {
  const map: Record<Email["status"], [string, "neutral" | "good" | "warn" | "bad" | "info"]> = {
    draft: ["Draft", "neutral"], queued: ["Sending", "info"], sent: ["Sent", "good"], failed: ["Failed", "bad"], not_sent: ["Not sent: no mail service", "warn"],
  };
  const [label, tone] = map[e.status];
  return <Badge tone={tone}>{label}</Badge>;
}

const ACT_ICON: Record<Activity["type"], IconName> = { call: "phone", meeting: "calendar", email: "mail", reply: "reply", note: "note" };
const ACT_LABEL: Record<Activity["type"], string> = { call: "Call", meeting: "Meeting", email: "E-mail", reply: "Reply", note: "Note" };

export function Timeline({ items, empty }: { items: Activity[]; empty?: string }) {
  const { name } = useUsers();
  if (!items.length) return <p className="muted">{empty ?? "No activity yet."}</p>;
  return (
    <ol className="timeline">
      {items.map((a) => (
        <li key={a.id}>
          <span className={`tl-icon ${a.type}`}><Icon name={ACT_ICON[a.type]} /></span>
          <div className="tl-body">
            <div className="tl-head"><b>{ACT_LABEL[a.type]}{a.subject && a.subject !== ACT_LABEL[a.type] ? `: ${a.subject}` : ""}</b><small>{name(a.userId)} · <time dateTime={a.at} title={new Date(a.at).toLocaleString()}>{ago(a.at)}</time></small></div>
            {a.body && <p>{a.body}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------- forms ----------
type Links = { dealId?: string | null; contactId?: string | null; companyId?: string | null; leadId?: string | null };

export function LogActivity({ links, compact }: { links: Links; compact?: boolean }) {
  const [type, setType] = useState<Activity["type"]>("call");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const a = useAction();
  return (
    <form className={`log-activity${compact ? " compact" : ""}`} onSubmit={(e) => {
      e.preventDefault();
      void a.run(() => api("POST", "/activities", { type, subject: subject.trim() || ACT_LABEL[type], body, ...links }), `${ACT_LABEL[type]} logged`).then((r) => { if (r) { setSubject(""); setBody(""); } });
    }}>
      <div className="seg" role="radiogroup" aria-label="Activity type">
        {(Object.keys(ACT_LABEL) as Activity["type"][]).map((t) => (
          <button type="button" key={t} role="radio" aria-checked={type === t} className={type === t ? "on" : ""} onClick={() => setType(t)}><Icon name={ACT_ICON[t]} />{ACT_LABEL[t]}</button>
        ))}
      </div>
      <input aria-label="Subject" placeholder={`${ACT_LABEL[type]} subject (optional)`} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} />
      <textarea aria-label="Notes" placeholder={type === "reply" ? "What did they say? Logging a reply stops their e-mail sequences." : "Notes"} rows={compact ? 2 : 3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} />
      <div className="form-actions"><button className="btn primary" disabled={a.busy}>{a.busy ? "Saving…" : `Log ${ACT_LABEL[type].toLowerCase()}`}</button></div>
    </form>
  );
}

export function DealDialog({ onClose, initial, companyId, contactIds }: { onClose: (created?: Deal) => void; initial?: Deal; companyId?: string; contactIds?: string[] }) {
  const { user, tenant } = useMe();
  const pipelines = usePipelines();
  const companies = useAsync(() => api<{ items: Company[] }>("GET", "/companies", undefined, { pageSize: 200 }), []);
  const [f, setF] = useState({
    name: initial?.name ?? "", amount: initial ? String(initial.amountMinor / 100) : "", closeDate: initial?.closeDate ?? plusDays(45),
    ownerId: initial?.ownerId ?? user.id, companyId: initial?.companyId ?? companyId ?? "", pipelineId: initial?.pipelineId ?? "", stageId: initial?.stageId ?? "",
    forecastOverride: (initial?.forecastOverride ?? "") as ForecastCategory | "",
  });
  const a = useAction();
  const pipeline = pipelines.find((p) => p.id === f.pipelineId) ?? pipelines[0];
  const save = () => a.run(async () => {
    const body = {
      name: f.name, amountMinor: toMinor(f.amount || "0"), closeDate: f.closeDate, ownerId: f.ownerId, companyId: f.companyId || null,
      forecastOverride: f.forecastOverride || null,
      ...(initial ? { version: initial.version } : { pipelineId: pipeline?.id, ...(f.stageId ? { stageId: f.stageId } : {}), ...(contactIds ? { contactIds } : {}) }),
    };
    return initial ? api<Deal>("PATCH", `/deals/${initial.id}`, body) : api<Deal>("POST", "/deals", body);
  }, initial ? "Deal saved" : "Deal created");
  return (
    <Dialog title={initial ? "Edit deal" : "New deal"} onClose={() => onClose()} footer={<><button className="btn" onClick={() => onClose()}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((d) => { if (d) onClose(d); })}>{a.busy ? "Saving…" : "Save deal"}</button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save().then((d) => { if (d) onClose(d); }); }}>
        <Field label="Deal name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={120} autoFocus />}</Field>
        <Field label={`Amount (${tenant.currency})`} error={fieldError(a.error, "amountMinor")}>{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="25000" />}</Field>
        <Field label="Expected close date" error={fieldError(a.error, "closeDate")}>{(id, d) => <input id={id} aria-describedby={d} type="date" required value={f.closeDate} onChange={(e) => setF({ ...f, closeDate: e.target.value })} />}</Field>
        <Field label="Owner" error={fieldError(a.error, "ownerId")}>{(id, d) => <OwnerSelect id={id} describedBy={d} value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} />}</Field>
        <Field label="Company" error={fieldError(a.error, "companyId")}>{(id, d) => (
          <select id={id} aria-describedby={d} value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })}>
            <option value="">No company</option>
            {companies.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}</Field>
        {!initial && pipeline && (
          <Field label="Stage" hint={pipelines.length > 1 ? `Pipeline: ${pipeline.name}` : undefined} error={fieldError(a.error, "stageId")}>{(id, d) => (
            <select id={id} aria-describedby={d} value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}>
              {pipeline.stages.filter((s) => s.kind === "open").map((s) => <option key={s.id} value={s.id}>{s.name} ({s.probability}%)</option>)}
            </select>
          )}</Field>
        )}
        <Field label="Forecast category" hint="Leave on automatic to follow the stage probability (75%+ commit, 40%+ best case).">{(id, d) => (
          <select id={id} aria-describedby={d} value={f.forecastOverride} onChange={(e) => setF({ ...f, forecastOverride: e.target.value as ForecastCategory | "" })}>
            <option value="">Automatic (from stage)</option>
            <option value="commit">Commit</option><option value="best_case">Best case</option><option value="pipeline">Pipeline</option><option value="omitted">Omitted</option>
          </select>
        )}</Field>
        <button hidden />
      </form>
    </Dialog>
  );
}

export function TaskDialog({ onClose, links, initial }: { onClose: () => void; links?: Links; initial?: Task }) {
  const { user } = useMe();
  const [f, setF] = useState({ title: initial?.title ?? "", due: initial?.due ?? todayIso(), priority: initial?.priority ?? "normal", ownerId: initial?.ownerId ?? user.id });
  const a = useAction();
  const save = () => a.run(() => initial ? api("PATCH", `/tasks/${initial.id}`, { ...f, version: initial.version }) : api("POST", "/tasks", { ...f, ...links }), initial ? "Task saved" : "Task added");
  return (
    <Dialog title={initial ? "Edit task" : "New task"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((r) => { if (r) onClose(); })}>Save task</button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save().then((r) => { if (r) onClose(); }); }}>
        <Field label="What needs doing?" error={fieldError(a.error, "title")}>{(id, d) => <input id={id} aria-describedby={d} required autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} />}</Field>
        <Field label="Due" error={fieldError(a.error, "due")}>{(id, d) => <input id={id} aria-describedby={d} type="date" required value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} />}</Field>
        <Field label="Priority">{(id) => <select id={id} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Task["priority"] })}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select>}</Field>
        <Field label="Owner" error={fieldError(a.error, "ownerId")}>{(id) => <OwnerSelect id={id} value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} />}</Field>
        <button hidden />
      </form>
    </Dialog>
  );
}

export function TaskList({ tasks, showLinks = true }: { tasks: Task[]; showLinks?: boolean }) {
  const { name } = useUsers();
  const a = useAction();
  const today = todayIso();
  if (!tasks.length) return <p className="muted">No tasks.</p>;
  return (
    <ul className="task-list">
      {tasks.map((t) => {
        const overdue = t.status === "open" && t.due < today;
        return (
          <li key={t.id} className={t.status === "done" ? "done" : ""}>
            <input type="checkbox" checked={t.status === "done"} aria-label={`${t.status === "done" ? "Reopen" : "Complete"}: ${t.title}`} disabled={a.busy}
              onChange={() => void a.run(() => api("PATCH", `/tasks/${t.id}`, { status: t.status === "done" ? "open" : "done", version: t.version }), t.status === "done" ? "Task reopened" : "Task completed")} />
            <div className="task-main">
              <span className="task-title">{t.title}</span>
              <small>
                <span className={overdue ? "overdue" : ""}>{overdue ? <><Icon name="alert" />Overdue · </> : null}{t.due === today ? "Today" : date(t.due)}</span>
                {t.priority === "high" && <> · <b className="prio">High</b></>}
                {" · "}{name(t.ownerId)}
                {t.origin !== "manual" && <> · <span className="origin">{t.origin === "ai" ? "From AI suggestion" : t.origin.startsWith("rule") ? "Follow-up rule" : "Sequence"}</span></>}
                {showLinks && t.dealId && <> · <a href={`#/deals/${t.dealId}`}>Deal</a></>}
                {showLinks && t.leadId && <> · <a href={`#/leads/${t.leadId}`}>Lead</a></>}
                {showLinks && t.contactId && !t.dealId && <> · <a href={`#/contacts/${t.contactId}`}>Contact</a></>}
              </small>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function EmailComposer({ contact, dealId, onClose }: { contact: Contact; dealId?: string | null; onClose: () => void }) {
  const { meta } = useMe();
  const templates = useAsync(() => api<{ templates: { id: string; name: string }[] }>("GET", "/templates"), []);
  const [mode, setMode] = useState<"write" | "template" | "ai">("write");
  const [tpl, setTpl] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [goal, setGoal] = useState("");
  const [tone, setTone] = useState<"friendly" | "formal" | "direct">("friendly");
  const a = useAction();
  const create = () => a.run(async () => {
    if (mode === "ai") return (await api<{ email: Email }>("POST", "/ai/email", { contactId: contact.id, dealId: dealId ?? null, goal, tone })).email;
    return api<Email>("POST", "/emails", { contactId: contact.id, dealId: dealId ?? null, ...(mode === "template" ? { templateId: tpl } : { subject, body }) });
  }, "Draft saved. Review it in E-mail before sending.");
  return (
    <Dialog wide title={`E-mail ${contact.firstName} ${contact.lastName}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy || (mode === "template" && !tpl) || (mode === "ai" && (!goal.trim() || !meta?.ai))} onClick={() => void create().then((r) => { if (r) { onClose(); location.hash = "/emails"; } })}>{a.busy ? (mode === "ai" ? "Writing…" : "Saving…") : "Save as draft"}</button></>}>
      <p className="muted">To {contact.email}. Everything is saved as a draft first; you review and send it from E-mail.</p>
      {contact.doNotEmail && <div className="inline-error"><Icon name="alert" />This contact asked not to receive e-mail. Sending will be refused.</div>}
      <div className="seg" role="radiogroup" aria-label="How to write it">
        <button type="button" role="radio" aria-checked={mode === "write"} className={mode === "write" ? "on" : ""} onClick={() => setMode("write")}><Icon name="edit" />Write</button>
        <button type="button" role="radio" aria-checked={mode === "template"} className={mode === "template" ? "on" : ""} onClick={() => setMode("template")}><Icon name="mail" />From template</button>
        <button type="button" role="radio" aria-checked={mode === "ai"} className={mode === "ai" ? "on" : ""} onClick={() => setMode("ai")}><Icon name="spark" />Draft with AI</button>
      </div>
      {mode === "write" && <div className="form-grid one">
        <Field label="Subject" error={fieldError(a.error, "subject")}>{(id) => <input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} />}</Field>
        <Field label="Message">{(id) => <textarea id={id} rows={8} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} />}</Field>
      </div>}
      {mode === "template" && <Field label="Template" hint="Merge fields like {{contact.firstName}} are filled in from this contact and deal.">{(id, d) => (
        <select id={id} aria-describedby={d} value={tpl} onChange={(e) => setTpl(e.target.value)}><option value="">Choose…</option>{templates.data?.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
      )}</Field>}
      {mode === "ai" && (meta?.ai ? <div className="form-grid one">
        <Field label="What should the e-mail achieve?" hint="The AI sees the deal's stage, recent activity and the contact's name and title, not their e-mail or phone. Output is a draft for you to edit.">{(id, d) => <textarea id={id} aria-describedby={d} rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={400} placeholder="Ask for a 20-minute call next week to go through the proposal." />}</Field>
        <Field label="Tone">{(id) => <select id={id} value={tone} onChange={(e) => setTone(e.target.value as typeof tone)}><option value="friendly">Friendly</option><option value="formal">Formal</option><option value="direct">Direct</option></select>}</Field>
      </div> : <AiNotConnected what="draft e-mails" />)}
    </Dialog>
  );
}

/** Shown wherever an AI feature would be: explains why it is off instead of faking an answer. */
export function AiNotConnected({ what }: { what: string }) {
  const { meta } = useMe();
  return (
    <div className="ai-off" role="note">
      <Icon name="spark" />
      <div>
        <strong>AI is not connected {meta?.demo ? "in this demo" : "on this server"}</strong>
        <p>{meta?.demo
          ? `To ${what}, Pipeline AI calls OpenAI from its server with a key that never reaches the browser. This public demo runs without a server, so no AI calls are made and none are imitated.`
          : `To ${what}, an administrator sets OPENAI_API_KEY on the server and restarts it.`}</p>
        <a href="https://github.com/medamine004/pipeline-ai#ai-features" target="_blank" rel="noreferrer">How the AI features work</a>
      </div>
    </div>
  );
}

export function Section({ title, actions, children, className }: { title: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ""}`}>
      <header className="card-head"><h2>{title}</h2>{actions && <div className="card-actions">{actions}</div>}</header>
      {children}
    </section>
  );
}

export const moneyCompact = (m: number) => money(m, { compact: true });
