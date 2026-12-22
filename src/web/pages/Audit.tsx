// Audit log (administrators): who changed what, when, with field-level changes.
import { useState } from "react";
import type { AuditEntry } from "../../core/types.ts";
import { api, downloadCsv } from "../backend.ts";
import { dateTime } from "../format.ts";
import { Badge, Empty, Icon, Loaded, PageHeader, Pager, useAsync } from "../ui.tsx";

const ACTIONS = ["create", "update", "delete", "login", "export", "ai", "convert", "settings"] as const;
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

export function AuditLog() {
  const [action, setAction] = useState("");
  const [entity, setEntity] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useAsync(() => api<{ items: AuditEntry[]; total: number; page: number; pageSize: number }>("GET", "/audit", undefined, { action: action || undefined, entity: entity || undefined, page, pageSize: 50 }), [action, entity, page]);
  return (
    <div className="page">
      <PageHeader title="Audit log" sub="Every change, sign-in, export and AI call, newest first. Entries cannot be edited." actions={<button className="btn" onClick={() => void downloadCsv("/exports/audit")}><Icon name="download" />Export CSV</button>} />
      <div className="filters">
        <label className="inline-select"><span>Action</span><select value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}><option value="">Any</option>{ACTIONS.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label className="inline-select"><span>Record</span><select value={entity} onChange={(e) => { setEntity(e.target.value); setPage(1); }}><option value="">Any</option>{["deal", "lead", "contact", "company", "task", "user", "tenant", "pipeline", "email", "sequence", "template", "rule", "export"].map((x) => <option key={x}>{x}</option>)}</select></label>
      </div>
      <Loaded q={q} label="Loading the audit log">
        {(d) => !d.items.length ? <Empty icon="shield" title="No entries match" /> : (
          <>
            <div className="table-wrap card flush" tabIndex={0} role="region" aria-label="Table (scrolls sideways on small screens)"><table className="table">
              <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">What</th></tr></thead>
              <tbody>{d.items.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap">{dateTime(e.createdAt)}</td>
                  <td>{e.actorName}</td>
                  <td><Badge tone={e.action === "delete" ? "bad" : e.action === "ai" ? "accent" : e.action === "login" ? "neutral" : "info"}>{e.action}</Badge></td>
                  <td>
                    {e.summary}
                    {e.changes.length > 0 && <>
                      {" "}<button className="link" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? "Hide" : `${e.changes.length} change${e.changes.length === 1 ? "" : "s"}`}</button>
                      {open === e.id && <ul className="changes">{e.changes.map((c, i) => <li key={i}><code>{c.field}</code>: <s>{show(c.from)}</s> → <b>{show(c.to)}</b></li>)}</ul>}
                    </>}
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </>
        )}
      </Loaded>
    </div>
  );
}
