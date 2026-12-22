// Companies and contacts: lists with search, and detail pages with deals, people, timeline and sequences.
import { useState } from "react";
import type { Activity, Company, Contact, Deal, Email, Enrollment } from "../../core/types.ts";
import { api, downloadCsv } from "../backend.ts";
import { date, money, plural } from "../format.ts";
import { DealDialog, EmailComposer, EmailStatus, LogActivity, OwnerSelect, Section, StatusBadge, Timeline, useUsers } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Avatar, Badge, Dialog, Empty, Field, Icon, Loaded, PageHeader, Pager, fieldError, navigate, useAction, useAsync, useDebounced } from "../ui.tsx";

type PageOf<T> = { items: T[]; total: number; page: number; pageSize: number };

// ---------- companies ----------
export function CompaniesList() {
  const { isManager } = useMe();
  const { name } = useUsers();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const list = useAsync(() => api<PageOf<Company>>("GET", "/companies", undefined, { q: dq || undefined, page, pageSize: 25 }), [dq, page]);
  return (
    <div className="page">
      <PageHeader title="Companies" sub={list.data ? plural(list.data.total, "company", "companies") : undefined}
        actions={<>{isManager && <button className="btn" onClick={() => void downloadCsv("/exports/companies")}><Icon name="download" />Export CSV</button>}<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New company</button></>} />
      <div className="filters"><div className="search-box"><Icon name="search" /><input type="search" aria-label="Search companies" placeholder="Search name, domain or industry" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div></div>
      <Loaded q={list} label="Loading companies">
        {(d) => !d.items.length ? <Empty icon="company" title="No companies found" /> : (
          <>
            <div className="table-wrap card flush" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)">
              <table className="table">
                <thead><tr><th scope="col">Company</th><th scope="col">Industry</th><th scope="col" className="num">Employees</th><th scope="col">Country</th><th scope="col">Owner</th></tr></thead>
                <tbody>
                  {d.items.map((c) => (
                    <tr key={c.id} className="row-link" onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) navigate(`/companies/${c.id}`); }}>
                      <th scope="row"><a href={`#/companies/${c.id}`}>{c.name}</a><small className="sub">{c.domain}</small></th>
                      <td>{c.industry || "—"}</td><td className="num">{c.employees ?? "—"}</td><td>{c.country || "—"}</td><td>{name(c.ownerId)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </>
        )}
      </Loaded>
      {creating && <CompanyDialog onClose={(c) => { setCreating(false); if (c) navigate(`/companies/${c.id}`); }} />}
    </div>
  );
}

function CompanyDialog({ onClose, initial }: { onClose: (c?: Company) => void; initial?: Company }) {
  const { user } = useMe();
  const [f, setF] = useState({ name: initial?.name ?? "", domain: initial?.domain ?? "", industry: initial?.industry ?? "", employees: initial?.employees ? String(initial.employees) : "", country: initial?.country ?? "", notes: initial?.notes ?? "", ownerId: initial?.ownerId ?? user.id });
  const a = useAction();
  const save = () => a.run(() => {
    const body = { ...f, employees: f.employees ? Number(f.employees) : null };
    return initial ? api<Company>("PATCH", `/companies/${initial.id}`, { ...body, version: initial.version }) : api<Company>("POST", "/companies", body);
  }, initial ? "Company saved" : "Company added");
  return (
    <Dialog wide title={initial ? "Edit company" : "New company"} onClose={() => onClose()} footer={<><button className="btn" onClick={() => onClose()}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((c) => { if (c) onClose(c); })}>Save company</button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save().then((c) => { if (c) onClose(c); }); }}>
        <Field label="Name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />}</Field>
        <Field label="Website domain" hint="example.com" error={fieldError(a.error, "domain")}>{(id, d) => <input id={id} aria-describedby={d} value={f.domain} onChange={(e) => setF({ ...f, domain: e.target.value })} />}</Field>
        <Field label="Industry">{(id) => <input id={id} value={f.industry} onChange={(e) => setF({ ...f, industry: e.target.value })} />}</Field>
        <Field label="Employees" error={fieldError(a.error, "employees")}>{(id, d) => <input id={id} aria-describedby={d} type="number" min={1} value={f.employees} onChange={(e) => setF({ ...f, employees: e.target.value })} />}</Field>
        <Field label="Country">{(id) => <input id={id} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} />}</Field>
        <Field label="Owner">{(id) => <OwnerSelect id={id} value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} />}</Field>
        <div className="span-2"><Field label="Notes">{(id) => <textarea id={id} rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={4000} />}</Field></div>
        <button hidden />
      </form>
    </Dialog>
  );
}

