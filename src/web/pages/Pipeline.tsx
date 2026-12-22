// The pipeline board. Drag a card to another stage, or use its "Move" menu (keyboard and touch).
// Moving to Lost asks for the reason. The server re-checks the version, so two people moving the same
// deal cannot silently overwrite each other.
import { useState } from "react";
import type { Deal, Stage } from "../../core/types.ts";
import { api } from "../backend.ts";
import { date, money, todayIso } from "../format.ts";
import { DealDialog, OwnerSelect, moneyCompact, usePipelines, useUsers } from "../parts.tsx";
import { useMe } from "../session.tsx";
import { Avatar, Dialog, Empty, Field, Icon, Loaded, PageHeader, navigate, useAction, useAsync } from "../ui.tsx";

type Row = Deal & { companyName: string | null; stageName: string; probability: number };

export function PipelineBoard() {
  const { isManager, user } = useMe();
  const pipelines = usePipelines();
  const [pid, setPid] = useState("");
  const [owner, setOwner] = useState(isManager ? "" : user.id);
  const pipeline = pipelines.find((p) => p.id === pid) ?? pipelines[0];
  const q = useAsync(() => (pipeline ? api<{ items: Row[] }>("GET", "/deals", undefined, { pipelineId: pipeline.id, status: "open", ownerId: owner || undefined, pageSize: 200, sort: "amount" }) : Promise.resolve({ items: [] as Row[] })), [pipeline?.id, owner]);
  const [creating, setCreating] = useState(false);
  const [losing, setLosing] = useState<{ deal: Row; stage: Stage } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const a = useAction();
  const move = (deal: Row, stage: Stage, lostReason?: string) => {
    if (stage.id === deal.stageId) return;
    if (stage.kind === "lost" && !lostReason) { setLosing({ deal, stage }); return; }
    void a.run(() => api("POST", `/deals/${deal.id}/move`, { stageId: stage.id, version: deal.version, ...(lostReason ? { lostReason } : {}) }),
      stage.kind === "won" ? `${deal.name} won` : stage.kind === "lost" ? `${deal.name} marked lost` : `Moved to ${stage.name}`);
  };
  const today = todayIso();
  return (
    <div className="page wide">
      <PageHeader title="Pipeline" sub={pipeline ? `${pipeline.name} · open deals` : undefined}
        actions={<>
          {pipelines.length > 1 && <label className="inline-select"><span>Pipeline</span><select value={pipeline?.id ?? ""} onChange={(e) => setPid(e.target.value)}>{pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          <label className="inline-select"><span>Owner</span><OwnerSelect value={owner} onChange={setOwner} allowAll="Everyone" /></label>
          <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New deal</button>
        </>} />
      <Loaded q={q} label="Loading the board">
        {(data) => !pipeline ? <Empty title="No pipeline" /> : (
          <div className="board" role="list" aria-label="Stages">
            {pipeline.stages.map((s) => {
              const deals = data.items.filter((d) => d.stageId === s.id);
              const closedZone = s.kind !== "open";
              return (
                <section key={s.id} role="listitem" aria-label={s.name} className={`board-col${closedZone ? ` zone ${s.kind}` : ""}${over === s.id ? " over" : ""}`}
                  onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(s.id); } }}
                  onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
                  onDrop={(e) => { e.preventDefault(); setOver(null); const d = data.items.find((x) => x.id === e.dataTransfer.getData("text/plain")); if (d) move(d, s); }}>
                  <header className="board-head">
                    <div><h2>{s.name}</h2><small>{closedZone ? (s.kind === "won" ? "Drop to mark won" : "Drop to mark lost") : `${s.probability}% · ${deals.length} deal${deals.length === 1 ? "" : "s"}`}</small></div>
                    {!closedZone && <b className="num">{moneyCompact(deals.reduce((x, d) => x + d.amountMinor, 0))}</b>}
                  </header>
                  {!closedZone && (
                    <ul className="board-cards">
                      {deals.map((d) => (
                        <DealCard key={d.id} deal={d} stages={pipeline.stages} today={today} onMove={(st) => move(d, st)}
                          dragging={dragging === d.id} onDragStart={() => setDragging(d.id)} onDragEnd={() => { setDragging(null); setOver(null); }} />
                      ))}
                      {!deals.length && <li className="board-empty">No deals</li>}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </Loaded>
      {creating && <DealDialog onClose={(d) => { setCreating(false); if (d) navigate(`/deals/${d.id}`); }} />}
      {losing && <LostDialog deal={losing.deal} onClose={(reason) => { const l = losing; setLosing(null); if (reason) move(l.deal, l.stage, reason); }} />}
    </div>
  );
}

function DealCard({ deal, stages, today, onMove, dragging, onDragStart, onDragEnd }: { deal: Row; stages: Stage[]; today: string; onMove: (s: Stage) => void; dragging: boolean; onDragStart: () => void; onDragEnd: () => void }) {
  const { name } = useUsers();
  const [menu, setMenu] = useState(false);
  const idle = Math.max(0, Math.floor((Date.parse(today) - Date.parse((deal.lastActivityAt ?? deal.createdAt).slice(0, 10))) / 86_400_000));
  const late = deal.closeDate < today;
  return (
    <li className={`deal-card${dragging ? " dragging" : ""}`} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", deal.id); e.dataTransfer.effectAllowed = "move"; onDragStart(); }} onDragEnd={onDragEnd}>
      <a href={`#/deals/${deal.id}`} className="deal-card-link">
        <b>{deal.name}</b>
        <small>{deal.companyName ?? "No company"}</small>
      </a>
      <div className="deal-card-row">
        <span className="num amount">{money(deal.amountMinor)}</span>
        <span className={late ? "late" : "muted"}>{late && <Icon name="alert" />}{date(deal.closeDate)}</span>
      </div>
      <div className="deal-card-row">
        <span className="owner"><Avatar name={name(deal.ownerId)} size={20} />{name(deal.ownerId).split(" ")[0]}</span>
        {idle >= 14 && <span className="flag" title="No activity for 14 days or more"><Icon name="alert" />{idle} d quiet</span>}
        <div className="menu-wrap" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setMenu(false); }}>
          <button className="btn ghost small" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} aria-label={`Move ${deal.name}`}>Move<Icon name="down" /></button>
          {menu && (
            <div className="menu" role="menu">
              {stages.filter((s) => s.id !== deal.stageId).map((s) => <button key={s.id} role="menuitem" onClick={() => { setMenu(false); onMove(s); }}>{s.kind === "open" ? `${s.name} (${s.probability}%)` : s.kind === "won" ? "Mark won" : "Mark lost…"}</button>)}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export function LostDialog({ deal, onClose }: { deal: { name: string }; onClose: (reason?: string) => void }) {
  const [reason, setReason] = useState("Price");
  const [other, setOther] = useState("");
  const value = reason === "Other" ? other.trim() : reason;
  return (
    <Dialog title={`Why was ${deal.name} lost?`} onClose={() => onClose()} footer={<><button className="btn" onClick={() => onClose()}>Cancel</button><button className="btn danger" disabled={!value} onClick={() => onClose(value)}>Mark lost</button></>}>
      <p className="muted">The reason feeds the lost-reasons report, so the team can see patterns.</p>
      <div className="radio-list" role="radiogroup" aria-label="Reason">
        {["Price", "Chose a competitor", "No budget this year", "No decision", "Timing", "Other"].map((r) => (
          <label key={r}><input type="radio" name="lost" checked={reason === r} onChange={() => setReason(r)} />{r}</label>
        ))}
      </div>
      {reason === "Other" && <Field label="Reason">{(id) => <input id={id} value={other} onChange={(e) => setOther(e.target.value)} maxLength={200} autoFocus />}</Field>}
    </Dialog>
  );
}
