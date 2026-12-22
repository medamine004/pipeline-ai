// Pipeline AI's interface kit: routing, icons, data loading, toasts, dialogs, form fields, states.
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { onDataChanged } from "./backend.ts";

// ---------- hash router (works on static hosting) ----------
function subscribe(fn: () => void) {
  addEventListener("hashchange", fn);
  return () => removeEventListener("hashchange", fn);
}
export function useRoute(): string {
  return useSyncExternalStore(subscribe, () => location.hash.replace(/^#/, "") || "/", () => "/");
}
export function navigate(path: string): void {
  if (location.hash !== "#" + path) location.hash = path;
}
export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return <a href={`#${to}`} className={className}>{children}</a>;
}

// ---------- icons: one 1.75px stroke set on a 24px grid ----------
const PATHS = {
  home: "M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  board: "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z",
  deal: "M3 7h18v12H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18",
  lead: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z",
  contact: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  company: "M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M8 8h3M8 12h3M8 16h3M2 21h20",
  task: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  flow: "M5 3v6a3 3 0 0 0 3 3h8a3 3 0 0 1 3 3v6M5 21v-3M19 3v3M2 6l3-3 3 3M16 18l3 3 3-3",
  mail: "M3 5h18v14H3zM3 6l9 7 9-7",
  chart: "M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5",
  meter: "M12 13l4-4M3.5 17a9 9 0 1 1 17 0",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z",
  bell: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  left: "M15 18l-6-6 6-6",
  right: "M9 18l6-6-6-6",
  down: "M6 9l6 6 6-6",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  check: "M5 12l5 5L20 7",
  alert: "M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  phone: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  calendar: "M4 5h16v16H4zM4 10h16M9 3v4M15 3v4",
  note: "M4 4h16v12l-4 4H4zM16 16v4M8 9h8M8 13h5",
  reply: "M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2",
  download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  send: "M22 2L11 13M22 2l-7 20-4-9-9-4z",
  trash: "M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  menu: "M4 6h16M4 12h16M4 18h16",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
  github: "M9 19c-5 1.5-5-2.5-7-3m14 6v-3.9a3.4 3.4 0 0 0-.9-2.6c3.1-.3 6.4-1.5 6.4-7a5.4 5.4 0 0 0-1.5-3.8 5 5 0 0 0-.1-3.8s-1.2-.3-3.9 1.5a13.4 13.4 0 0 0-7 0C6.3 1.6 5.1 1.9 5.1 1.9a5 5 0 0 0-.1 3.8A5.4 5.4 0 0 0 3.5 9.5c0 5.4 3.3 6.6 6.4 7a3.4 3.4 0 0 0-.9 2.6V22",
  table: "M3 5h18v14H3zM3 10h18M9 10v9",
} as const;
export type IconName = keyof typeof PATHS;
export function Icon({ name, label, size }: { name: IconName; label?: string; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label}>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The mark: three ascending stage bars and a forward arrow. */
export function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="brand-mark">
      <rect className="mark-bg" width="32" height="32" rx="8" />
      <path className="mark-fg" d="M8 21h3v4H8zM13 16h3v9h-3zM18 11h3v14h-3z" />
      <path className="mark-ac" d="M20 6h6v6M26 6l-8 8" />
    </svg>
  );
}

// ---------- async data ----------
export interface Async<T> { data: T | undefined; error: string; loading: boolean; reload: () => void }

