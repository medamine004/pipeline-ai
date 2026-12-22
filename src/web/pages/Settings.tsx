// Settings: your profile, the team, pipelines and stages, lead scoring, and the company.
import { useState } from "react";
import type { Pipeline, PublicUser, Role, ScoringWeights, Stage } from "../../core/types.ts";
import { api } from "../backend.ts";
import { money, toMinor } from "../format.ts";
import { Section, usePipelines, useUsers } from "../parts.tsx";
import { useMe, useSession } from "../session.tsx";
import { Badge, Dialog, Field, Icon, PageHeader, fieldError, navigate, useAction } from "../ui.tsx";

const ROLE_LABEL: Record<Role, string> = { admin: "Administrator", manager: "Sales manager", rep: "Sales rep" };

export function Settings({ tab: tabIn }: { tab?: string | undefined }) {
  const { isAdmin, isManager } = useMe();
  const tabs = [
    ["profile", "Your profile", true], ["team", "Team", true], ["pipelines", "Pipelines", isManager],
    ["scoring", "Lead scoring", true], ["company", "Company", isAdmin],
  ] as const;
  const visible = tabs.filter((t) => t[2]);
  const tab = visible.find((t) => t[0] === tabIn)?.[0] ?? "profile";
  return (
    <div className="page">
      <PageHeader title="Settings & team" />
      <div className="tabs" role="tablist">
        {visible.map(([v, l]) => <button key={v} role="tab" aria-selected={tab === v} className={tab === v ? "on" : ""} onClick={() => navigate(`/settings/${v}`)}>{l}</button>)}
      </div>
      {tab === "profile" && <Profile />}
      {tab === "team" && <Team />}
      {tab === "pipelines" && <Pipelines />}
      {tab === "scoring" && <Scoring />}
      {tab === "company" && <CompanySettings />}
    </div>
  );
}

function Profile() {
  const { user, tenant } = useMe();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const a = useAction();
  return (
    <div className="grid-2">
      <Section title="You">
        <dl className="facts">
          <dt>Name</dt><dd>{user.name}</dd><dt>E-mail</dt><dd>{user.email}</dd>
          <dt>Role</dt><dd>{ROLE_LABEL[user.role]}</dd><dt>Company</dt><dd>{tenant.name}</dd>
          <dt>Quarterly quota</dt><dd>{user.quotaMinor ? money(user.quotaMinor) : "None"}</dd>
        </dl>
        <p className="muted small">An administrator changes names, roles and quotas.</p>
      </Section>
      <Section title="Change password">
        <form className="form-grid one" onSubmit={(e) => { e.preventDefault(); void a.run(() => api("POST", "/auth/password", { currentPassword: cur, newPassword: next }), "Password changed. Your other sessions were signed out.").then((r) => { if (r) { setCur(""); setNext(""); } }); }}>
          <Field label="Current password" error={fieldError(a.error, "currentPassword")}>{(id, d) => <input id={id} aria-describedby={d} type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} />}</Field>
          <Field label="New password" hint="At least 10 characters." error={fieldError(a.error, "newPassword")}>{(id, d) => <input id={id} aria-describedby={d} type="password" autoComplete="new-password" required minLength={10} value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
          <div className="form-actions"><button className="btn primary" disabled={a.busy}>Change password</button></div>
        </form>
      </Section>
    </div>
  );
}

