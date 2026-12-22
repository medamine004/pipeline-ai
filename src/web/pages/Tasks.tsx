// Tasks: overdue, today and upcoming, for you or (managers) anyone on the team.
import { useState } from "react";
import type { Task } from "../../core/types.ts";
import { api } from "../backend.ts";
import { OwnerSelect, TaskDialog, TaskList } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Empty, Icon, Loaded, PageHeader, Pager, useAsync } from "../ui.tsx";

const VIEWS = [["overdue", "Overdue"], ["today", "Today"], ["upcoming", "Upcoming"], ["done", "Done"]] as const;

export function Tasks() {
  const { user } = useMe();
  const [view, setView] = useState<(typeof VIEWS)[number][0]>("today");
  const [owner, setOwner] = useState(user.id);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const q = useAsync(() => api<{ items: Task[]; total: number; page: number; pageSize: number }>("GET", "/tasks", undefined, {
    ownerId: owner || undefined, ...(view === "done" ? { status: "done" } : { view, status: "open" }), page, pageSize: 50,
  }), [view, owner, page]);
  const counts = useAsync(() => Promise.all((["overdue", "today", "upcoming"] as const).map((v) => api<{ total: number }>("GET", "/tasks", undefined, { ownerId: owner || undefined, view: v, status: "open", pageSize: 1 }).then((r) => r.total))), [owner]);
  return (
    <div className="page">
      <PageHeader title="Tasks" actions={<>
        <label className="inline-select"><span>Owner</span><OwnerSelect value={owner} onChange={(v) => { setOwner(v); setPage(1); }} allowAll="Everyone" /></label>
        <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New task</button>
      </>} />
      <div className="tabs" role="tablist" aria-label="Which tasks">
        {VIEWS.map(([v, l], i) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? "on" : ""} onClick={() => { setView(v); setPage(1); }}>
            {l}{i < 3 && counts.data && <span className={`count${v === "overdue" && counts.data[i]! > 0 ? " warn" : ""}`}>{counts.data[i]}</span>}
          </button>
        ))}
      </div>
      <section className="card" role="tabpanel">
        <Loaded q={q} label="Loading tasks">
          {(d) => !d.items.length ? <Empty icon="check" title={view === "overdue" ? "Nothing overdue" : view === "today" ? "Nothing due today" : view === "done" ? "No completed tasks" : "Nothing planned"} /> : (
            <><TaskList tasks={d.items} /><Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} /></>
          )}
        </Loaded>
      </section>
      {creating && <TaskDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
