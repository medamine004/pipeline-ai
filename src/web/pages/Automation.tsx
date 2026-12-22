// Automation: sequences (timed e-mail and task steps), templates with merge fields, and follow-up rules.
import { useState } from "react";
import type { Rule, RuleKind, Sequence, SequenceStep, Template } from "../../core/types.ts";
import { api } from "../backend.ts";

import { useMe } from "../session.tsx";
import { Badge, Dialog, Empty, Field, Icon, Loaded, PageHeader, fieldError, useAction, useAsync } from "../ui.tsx";

type SeqRow = Sequence & { active_: number; completed: number };

const RULE_TEXT: Record<RuleKind, (d: number) => string> = {
  stalled_deal: (d) => `An open deal has no activity for ${d} days`,
  uncontacted_lead: (d) => `A new lead has not been contacted within ${d} days`,
  close_date_passed: (d) => `An open deal's close date passed ${d} day${d === 1 ? "" : "s"} ago`,
};

export function Automation() {
  const { isManager } = useMe();
  const [tab, setTab] = useState<"sequences" | "templates" | "rules">("sequences");
  const a = useAction();
  return (
    <div className="page">
      <PageHeader title="Automation" sub="Sequences and rules run on the server every minute. In this demo they run when the page loads and every minute while it is open."
        actions={isManager ? <button className="btn" disabled={a.busy} onClick={() => void a.run(() => api<{ tasksCreated?: number }>("POST", "/automation/run"), "Automation ran")}><Icon name="flow" />Run now</button> : undefined} />
      <div className="tabs" role="tablist">
        {([["sequences", "Sequences"], ["templates", "Templates"], ["rules", "Follow-up rules"]] as const).map(([v, l]) => <button key={v} role="tab" aria-selected={tab === v} className={tab === v ? "on" : ""} onClick={() => setTab(v)}>{l}</button>)}
      </div>
      {tab === "sequences" && <Sequences />}
      {tab === "templates" && <Templates />}
      {tab === "rules" && <Rules />}
    </div>
  );
}