/** Loads data, re-runs when deps change or any change is saved anywhere. Stale answers are ignored. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): Async<T> {
  const [tick, setTick] = useState(0);
  useEffect(() => onDataChanged(() => setTick((t) => t + 1)), []);
  const all = [...deps, tick];
  const [state, setState] = useState<{ for: unknown[] | null; data?: T; error: string }>({ for: null, error: "" });
  useEffect(() => {
    let live = true;
    fn().then(
      (data) => { if (live) setState({ for: all, data, error: "" }); },
      (e: unknown) => { if (live) setState((s) => ({ for: all, ...(s.data !== undefined ? { data: s.data } : {}), error: messageOf(e) })); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps are passed by the caller
  }, all);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const loading = !state.for || state.for.length !== all.length || state.for.some((v, i) => !Object.is(v, all[i]));
  return { data: state.data, error: state.error, loading, reload };
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong.";
}

// ---------- toasts ----------
interface ToastItem { id: number; text: string; kind: "ok" | "err" }
const ToastCtx = createContext<(text: string, kind?: "ok" | "err") => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-2), { id, text, kind }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "err" ? 7000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-zone" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}><Icon name={t.kind === "ok" ? "check" : "alert"} /><span>{t.text}</span></div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Runs an action with a busy state. Success shows a toast; errors are returned for the form (field) or toasted. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      if (success) toast(success);
      return r;
    } catch (e) {
      const field = (e as { field?: unknown })?.field;
      setError({ message: messageOf(e), ...(typeof field === "string" ? { field } : {}) });
      toast(messageOf(e), "err");
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { busy, error, run, clearError: () => setError(null) };
}

// ---------- dialog (native <dialog>: focus trap and Escape for free) ----------
export function Dialog({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", ""); }
  }, []);
  return (
    <dialog ref={ref} className={`dialog${wide ? " wide" : ""}`} aria-labelledby={titleId} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
      </header>
      <div className="dialog-body">{children}</div>
      {footer && <footer className="dialog-foot">{footer}</footer>}
    </dialog>
  );
}

// ---------- form fields ----------
export function Field({ label, hint, error, children, id }: { label: string; hint?: ReactNode; error?: string | undefined; children: (id: string, describedBy: string | undefined) => ReactNode; id?: string }) {
  const auto = useId();
  const fid = id ?? auto;
  const hintId = hint ? `${fid}-hint` : undefined;
  const errId = error ? `${fid}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`field${error ? " invalid" : ""}`}>
      <label htmlFor={fid}>{label}</label>
      {children(fid, describedBy)}
      {hint && <p className="hint" id={hintId}>{hint}</p>}
      {error && <p className="field-error" id={errId}><Icon name="alert" />{error}</p>}
    </div>
  );
}

/** Field error for a given API field name, when the last action failed on it. */
export const fieldError = (err: { message: string; field?: string } | null, ...names: string[]) => (err?.field && names.some((n) => err.field === n || err.field?.startsWith(`${n}.`) || err.field?.startsWith(`${n}[`)) ? err.message : undefined);

// ---------- states ----------
export function Loading({ label = "Loading" }: { label?: string }) {
  return <div className="state loading" role="status"><span className="spinner" aria-hidden="true" />{label}…</div>;
}
export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="state error" role="alert">
      <Icon name="alert" />
      <div><strong>Could not load this.</strong><p>{message}</p></div>
      {retry && <button className="btn" onClick={retry}>Try again</button>}
    </div>
  );
}
export function Empty({ icon = "info", title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state empty">
      <span className="empty-icon"><Icon name={icon} /></span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** Renders loading / error / data for one Async value. */
export function Loaded<T>({ q, children, label }: { q: Async<T>; children: (data: T) => ReactNode; label?: string }) {
  if (q.data === undefined) return q.error ? <ErrorState message={q.error} retry={q.reload} /> : <Loading {...(label ? { label } : {})} />;
  return <>{q.error && <div className="inline-error" role="alert"><Icon name="alert" />{q.error}</div>}{children(q.data)}</>;
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "good" | "warn" | "bad" | "info"; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, ["--avatar-h" as string]: String(h) }} aria-hidden="true">{initials}</span>;
}

export function PageHeader({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <header className="page-head">
      <div>
        {back && <a className="back-link" href={`#${back.to}`}><Icon name="left" />{back.label}</a>}
        <h1>{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Pages">
      <button className="btn ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}><Icon name="left" />Previous</button>
      <span>Page {page} of {pages}</span>
      <button className="btn ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next<Icon name="right" /></button>
    </nav>
  );
}

/** Small debounced text value for search boxes. */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
