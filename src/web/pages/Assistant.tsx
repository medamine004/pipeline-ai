// The AI sales assistant: a conversation that reads the CRM through read-only tools on the server.
import { useState } from "react";
import type { AiThread } from "../../core/types.ts";
import { api } from "../backend.ts";
import { ago, usd } from "../format.ts";
import { AiNotConnected } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Empty, Icon, Loaded, PageHeader, navigate, useAction, useAsync } from "../ui.tsx";

const TOOL_LABEL: Record<string, string> = { search_deals: "searched deals", get_deal: "read a deal", pipeline_overview: "read the pipeline", my_tasks: "read your tasks", top_leads: "read top leads" };
const STARTERS = ["Which of my deals closing this quarter need attention?", "Summarise the pipeline by stage.", "What should I do first today?", "Which leads should I call this week, and why?"];

export function Assistant({ threadId }: { threadId?: string | undefined }) {
  const { meta } = useMe();
  const threads = useAsync(() => api<{ threads: { id: string; title: string; updatedAt: string; messages: number }[] }>("GET", "/ai/threads"), []);
  return (
    <div className="page wide">
      <PageHeader title="AI assistant" sub="Answers from your CRM. It can read deals, tasks and leads you are allowed to see; it cannot change anything." />
      {!meta?.ai ? <AiNotConnected what="answer questions about your pipeline" /> : (
        <div className="assistant">
          <aside className="thread-list" aria-label="Conversations">
            <button className="btn primary block" onClick={() => navigate("/assistant")}><Icon name="plus" />New conversation</button>
            <Loaded q={threads}>{(d) => (
              <ul>{d.threads.map((t) => <li key={t.id}><a href={`#/assistant/${t.id}`} className={t.id === threadId ? "on" : ""} aria-current={t.id === threadId ? "page" : undefined}><b>{t.title}</b><small>{ago(t.updatedAt)}</small></a></li>)}</ul>
            )}</Loaded>
          </aside>
          <Conversation key={threadId ?? "new"} threadId={threadId} />
        </div>
      )}
    </div>
  );
}

function Conversation({ threadId }: { threadId?: string | undefined }) {
  const t = useAsync(() => (threadId ? api<AiThread>("GET", `/ai/threads/${threadId}`) : Promise.resolve(null)), [threadId]);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [last, setLast] = useState<{ costMicros: number | null; tokens: number } | null>(null);
  const a = useAction();
  const send = (message: string) => {
    if (!message.trim()) return;
    setPending(message);
    setText("");
    void a.run(() => api<{ thread: AiThread; usage: { inputTokens: number; outputTokens: number; costMicros: number | null } }>("POST", "/ai/ask", { message, ...(threadId ? { threadId } : {}) })).then((r) => {
      setPending(null);
      if (!r) { setText(message); return; }
      setLast({ costMicros: r.usage.costMicros, tokens: r.usage.inputTokens + r.usage.outputTokens });
      if (!threadId) navigate(`/assistant/${r.thread.id}`);
    });
  };
  const messages = t.data?.messages ?? [];
  return (
    <section className="conversation card" aria-label="Conversation">
      <div className="messages" aria-live="polite">
        {!messages.length && !pending && (
          <Empty icon="spark" title="Ask about your pipeline">
            <span className="starters">{STARTERS.map((s) => <button key={s} className="chip-btn" onClick={() => send(s)}>{s}</button>)}</span>
          </Empty>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            <div className="bubble">{m.content}</div>
            {m.role === "assistant" && m.tools && m.tools.length > 0 && <small className="tools"><Icon name="search" />It {[...new Set(m.tools)].map((x) => TOOL_LABEL[x] ?? x).join(", ")}</small>}
          </div>
        ))}
        {pending && <><div className="msg user"><div className="bubble">{pending}</div></div><div className="msg assistant"><div className="bubble typing" role="status">Reading your CRM…</div></div></>}
        {a.error && <p className="form-error" role="alert"><Icon name="alert" />{a.error.message}</p>}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <label htmlFor="ask" className="sr-only">Message</label>
        <textarea id="ask" rows={2} value={text} maxLength={2000} placeholder="Ask about deals, tasks or leads…" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} disabled={a.busy} />
        <button className="btn primary" disabled={a.busy || !text.trim()}><Icon name="send" />Send</button>
      </form>
      <p className="ai-meta">{last ? `Last answer: ${last.tokens} tokens · ${usd(last.costMicros)}. ` : ""}AI can be wrong. Check figures against the CRM before acting.</p>
    </section>
  );
}