function Sequences() {
  const { isManager } = useMe();
  const q = useAsync(() => api<{ sequences: SeqRow[] }>("GET", "/sequences"), []);
  const tpls = useAsync(() => api<{ templates: Template[] }>("GET", "/templates"), []);
  const [editing, setEditing] = useState<SeqRow | "new" | null>(null);
  return (
    <>
      <div className="explain"><Icon name="info" /><p>A sequence is a series of steps on day offsets after a contact is enrolled. E-mail steps send through your mail server when one is configured; otherwise they create a draft and a task to send it. A sequence stops when the contact replies, opts out of e-mail, or the linked deal is won or lost.</p></div>
      <Loaded q={q}>{(d) => (
        <>
          {isManager && <div className="toolbar"><button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />New sequence</button></div>}
          {!d.sequences.length ? <Empty icon="flow" title="No sequences yet" /> : (
            <div className="cards-grid">
              {d.sequences.map((s) => (
                <article key={s.id} className="card seq-card">
                  <header className="card-head"><h2>{s.name}</h2><Badge tone={s.active ? "good" : "neutral"}>{s.active ? "Active" : "Paused"}</Badge></header>
                  <ol className="steps">
                    {s.steps.map((st) => (
                      <li key={st.id}><span className="day">Day {st.day}</span><Icon name={st.kind === "email" ? "mail" : "task"} /><span>{st.kind === "email" ? tpls.data?.templates.find((t) => t.id === st.templateId)?.name ?? "E-mail" : st.taskTitle}</span></li>
                    ))}
                  </ol>
                  <footer className="seq-foot"><span>{s.active_} active · {s.completed} completed</span>{isManager && <button className="btn ghost small" onClick={() => setEditing(s)}><Icon name="edit" />Edit</button>}</footer>
                </article>
              ))}
            </div>
          )}
        </>
      )}</Loaded>
      {editing && <SequenceDialog initial={editing === "new" ? undefined : editing} templates={tpls.data?.templates ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

function SequenceDialog({ initial, templates, onClose }: { initial?: Sequence; templates: Template[]; onClose: () => void }) {
  const [nameV, setName] = useState(initial?.name ?? "");
  const [active, setActive] = useState(initial?.active ?? true);
  const [steps, setSteps] = useState<Partial<SequenceStep>[]>(initial?.steps ?? [{ day: 0, kind: "email", templateId: templates[0]?.id ?? null, taskTitle: "" }, { day: 3, kind: "task", templateId: null, taskTitle: "Call to follow up" }]);
  const a = useAction();
  const set = (i: number, p: Partial<SequenceStep>) => setSteps((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const save = () => a.run(() => {
    const body = { name: nameV, active, steps: steps.map((s) => ({ ...(s.id ? { id: s.id } : {}), day: Number(s.day ?? 0), kind: s.kind ?? "task", templateId: s.kind === "email" ? s.templateId ?? null : null, taskTitle: s.kind === "task" ? s.taskTitle ?? "" : "" })) };
    return initial ? api("PUT", `/sequences/${initial.id}`, { ...body, version: initial.version }) : api("POST", "/sequences", body);
  }, "Sequence saved");
  return (
    <Dialog wide title={initial ? "Edit sequence" : "New sequence"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((r) => { if (r) onClose(); })}>Save sequence</button></>}>
      <div className="form-grid">
        <Field label="Name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} value={nameV} onChange={(e) => setName(e.target.value)} maxLength={80} />}</Field>
        <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active (paused sequences accept no new contacts)</label>
      </div>
      <h3 className="sub-head">Steps</h3>
      {a.error?.field?.startsWith("steps") && <p className="form-error" role="alert"><Icon name="alert" />{a.error.message}</p>}
      <ol className="step-editor">
        {steps.map((s, i) => (
          <li key={s.id ?? `n${i}`}>
            <label><span className="sr-only">Day for step {i + 1}</span>Day <input type="number" min={0} max={90} value={s.day ?? 0} onChange={(e) => set(i, { day: Number(e.target.value) })} /></label>
            <select aria-label={`Kind of step ${i + 1}`} value={s.kind} onChange={(e) => set(i, { kind: e.target.value as SequenceStep["kind"] })}><option value="email">Send e-mail</option><option value="task">Create task</option></select>
            {s.kind === "email"
              ? <select aria-label={`Template for step ${i + 1}`} value={s.templateId ?? ""} onChange={(e) => set(i, { templateId: e.target.value || null })}><option value="">Choose a template…</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
              : <input aria-label={`Task for step ${i + 1}`} value={s.taskTitle ?? ""} onChange={(e) => set(i, { taskTitle: e.target.value })} placeholder="Task title" maxLength={200} />}
            <button className="btn ghost icon-only" aria-label={`Remove step ${i + 1}`} disabled={steps.length <= 1} onClick={() => setSteps((xs) => xs.filter((_, j) => j !== i))}><Icon name="trash" /></button>
          </li>
        ))}
      </ol>
      <button className="btn ghost" disabled={steps.length >= 12} onClick={() => setSteps((xs) => [...xs, { day: (xs.at(-1)?.day ?? 0) + 3, kind: "task", templateId: null, taskTitle: "" }])}><Icon name="plus" />Add step</button>
    </Dialog>
  );
}

function Templates() {
  const { isManager, meta } = useMe();
  const q = useAsync(() => api<{ templates: Template[] }>("GET", "/templates"), []);
  const [editing, setEditing] = useState<Template | "new" | null>(null);
  const [preview, setPreview] = useState<Template | null>(null);
  const a = useAction();
  return (
    <>
      <Loaded q={q}>{(d) => (
        <>
          {isManager && <div className="toolbar"><button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />New template</button></div>}
          {!d.templates.length ? <Empty icon="mail" title="No templates yet" /> : (
            <div className="table-wrap card flush" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)">
              <table className="table">
                <thead><tr><th scope="col">Template</th><th scope="col">Subject</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {d.templates.map((t) => (
                    <tr key={t.id}>
                      <th scope="row">{t.name}</th><td>{t.subject}</td>
                      <td className="actions">
                        <button className="btn ghost small" onClick={() => setPreview(t)}>Preview</button>
                        {isManager && <><button className="btn ghost small" onClick={() => setEditing(t)}>Edit</button><button className="btn ghost small" disabled={a.busy} onClick={() => void a.run(() => api("DELETE", `/templates/${t.id}`), "Template deleted")}>Delete</button></>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}</Loaded>
      {editing && <TemplateDialog initial={editing === "new" ? undefined : editing} fields={meta?.mergeFields ?? []} onClose={() => setEditing(null)} />}
      {preview && <TemplatePreview tpl={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

function TemplateDialog({ initial, fields, onClose }: { initial?: Template; fields: string[]; onClose: () => void }) {
  const [f, setF] = useState({ name: initial?.name ?? "", subject: initial?.subject ?? "", body: initial?.body ?? "Hi {{contact.firstName}},\n\n\n\nBest,\n{{me.name}}" });
  const a = useAction();
  const save = () => a.run(() => (initial ? api("PUT", `/templates/${initial.id}`, { ...f, version: initial.version }) : api("POST", "/templates", f)), "Template saved");
  return (
    <Dialog wide title={initial ? "Edit template" : "New template"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((r) => { if (r) onClose(); })}>Save template</button></>}>
      <div className="form-grid one">
        <Field label="Name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={80} />}</Field>
        <Field label="Subject" error={fieldError(a.error, "subject")}>{(id, d) => <input id={id} aria-describedby={d} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={150} />}</Field>
        <Field label="Body" error={fieldError(a.error, "body")} hint={<>Merge fields: {fields.map((x) => <code key={x}>{`{{${x}}}`}</code>)}. Unknown fields are refused when you save.</>}>{(id, d) => <textarea id={id} aria-describedby={d} rows={10} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={5000} />}</Field>
      </div>
    </Dialog>
  );
}

function TemplatePreview({ tpl, onClose }: { tpl: Template; onClose: () => void }) {
  const contacts = useAsync(() => api<{ items: { id: string; firstName: string; lastName: string }[] }>("GET", "/contacts", undefined, { pageSize: 50 }), []);
  const [contactId, setContactId] = useState("");
  const p = useAsync(() => api<{ subject: string; body: string; missing: string[] }>("POST", `/templates/${tpl.id}/preview`, { contactId: contactId || null, dealId: null }), [tpl.id, contactId]);
  return (
    <Dialog wide title={`Preview: ${tpl.name}`} onClose={onClose}>
      <label className="inline-select"><span>As sent to</span><select value={contactId} onChange={(e) => setContactId(e.target.value)}><option value="">No contact (shows gaps)</option>{contacts.data?.items.map((c) => <option key={c.id} value={c.id}>{c.firstName} {c.lastName}</option>)}</select></label>
      <Loaded q={p}>{(r) => (
        <div className="mail-preview">
          {r.missing.length > 0 && <p className="inline-error"><Icon name="alert" />Not filled for this contact: {r.missing.join(", ")}</p>}
          <p className="mail-subject"><b>Subject:</b> {r.subject}</p>
          <pre className="mail-body">{r.body}</pre>
        </div>
      )}</Loaded>
    </Dialog>
  );
}

function Rules() {
  const { isManager } = useMe();
  const q = useAsync(() => api<{ rules: Rule[] }>("GET", "/rules"), []);
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const a = useAction();
  return (
    <>
      <div className="explain"><Icon name="info" /><p>Each rule creates a task for the record's owner when its condition is met, once per record and occurrence, so the same deal never gets the same reminder twice.</p></div>
      <Loaded q={q}>{(d) => (
        <>
          {isManager && <div className="toolbar"><button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />New rule</button></div>}
          {!d.rules.length ? <Empty icon="flow" title="No rules yet" /> : (
            <ul className="rule-list">
              {d.rules.map((r) => (
                <li key={r.id} className="card">
                  <div><b>{r.name}</b><p>When: {RULE_TEXT[r.kind](r.days)}. Then: create the task “{r.taskTitle}”.</p></div>
                  <div className="rule-actions">
                    <Badge tone={r.active ? "good" : "neutral"}>{r.active ? "On" : "Off"}</Badge>
                    {isManager && <>
                      <button className="btn ghost small" disabled={a.busy} onClick={() => void a.run(() => api("PUT", `/rules/${r.id}`, { name: r.name, kind: r.kind, active: !r.active, days: r.days, taskTitle: r.taskTitle, version: r.version }), r.active ? "Rule turned off" : "Rule turned on")}>{r.active ? "Turn off" : "Turn on"}</button>
                      <button className="btn ghost small" onClick={() => setEditing(r)}>Edit</button>
                      <button className="btn ghost small" disabled={a.busy} onClick={() => void a.run(() => api("DELETE", `/rules/${r.id}`), "Rule deleted")}>Delete</button>
                    </>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}</Loaded>
      {editing && <RuleDialog initial={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function RuleDialog({ initial, onClose }: { initial?: Rule; onClose: () => void }) {
  const [f, setF] = useState({ name: initial?.name ?? "", kind: initial?.kind ?? ("stalled_deal" as RuleKind), active: initial?.active ?? true, days: initial?.days ?? 14, taskTitle: initial?.taskTitle ?? "" });
  const a = useAction();
  const save = () => a.run(() => (initial ? api("PUT", `/rules/${initial.id}`, { ...f, version: initial.version }) : api("POST", "/rules", f)), "Rule saved");
  return (
    <Dialog title={initial ? "Edit rule" : "New follow-up rule"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((r) => { if (r) onClose(); })}>Save rule</button></>}>
      <div className="form-grid one">
        <Field label="Name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={100} />}</Field>
        <Field label="When">{(id) => <select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as RuleKind })}><option value="stalled_deal">An open deal goes quiet</option><option value="uncontacted_lead">A new lead is not contacted</option><option value="close_date_passed">A deal's close date passes</option></select>}</Field>
        <Field label="Days" hint={RULE_TEXT[f.kind](f.days)} error={fieldError(a.error, "days")}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} max={365} value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} />}</Field>
        <Field label="Task to create" error={fieldError(a.error, "taskTitle")}>{(id, d) => <input id={id} aria-describedby={d} value={f.taskTitle} onChange={(e) => setF({ ...f, taskTitle: e.target.value })} maxLength={120} placeholder="Re-engage: book a check-in call" />}</Field>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />On</label>
      </div>
    </Dialog>
  );
}