function Team() {
  const { isAdmin, meta } = useMe();
  const { users } = useUsers();
  const [editing, setEditing] = useState<PublicUser | "new" | null>(null);
  return (
    <>
      <div className="grid-3 roles">
        {meta?.roles.map((r) => <div key={r.role} className="card role-card"><b>{r.label}</b><p>{r.summary}</p></div>)}
      </div>
      <Section title="Members" actions={isAdmin ? <button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />Add member</button> : undefined}>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)"><table className="table">
          <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col" className="num">Quarterly quota</th><th scope="col">Access</th>{isAdmin && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}>
              <th scope="row">{u.name}<small className="sub">{u.email}</small></th>
              <td>{ROLE_LABEL[u.role]}</td>
              <td className="num">{u.quotaMinor ? money(u.quotaMinor) : "—"}</td>
              <td>{u.active ? <Badge tone="good">Active</Badge> : <Badge tone="neutral">Deactivated</Badge>}</td>
              {isAdmin && <td className="actions"><button className="btn ghost small" onClick={() => setEditing(u)}>Edit</button></td>}
            </tr>
          ))}</tbody>
        </table></div>
      </Section>
      {editing && <MemberDialog initial={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function MemberDialog({ initial, onClose }: { initial?: PublicUser; onClose: () => void }) {
  const { tenant } = useMe();
  const [f, setF] = useState({ name: initial?.name ?? "", email: initial?.email ?? "", role: initial?.role ?? ("rep" as Role), quota: initial?.quotaMinor ? String(initial.quotaMinor / 100) : "", password: "", active: initial?.active ?? true });
  const a = useAction();
  const save = () => a.run(() => initial
    ? api("PATCH", `/users/${initial.id}`, { name: f.name, role: f.role, quotaMinor: toMinor(f.quota || "0"), active: f.active, ...(f.password ? { password: f.password } : {}) })
    : api("POST", "/users", { name: f.name, email: f.email, role: f.role, quotaMinor: toMinor(f.quota || "0"), password: f.password }), initial ? "Member saved" : "Member added");
  return (
    <Dialog title={initial ? `Edit ${initial.name}` : "Add a team member"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((r) => { if (r) onClose(); })}>Save</button></>}>
      {a.error && !a.error.field && <p className="form-error" role="alert"><Icon name="alert" />{a.error.message}</p>}
      <div className="form-grid">
        <Field label="Name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="E-mail" error={fieldError(a.error, "email")}>{(id, d) => <input id={id} aria-describedby={d} type="email" disabled={!!initial} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label="Role">{(id) => <select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>}</Field>
        <Field label={`Quarterly quota (${tenant.currency})`}>{(id) => <input id={id} inputMode="decimal" value={f.quota} onChange={(e) => setF({ ...f, quota: e.target.value })} />}</Field>
        <Field label={initial ? "New password (optional)" : "Temporary password"} hint="At least 10 characters. Share it privately; they can change it in their profile." error={fieldError(a.error, "password")}>{(id, d) => <input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
        {initial && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active (deactivating signs them out at once)</label>}
      </div>
    </Dialog>
  );
}

function Pipelines() {
  const pipelines = usePipelines();
  const [editing, setEditing] = useState<Pipeline | "new" | null>(null);
  return (
    <>
      <div className="toolbar"><button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />New pipeline</button></div>
      <div className="cards-grid">
        {pipelines.map((p) => (
          <article key={p.id} className="card">
            <header className="card-head"><h2>{p.name}</h2>{p.isDefault && <Badge tone="accent">Default</Badge>}<div className="card-actions"><button className="btn ghost small" onClick={() => setEditing(p)}><Icon name="edit" />Edit stages</button></div></header>
            <ol className="stage-chips">{p.stages.map((s) => <li key={s.id} className={s.kind}><span>{s.name}</span><small>{s.kind === "open" ? `${s.probability}%` : s.kind}</small></li>)}</ol>
          </article>
        ))}
      </div>
      {editing && <PipelineDialog initial={editing === "new" ? undefined : editing} others={pipelines} onClose={() => setEditing(null)} />}
    </>
  );
}

type DraftStage = Partial<Stage> & { name: string; probability: number; kind: Stage["kind"] };

function PipelineDialog({ initial, others, onClose }: { initial?: Pipeline; others: Pipeline[]; onClose: () => void }) {
  const [nameV, setName] = useState(initial?.name ?? "");
  const [stages, setStages] = useState<DraftStage[]>(initial?.stages ?? [
    { name: "Qualification", probability: 10, kind: "open" }, { name: "Proposal", probability: 50, kind: "open" }, { name: "Negotiation", probability: 75, kind: "open" },
    { name: "Won", probability: 100, kind: "won" }, { name: "Lost", probability: 0, kind: "lost" },
  ]);
  const [isDefault, setDefault] = useState(initial?.isDefault ?? false);
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  const a = useAction();
  const removed = initial ? initial.stages.filter((s) => !stages.some((x) => x.id === s.id)) : [];
  const set = (i: number, p: Partial<DraftStage>) => setStages((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const swap = (i: number, j: number) => setStages((xs) => { const c = [...xs]; [c[i], c[j]] = [c[j]!, c[i]!]; return c; });
  const save = () => a.run(() => {
    const body = { name: nameV, stages: stages.map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name, probability: Number(s.probability), kind: s.kind })) };
    return initial
      ? api("PATCH", `/pipelines/${initial.id}`, { ...body, isDefault, version: initial.version, ...(removed.length ? { moveDealsTo: moveTo } : {}) })
      : api("POST", "/pipelines", body);
  }, "Pipeline saved");
  const openStages = stages.filter((s) => s.kind === "open" && s.id);
  return (
    <Dialog wide title={initial ? `Edit ${initial.name}` : "New pipeline"} onClose={onClose} footer={<>
      {initial && !initial.isDefault && others.length > 1 && <button className="btn ghost danger-text" disabled={a.busy} onClick={() => void a.run(() => api("DELETE", `/pipelines/${initial.id}`), "Pipeline deleted").then((r) => { if (r) onClose(); })}><Icon name="trash" />Delete</button>}
      <button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((r) => { if (r) onClose(); })}>Save pipeline</button>
    </>}>
      {a.error && <p className="form-error" role="alert"><Icon name="alert" />{a.error.message}</p>}
      <div className="form-grid">
        <Field label="Name">{(id) => <input id={id} value={nameV} onChange={(e) => setName(e.target.value)} maxLength={60} />}</Field>
        {initial && <label className="check"><input type="checkbox" checked={isDefault} disabled={initial.isDefault} onChange={(e) => setDefault(e.target.checked)} />Default pipeline for new deals</label>}
      </div>
      <h3 className="sub-head">Stages, in order</h3>
      <p className="muted small">Exactly one Won and one Lost stage. Probability drives the weighted pipeline and the forecast category.</p>
      <ol className="step-editor">
        {stages.map((s, i) => (
          <li key={s.id ?? `n${i}`}>
            <input aria-label={`Stage ${i + 1} name`} value={s.name} onChange={(e) => set(i, { name: e.target.value })} maxLength={40} />
            <select aria-label={`Stage ${i + 1} kind`} value={s.kind} onChange={(e) => set(i, { kind: e.target.value as Stage["kind"], probability: e.target.value === "won" ? 100 : e.target.value === "lost" ? 0 : s.probability })}><option value="open">Open</option><option value="won">Won</option><option value="lost">Lost</option></select>
            <label className="prob">%<input aria-label={`Stage ${i + 1} probability`} type="number" min={0} max={100} disabled={s.kind !== "open"} value={s.probability} onChange={(e) => set(i, { probability: Number(e.target.value) })} /></label>
            <button className="btn ghost icon-only" aria-label={`Move stage ${i + 1} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}><Icon name="left" /></button>
            <button className="btn ghost icon-only" aria-label={`Move stage ${i + 1} down`} disabled={i === stages.length - 1} onClick={() => swap(i, i + 1)}><Icon name="right" /></button>
            <button className="btn ghost icon-only" aria-label={`Remove stage ${i + 1}`} disabled={stages.length <= 3} onClick={() => setStages((xs) => xs.filter((_, j) => j !== i))}><Icon name="trash" /></button>
          </li>
        ))}
      </ol>
      <button className="btn ghost" disabled={stages.length >= 12} onClick={() => setStages((xs) => { const at = Math.max(0, xs.findIndex((x) => x.kind !== "open")); const c = [...xs]; c.splice(at, 0, { name: "New stage", probability: 30, kind: "open" }); return c; })}><Icon name="plus" />Add stage</button>
      {removed.length > 0 && (
        <div className="move-deals">
          <h3 className="sub-head">Deals in removed stages</h3>
          {removed.map((r) => (
            <label key={r.id} className="inline-select"><span>Move deals in “{r.name}” to</span>
              <select value={moveTo[r.id] ?? ""} onChange={(e) => setMoveTo({ ...moveTo, [r.id]: e.target.value })}><option value="">(only if it has deals)</option>{openStages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </label>
          ))}
        </div>
      )}
    </Dialog>
  );
}

const SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"] as const;
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

function Scoring() {
  const { tenant, isAdmin } = useMe();
  const { refresh } = useSession();
  const [w, setW] = useState<ScoringWeights>(tenant.scoring);
  const [text, setText] = useState({ industries: tenant.scoring.targetIndustries.join(", "), keywords: tenant.scoring.seniorityKeywords.join(", "), countries: tenant.scoring.targetCountries.join(", "), sources: Object.entries(tenant.scoring.sources).map(([k, v]) => `${k}=${v}`).join(", ") });
  const a = useAction();
  const n = (k: keyof ScoringWeights, label: string, hint?: string) => (
    <Field label={label} hint={hint}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={0} max={50} disabled={!isAdmin} value={w[k] as number} onChange={(e) => setW({ ...w, [k]: Number(e.target.value) })} />}</Field>
  );
  const save = () => a.run(async () => {
    const sources: Record<string, number> = {};
    for (const pair of list(text.sources)) { const [k, v] = pair.split("="); if (k && v !== undefined) sources[k.trim()] = Number(v); }
    await api("PATCH", "/tenant", { scoring: { ...w, targetIndustries: list(text.industries), seniorityKeywords: list(text.keywords), targetCountries: list(text.countries), sources } });
    await refresh();
  }, "Weights saved. Every open lead was rescored.");
  return (
    <Section title="How leads are scored">
      <p className="muted">Each lead's score is the sum of these points, capped at 100. {isAdmin ? "Saving rescores every open lead at once." : "An administrator can change them."}</p>
      {a.error && <p className="form-error" role="alert"><Icon name="alert" />{a.error.message}</p>}
      <div className="form-grid">
        {n("industryMatch", "Target industry", "Points when the lead's industry is in the list below")}
        <Field label="Target industries" hint="Comma-separated">{(id, d) => <input id={id} aria-describedby={d} disabled={!isAdmin} value={text.industries} onChange={(e) => setText({ ...text, industries: e.target.value })} />}</Field>
        {n("seniority", "Senior title", "Points when the title contains a keyword below")}
        <Field label="Seniority keywords" hint="Comma-separated">{(id, d) => <input id={id} aria-describedby={d} disabled={!isAdmin} value={text.keywords} onChange={(e) => setText({ ...text, keywords: e.target.value })} />}</Field>
        {n("countryMatch", "Target country")}
        <Field label="Target countries" hint="Comma-separated">{(id, d) => <input id={id} aria-describedby={d} disabled={!isAdmin} value={text.countries} onChange={(e) => setText({ ...text, countries: e.target.value })} />}</Field>
        {n("perActivity", "Per activity in the last 30 days")}
        {n("engagementCap", "Engagement cap", "Most points activity can add")}
        <div className="span-2"><Field label="Points by source" hint="source=points, comma-separated, for example Referral=15, Event=10">{(id, d) => <input id={id} aria-describedby={d} disabled={!isAdmin} value={text.sources} onChange={(e) => setText({ ...text, sources: e.target.value })} />}</Field></div>
      </div>
      <h3 className="sub-head">Company size</h3>
      <div className="size-grid">
        {SIZES.map((s) => <label key={s}><span>{s}</span><input type="number" min={0} max={50} disabled={!isAdmin} aria-label={`Points for ${s} employees`} value={w.size[s]} onChange={(e) => setW({ ...w, size: { ...w.size, [s]: Number(e.target.value) } })} /></label>)}
      </div>
      {isAdmin && <div className="form-actions"><button className="btn primary" disabled={a.busy} onClick={() => void save()}>Save and rescore</button></div>}
    </Section>
  );
}

function CompanySettings() {
  const { tenant } = useMe();
  const { refresh } = useSession();
  const [nameV, setName] = useState(tenant.name);
  const [currency, setCurrency] = useState(tenant.currency);
  const a = useAction();
  return (
    <Section title="Company">
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("PATCH", "/tenant", { name: nameV, currency }); await refresh(); }, "Company saved"); }}>
        <Field label="Company name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} value={nameV} onChange={(e) => setName(e.target.value)} maxLength={80} />}</Field>
        <Field label="Currency" hint="Changes how amounts are shown. Amounts are not converted.">{(id, d) => <select id={id} aria-describedby={d} value={currency} onChange={(e) => setCurrency(e.target.value)}>{["USD", "EUR", "GBP", "CAD", "AED", "SAR", "TND"].map((c) => <option key={c}>{c}</option>)}</select>}</Field>
        <div className="form-actions span-2"><button className="btn primary" disabled={a.busy}>Save</button></div>
      </form>
    </Section>
  );
}