export function CompanyDetail({ id }: { id: string }) {
  const q = useAsync(() => api<{ company: Company; contacts: Contact[]; deals: Deal[]; activities: Activity[] }>("GET", `/companies/${id}`), [id]);
  const { name } = useUsers();
  const [editing, setEditing] = useState(false);
  const [newDeal, setNewDeal] = useState(false);
  const [newContact, setNewContact] = useState(false);
  return (
    <div className="page">
      <Loaded q={q} label="Loading the company">
        {({ company, contacts, deals, activities }) => {
          const won = deals.filter((d) => d.status === "won").reduce((a, d) => a + d.amountMinor, 0);
          const open = deals.filter((d) => d.status === "open");
          return (
            <>
              <PageHeader back={{ to: "/companies", label: "Companies" }} title={company.name}
                sub={[company.industry, company.country, company.employees ? `${company.employees} employees` : "", company.domain].filter(Boolean).join(" · ")}
                actions={<><button className="btn" onClick={() => setEditing(true)}><Icon name="edit" />Edit</button><button className="btn primary" onClick={() => setNewDeal(true)}><Icon name="plus" />New deal</button></>} />
              <div className="kpi-row three">
                <div className="kpi"><span className="kpi-label">Won to date</span><span className="kpi-value">{money(won)}</span></div>
                <div className="kpi"><span className="kpi-label">Open pipeline</span><span className="kpi-value">{money(open.reduce((a, d) => a + d.amountMinor, 0))}</span><span className="kpi-sub">{open.length} open deals</span></div>
                <div className="kpi"><span className="kpi-label">Owner</span><span className="kpi-value small">{name(company.ownerId)}</span></div>
              </div>
              <div className="detail-grid">
                <div className="detail-main">
                  <Section title="Deals">
                    {!deals.length ? <p className="muted">No deals yet.</p> : (
                      <ul className="mini-list">{deals.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((d) => <li key={d.id}><a href={`#/deals/${d.id}`}>{d.name}</a><span className="num">{money(d.amountMinor)}</span><StatusBadge status={d.status} /></li>)}</ul>
                    )}
                  </Section>
                  <Section title="Log activity"><LogActivity links={{ companyId: company.id }} /></Section>
                  <Section title="Timeline"><Timeline items={activities} /></Section>
                </div>
                <aside className="detail-side">
                  <Section title="People" actions={<button className="btn ghost small" onClick={() => setNewContact(true)}><Icon name="plus" />Add</button>}>
                    {!contacts.length ? <p className="muted">No contacts yet.</p> : (
                      <ul className="people">{contacts.map((c) => <li key={c.id}><Avatar name={`${c.firstName} ${c.lastName}`} /><div><a href={`#/contacts/${c.id}`}>{c.firstName} {c.lastName}</a><small>{c.title || "No title"}</small></div></li>)}</ul>
                    )}
                  </Section>
                  {company.notes && <Section title="Notes"><p className="pre">{company.notes}</p></Section>}
                </aside>
              </div>
              {editing && <CompanyDialog initial={company} onClose={() => setEditing(false)} />}
              {newDeal && <DealDialog companyId={company.id} onClose={(d) => { setNewDeal(false); if (d) navigate(`/deals/${d.id}`); }} />}
              {newContact && <ContactDialog companyId={company.id} onClose={() => setNewContact(false)} />}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

// ---------- contacts ----------
export function ContactsList() {
  const { isManager } = useMe();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const list = useAsync(() => api<PageOf<Contact & { companyName?: string }>>("GET", "/contacts", undefined, { q: dq || undefined, page, pageSize: 25 }), [dq, page]);
  const companies = useAsync(() => api<PageOf<Company>>("GET", "/companies", undefined, { pageSize: 200 }), []);
  const companyName = (id: string | null) => companies.data?.items.find((c) => c.id === id)?.name ?? "—";
  return (
    <div className="page">
      <PageHeader title="Contacts" sub={list.data ? plural(list.data.total, "person", "people") : undefined}
        actions={<>{isManager && <button className="btn" onClick={() => void downloadCsv("/exports/contacts")}><Icon name="download" />Export CSV</button>}<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New contact</button></>} />
      <div className="filters"><div className="search-box"><Icon name="search" /><input type="search" aria-label="Search contacts" placeholder="Search name, e-mail or title" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div></div>
      <Loaded q={list} label="Loading contacts">
        {(d) => !d.items.length ? <Empty icon="contact" title="No contacts found" /> : (
          <>
            <div className="table-wrap card flush" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)">
              <table className="table">
                <thead><tr><th scope="col">Name</th><th scope="col">Company</th><th scope="col">E-mail</th><th scope="col">Phone</th></tr></thead>
                <tbody>
                  {d.items.map((c) => (
                    <tr key={c.id} className="row-link" onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) navigate(`/contacts/${c.id}`); }}>
                      <th scope="row"><span className="owner"><Avatar name={`${c.firstName} ${c.lastName}`} size={26} /><span><a href={`#/contacts/${c.id}`}>{c.firstName} {c.lastName}</a><small className="sub">{c.title || "No title"}</small></span></span></th>
                      <td>{c.companyId ? <a href={`#/companies/${c.companyId}`}>{companyName(c.companyId)}</a> : "—"}</td>
                      <td>{c.email || "—"}{c.doNotEmail && <> <Badge tone="warn">No e-mail</Badge></>}</td>
                      <td>{c.phone || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </>
        )}
      </Loaded>
      {creating && <ContactDialog onClose={(c) => { setCreating(false); if (c) navigate(`/contacts/${c.id}`); }} />}
    </div>
  );
}

function ContactDialog({ onClose, initial, companyId }: { onClose: (c?: Contact) => void; initial?: Contact; companyId?: string }) {
  const { user } = useMe();
  const companies = useAsync(() => api<PageOf<Company>>("GET", "/companies", undefined, { pageSize: 200 }), []);
  const [f, setF] = useState({ firstName: initial?.firstName ?? "", lastName: initial?.lastName ?? "", email: initial?.email ?? "", phone: initial?.phone ?? "", title: initial?.title ?? "", companyId: initial?.companyId ?? companyId ?? "", doNotEmail: initial?.doNotEmail ?? false, ownerId: initial?.ownerId ?? user.id });
  const a = useAction();
  const save = () => a.run(() => {
    const body = { ...f, companyId: f.companyId || null };
    return initial ? api<Contact>("PATCH", `/contacts/${initial.id}`, { ...body, version: initial.version }) : api<Contact>("POST", "/contacts", body);
  }, initial ? "Contact saved" : "Contact added");
  return (
    <Dialog wide title={initial ? "Edit contact" : "New contact"} onClose={() => onClose()} footer={<><button className="btn" onClick={() => onClose()}>Cancel</button><button className="btn primary" disabled={a.busy} onClick={() => void save().then((c) => { if (c) onClose(c); })}>Save contact</button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save().then((c) => { if (c) onClose(c); }); }}>
        <Field label="First name" error={fieldError(a.error, "firstName")}>{(id, d) => <input id={id} aria-describedby={d} required value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} autoFocus />}</Field>
        <Field label="Last name">{(id) => <input id={id} value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />}</Field>
        <Field label="E-mail" error={fieldError(a.error, "email")}>{(id, d) => <input id={id} aria-describedby={d} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label="Phone">{(id) => <input id={id} type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field>
        <Field label="Job title">{(id) => <input id={id} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
        <Field label="Company" error={fieldError(a.error, "companyId")}>{(id, d) => <select id={id} aria-describedby={d} value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })}><option value="">No company</option>{companies.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>
        <Field label="Owner">{(id) => <OwnerSelect id={id} value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} />}</Field>
        <label className="check span-2"><input type="checkbox" checked={f.doNotEmail} onChange={(e) => setF({ ...f, doNotEmail: e.target.checked })} />Does not want e-mail (stops sequences and blocks sending)</label>
        <button hidden />
      </form>
    </Dialog>
  );
}

interface Seq { id: string; name: string; active: boolean }
export function ContactDetail({ id }: { id: string }) {
  const q = useAsync(() => api<{ contact: Contact; company: Company | null; deals: Deal[]; activities: Activity[]; enrollments: Enrollment[]; emails: Email[] }>("GET", `/contacts/${id}`), [id]);
  const seqs = useAsync(() => api<{ sequences: Seq[] }>("GET", "/sequences"), []);
  const { name } = useUsers();
  const [editing, setEditing] = useState(false);
  const [mail, setMail] = useState(false);
  const [enroll, setEnroll] = useState("");
  const a = useAction();
  return (
    <div className="page">
      <Loaded q={q} label="Loading the contact">
        {({ contact, company, deals, activities, enrollments, emails }) => (
          <>
            <PageHeader back={{ to: "/contacts", label: "Contacts" }} title={`${contact.firstName} ${contact.lastName}`}
              sub={<>{contact.title || "No title"}{company && <> · <a href={`#/companies/${company.id}`}>{company.name}</a></>} · {name(contact.ownerId)}</>}
              actions={<>
                <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" />Edit</button>
                {contact.email && <button className="btn primary" disabled={contact.doNotEmail} title={contact.doNotEmail ? "This contact does not want e-mail" : undefined} onClick={() => setMail(true)}><Icon name="mail" />E-mail</button>}
              </>} />
            <div className="detail-grid">
              <div className="detail-main">
                <Section title="Log activity"><LogActivity links={{ contactId: contact.id, companyId: contact.companyId }} /></Section>
                <Section title="Timeline"><Timeline items={activities} /></Section>
              </div>
              <aside className="detail-side">
                <Section title="Details">
                  <dl className="facts">
                    <dt>E-mail</dt><dd>{contact.email || "—"}{contact.doNotEmail && <> <Badge tone="warn">No e-mail</Badge></>}</dd>
                    <dt>Phone</dt><dd>{contact.phone || "—"}</dd>
                    <dt>Added</dt><dd>{date(contact.createdAt, true)}</dd>
                  </dl>
                </Section>
                <Section title="Deals">
                  {!deals.length ? <p className="muted">Not on any deal.</p> : <ul className="mini-list">{deals.map((d) => <li key={d.id}><a href={`#/deals/${d.id}`}>{d.name}</a><StatusBadge status={d.status} /></li>)}</ul>}
                </Section>
                <Section title="Sequences">
                  {enrollments.length > 0 && (
                    <ul className="mini-list">
                      {enrollments.map((e) => (
                        <li key={e.id}>
                          <span>{seqs.data?.sequences.find((s) => s.id === e.sequenceId)?.name ?? "Sequence"}</span>
                          <Badge tone={e.status === "active" ? "info" : e.status === "completed" ? "good" : "neutral"}>{e.status === "active" ? `Active · ${e.doneSteps.length} done` : e.status === "completed" ? "Completed" : "Stopped"}</Badge>
                          {e.status === "active" && <button className="btn ghost small" disabled={a.busy} onClick={() => void a.run(() => api("POST", `/enrollments/${e.id}/stop`, { reason: "Stopped by hand" }), "Sequence stopped")}>Stop</button>}
                          {e.status === "stopped" && e.stopReason && <small className="muted">{e.stopReason}</small>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {!contact.doNotEmail && contact.email ? (
                    <div className="inline-form">
                      <select aria-label="Sequence" value={enroll} onChange={(e) => setEnroll(e.target.value)}><option value="">Add to a sequence…</option>{seqs.data?.sequences.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                      <button className="btn small" disabled={!enroll || a.busy} onClick={() => void a.run(() => api("POST", "/enrollments", { sequenceId: enroll, contactId: contact.id, dealId: deals.find((d) => d.status === "open")?.id ?? null }), "Added to the sequence").then(() => setEnroll(""))}>Enroll</button>
                    </div>
                  ) : <p className="muted small">{contact.doNotEmail ? "Opted out of e-mail, so sequences are off." : "Add an e-mail address to use sequences."}</p>}
                </Section>
                <Section title="E-mails">
                  {!emails.length ? <p className="muted">None yet.</p> : <ul className="mini-list">{emails.map((e) => <li key={e.id}><a href="#/emails">{e.subject || "(no subject)"}</a><EmailStatus e={e} /></li>)}</ul>}
                </Section>
              </aside>
            </div>
            {editing && <ContactDialog initial={contact} onClose={() => setEditing(false)} />}
            {mail && <EmailComposer contact={contact} dealId={deals.find((d) => d.status === "open")?.id ?? null} onClose={() => setMail(false)} />}
          </>
        )}
      </Loaded>
    </div>
  );
}
