// E-mail: drafts to review and send, and what was sent. Nothing is reported as sent unless a mail
// server accepted it.
import { useState } from "react";
import type { Email } from "../../core/types.ts";
import { api } from "../backend.ts";
import { ago, dateTime } from "../format.ts";
import { EmailStatus } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Badge, Empty, Field, Icon, Loaded, PageHeader, Pager, useAction, useAsync, useToast } from "../ui.tsx";

const TABS = [["draft", "Drafts"], ["not_sent", "Not sent"], ["sent", "Sent"], ["failed", "Failed"]] as const;

export function Emails() {
  const { meta } = useMe();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("draft");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useAsync(() => api<{ items: Email[]; total: number; page: number; pageSize: number }>("GET", "/emails", undefined, { status: tab, page, pageSize: 25 }), [tab, page]);
  const selected = q.data?.items.find((e) => e.id === open) ?? q.data?.items[0] ?? null;
  return (
    <div className="page wide">
      <PageHeader title="E-mail" sub={meta?.email ? `Sending as ${meta.email}` : "No mail server is configured, so e-mails cannot be sent from here. Drafts stay ready to copy into your own mailbox."} />
      <div className="tabs" role="tablist">
        {TABS.map(([v, l]) => <button key={v} role="tab" aria-selected={tab === v} className={tab === v ? "on" : ""} onClick={() => { setTab(v); setPage(1); setOpen(null); }}>{l}</button>)}
      </div>
      <Loaded q={q} label="Loading e-mail">
        {(d) => !d.items.length ? <Empty icon="mail" title={tab === "draft" ? "No drafts" : "Nothing here"}>{tab === "draft" ? "Write an e-mail from a contact or deal page, or let a sequence draft one." : undefined}</Empty> : (
          <div className="mail-split">
            <ul className="mail-list" aria-label="E-mails">
              {d.items.map((e) => (
                <li key={e.id}>
                  <button className={selected?.id === e.id ? "on" : ""} aria-current={selected?.id === e.id} onClick={() => setOpen(e.id)}>
                    <b>{e.toName || e.to}</b>
                    <span>{e.subject || "(no subject)"}</span>
                    <small>{e.origin === "ai" ? "AI draft · " : e.origin === "sequence" ? "Sequence · " : ""}{ago(e.sentAt ?? e.updatedAt)}</small>
                  </button>
                </li>
              ))}
              <li><Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} /></li>
            </ul>
            {selected && <EmailEditor key={`${selected.id}:${selected.version}`} email={selected} />}
          </div>
        )}
      </Loaded>
    </div>
  );
}

function EmailEditor({ email }: { email: Email }) {
  const editable = email.status === "draft" || email.status === "not_sent" || email.status === "failed";
  const [subject, setSubject] = useState(email.subject);
  const [body, setBody] = useState(email.body);
  const a = useAction();
  const toast = useToast();
  const dirty = subject !== email.subject || body !== email.body;
  const saveIfDirty = async () => { if (dirty) await api("PATCH", `/emails/${email.id}`, { subject, body, version: email.version }); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`); } catch { /* blocked */ }
  };
  return (
    <article className="card mail-view">
      <header className="mail-head">
        <div><p><b>To:</b> {email.toName ? `${email.toName} <${email.to}>` : email.to}</p>{email.dealId && <p><a href={`#/deals/${email.dealId}`}>Open the deal</a></p>}</div>
        <div className="mail-badges">{email.origin === "ai" && <Badge tone="accent"><Icon name="spark" />AI draft, review before sending</Badge>}<EmailStatus e={email} /></div>
      </header>
      {email.error && <p className={email.status === "failed" ? "inline-error" : "inline-note"}><Icon name={email.status === "failed" ? "alert" : "info"} />{email.error}</p>}
      {editable ? (
        <div className="form-grid one">
          <Field label="Subject">{(id) => <input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} />}</Field>
          <Field label="Message">{(id) => <textarea id={id} rows={14} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} />}</Field>
          <div className="form-actions">
            <button className="btn ghost" disabled={a.busy} onClick={() => void a.run(() => api("DELETE", `/emails/${email.id}`), "Draft deleted")}><Icon name="trash" />Delete</button>
            <button className="btn" onClick={() => void a.run(copy, "Copied to the clipboard")}>Copy text</button>
            <button className="btn" disabled={!dirty || a.busy} onClick={() => void a.run(saveIfDirty, "Draft saved")}>Save</button>
            <button className="btn primary" disabled={a.busy} onClick={() => void a.run(async () => { await saveIfDirty(); return api<Email>("POST", `/emails/${email.id}/send`); }).then((r) => { if (r) toast(r.status === "sent" ? "Sent" : r.status === "not_sent" ? "Not sent: no mail server is configured. Moved to Not sent." : r.status === "failed" ? "Sending failed. See Failed." : "Queued", r.status === "sent" || r.status === "queued" ? "ok" : "err"); })}><Icon name="send" />{a.busy ? "Sending…" : "Send"}</button>
          </div>
        </div>
      ) : (
        <>
          <p className="mail-subject"><b>{email.subject}</b></p>
          <pre className="mail-body">{email.body}</pre>
          {email.sentAt && <p className="muted small">Sent {dateTime(email.sentAt)}</p>}
        </>
      )}
    </article>
  );
}
