// Routes and the application shell (sidebar, top bar, notifications, theme).
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Notification } from "../core/types.ts";
import { api, backend } from "./backend.ts";
import { ago } from "./format.ts";
import { SessionProvider, useMe, useSession } from "./session.tsx";
import { useTheme } from "./theme.ts";
import { BrandMark, Icon, Loading, ToastProvider, navigate, useAsync, useRoute } from "./ui.tsx";
import type { IconName } from "./ui.tsx";
import { Landing } from "./pages/Landing.tsx";
import { Login } from "./pages/Login.tsx";
import { Home } from "./pages/Home.tsx";
import { PipelineBoard } from "./pages/Pipeline.tsx";
import { DealDetail, DealsList } from "./pages/Deals.tsx";
import { LeadDetail, LeadsList } from "./pages/Leads.tsx";
import { CompaniesList, CompanyDetail, ContactDetail, ContactsList } from "./pages/Records.tsx";
import { Tasks } from "./pages/Tasks.tsx";
import { Automation } from "./pages/Automation.tsx";
import { Emails } from "./pages/Emails.tsx";
import { Reports } from "./pages/Reports.tsx";
import { Assistant } from "./pages/Assistant.tsx";
import { AiUsage } from "./pages/AiUsage.tsx";
import { Settings } from "./pages/Settings.tsx";
import { AuditLog } from "./pages/Audit.tsx";

export function App() {
  return (
    <ToastProvider>
      <SessionProvider>
        <Router />
      </SessionProvider>
    </ToastProvider>
  );
}

function Router() {
  const route = useRoute();
  const { ready, user } = useSession();
  if (route === "/" || route === "") return <Landing />;
  if (!ready) return <div className="boot"><Loading label="Starting Pipeline AI" /></div>;
  if (!user) return <Login />;
  if (route === "/login") { navigate("/home"); return null; }
  return <Shell route={route} />;
}

interface NavItem { to: string; label: string; icon: IconName; roles?: ("admin" | "manager" | "rep")[] }
const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Sell", items: [
    { to: "/home", label: "Home", icon: "home" },
    { to: "/pipeline", label: "Pipeline", icon: "board" },
    { to: "/deals", label: "Deals", icon: "deal" },
    { to: "/leads", label: "Leads", icon: "lead" },
    { to: "/tasks", label: "Tasks", icon: "task" },
  ] },
  { group: "Customers", items: [
    { to: "/companies", label: "Companies", icon: "company" },
    { to: "/contacts", label: "Contacts", icon: "contact" },
  ] },
  { group: "Engage", items: [
    { to: "/emails", label: "E-mail", icon: "mail" },
    { to: "/automation", label: "Automation", icon: "flow" },
    { to: "/assistant", label: "AI assistant", icon: "spark" },
  ] },
  { group: "Insight", items: [
    { to: "/reports", label: "Reports", icon: "chart", roles: ["admin", "manager"] },
    { to: "/ai-usage", label: "AI usage & cost", icon: "meter" },
  ] },
  { group: "Admin", items: [
    { to: "/settings", label: "Settings & team", icon: "settings" },
    { to: "/audit", label: "Audit log", icon: "shield", roles: ["admin"] },
  ] },
];

function page(route: string): ReactNode {
  const [, a, b] = route.split("/");
  switch (a) {
    case "home": return <Home />;
    case "pipeline": return <PipelineBoard />;
    case "deals": return b ? <DealDetail id={b} /> : <DealsList />;
    case "leads": return b ? <LeadDetail id={b} /> : <LeadsList />;
    case "companies": return b ? <CompanyDetail id={b} /> : <CompaniesList />;
    case "contacts": return b ? <ContactDetail id={b} /> : <ContactsList />;
    case "tasks": return <Tasks />;
    case "emails": return <Emails />;
    case "automation": return <Automation />;
    case "assistant": return <Assistant threadId={b} />;
    case "reports": return <Reports />;
    case "ai-usage": return <AiUsage />;
    case "settings": return <Settings tab={b} />;
    case "audit": return <AuditLog />;
    default: return <div className="state empty"><strong>Page not found</strong><p><a href="#/home">Go to Home</a></p></div>;
  }
}

function Shell({ route }: { route: string }) {
  const { user, tenant, meta } = useMe();
  const { signOut } = useSession();
  const [theme, toggleTheme] = useTheme();
  const [navOpenOn, setNavOpenOn] = useState<string | null>(null);
  const navOpen = navOpenOn === route;
  const setNavOpen = (v: boolean | ((x: boolean) => boolean)) => setNavOpenOn(((typeof v === "function" ? v(navOpen) : v) ? route : null));
  const base = `/${route.split("/")[1] ?? ""}`;
  // After navigation, move focus to the page (the mobile menu closes because it belongs to the old route).
  useEffect(() => {
    document.getElementById("main")?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [route]);
  return (
    <div className={`shell${navOpen ? " nav-open" : ""}`}>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand"><BrandMark /><span>Pipeline<em>AI</em></span></div>
        <div className="tenant-chip" title="Your company account"><Icon name="company" /><span>{tenant.name}</span></div>
        <nav>
          {NAV.map((g) => {
            const items = g.items.filter((i) => !i.roles || i.roles.includes(user.role));
            if (!items.length) return null;
            return (
              <div key={g.group} className="nav-group">
                <p className="nav-label">{g.group}</p>
                {items.map((i) => (
                  <a key={i.to} href={`#${i.to}`} className={base === i.to ? "nav-item active" : "nav-item"} aria-current={base === i.to ? "page" : undefined}>
                    <Icon name={i.icon} />{i.label}
                  </a>
                ))}
              </div>
            );
          })}
        </nav>
        {backend.mode === "demo" && (
          <div className="demo-note">
            <strong>Demo mode</strong>
            <p>Fictional data stored in this browser. AI and e-mail are not connected.</p>
            <button className="btn ghost small" onClick={() => backend.reset?.()}>Reset demo data</button>
          </div>
        )}
      </aside>
      <button className="scrim" aria-hidden="true" tabIndex={-1} onClick={() => setNavOpen(false)} />
      <div className="main-col">
        <header className="topbar">
          <button className="btn ghost icon-only menu-btn" onClick={() => setNavOpen((v) => !v)} aria-label="Open navigation" aria-expanded={navOpen}><Icon name="menu" /></button>
          <GlobalSearch />
          <div className="topbar-tools">
            {meta && <span className={`cap-chip ${meta.ai ? "on" : "off"}`} title={meta.ai ? `${meta.ai.provider} · ${meta.ai.model}` : "No OpenAI key on this server"}><Icon name="spark" />{meta.ai ? "AI on" : "AI off"}</span>}
            <Notifications />
            <button className="btn ghost icon-only" onClick={toggleTheme} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}><Icon name={theme === "dark" ? "sun" : "moon"} /></button>
            <UserMenu name={user.name} role={user.role} onSignOut={() => void signOut()} />
          </div>
        </header>
        {backend.mode === "demo" && <div className="demo-banner" role="note"><Icon name="info" />Demo with fictional companies and people. Changes stay in this browser. AI needs an OpenAI key on a server, so it is shown as not connected here.</div>}
        <main id="main" tabIndex={-1}>{page(route)}</main>
      </div>
    </div>
  );
}

function UserMenu({ name, role, onSignOut }: { name: string; role: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu-wrap" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <button className="user-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu">
        <span className="avatar small" aria-hidden="true">{name.split(" ").map((p) => p[0]).slice(0, 2).join("")}</span>
        <span className="user-text"><b>{name}</b><small>{role === "admin" ? "Administrator" : role === "manager" ? "Sales manager" : "Sales rep"}</small></span>
        <Icon name="down" />
      </button>
      {open && (
        <div className="menu" role="menu">
          <a role="menuitem" href="#/settings/profile" onClick={() => setOpen(false)}><Icon name="user" />Your profile</a>
          <button role="menuitem" onClick={onSignOut}><Icon name="logout" />Sign out</button>
        </div>
      )}
    </div>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const q = useAsync(() => api<{ unread: number; items: Notification[] }>("GET", "/notifications"), []);
  const unread = q.data?.unread ?? 0;
  return (
    <div className="menu-wrap" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <button className="btn ghost icon-only bell" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
        <Icon name="bell" />{unread > 0 && <span className="dot" aria-hidden="true">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="menu notif-menu">
          <div className="notif-head"><strong>Notifications</strong>{unread > 0 && <button className="btn ghost small" onClick={() => void api("POST", "/notifications/read", {})}>Mark all read</button>}</div>
          {!q.data?.items.length ? <p className="muted pad">Nothing yet. You will hear about deals assigned to you here.</p> : (
            <ul>
              {q.data.items.slice(0, 12).map((n) => (
                <li key={n.id} className={n.read ? "" : "unread"}>
                  <a href={n.link ? `#${n.link}` : "#/home"} onClick={() => { setOpen(false); if (!n.read) void api("POST", "/notifications/read", { id: n.id }); }}>
                    <span>{n.text}</span><small>{ago(n.createdAt)}</small>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

interface Hit { kind: "deal" | "company" | "contact" | "lead"; id: string; title: string; sub: string }
function GlobalSearch() {
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ for: string; hits: Hit[] } | null>(null);
  const [closed, setClosed] = useState(false);
  const hits = !closed && q.trim().length >= 2 && result?.for === q.trim() ? result.hits : null;
  const setHits = (v: null) => { if (v === null) setClosed(true); };
  const [active, setActive] = useState(0);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      void Promise.all([
        api<{ items: { id: string; name: string; companyName: string | null }[] }>("GET", "/deals", undefined, { q: text, pageSize: 5 }),
        api<{ items: { id: string; name: string; industry: string }[] }>("GET", "/companies", undefined, { q: text, pageSize: 5 }),
        api<{ items: { id: string; firstName: string; lastName: string; email: string }[] }>("GET", "/contacts", undefined, { q: text, pageSize: 5 }),
        api<{ items: { id: string; firstName: string; lastName: string; companyName: string }[] }>("GET", "/leads", undefined, { q: text, pageSize: 5 }),
      ]).then(([d, c, p, l]) => {
        if (!live) return;
        setActive(0);
        setResult({ for: text, hits: [
          ...d.items.map((x) => ({ kind: "deal" as const, id: x.id, title: x.name, sub: x.companyName ?? "Deal" })),
          ...c.items.map((x) => ({ kind: "company" as const, id: x.id, title: x.name, sub: x.industry || "Company" })),
          ...p.items.map((x) => ({ kind: "contact" as const, id: x.id, title: `${x.firstName} ${x.lastName}`, sub: x.email || "Contact" })),
          ...l.items.map((x) => ({ kind: "lead" as const, id: x.id, title: `${x.firstName} ${x.lastName}`, sub: `Lead · ${x.companyName}` })),
        ] });
      }).catch(() => undefined);
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const go = (h: Hit) => { setQ(""); setResult(null); navigate(`/${h.kind === "company" ? "companies" : `${h.kind}s`}/${h.id}`); };
  return (
    <div className="search" role="search">
      <Icon name="search" />
      <input type="search" placeholder="Search deals, companies, people…" aria-label="Search" value={q} onChange={(e) => { setQ(e.target.value); setClosed(false); }}
        role="combobox" aria-expanded={!!hits} aria-controls="search-results" aria-autocomplete="list"
        aria-activedescendant={hits?.[active] ? `hit-${active}` : undefined}
        onKeyDown={(e) => {
          if (!hits?.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(hits.length - 1, a + 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          if (e.key === "Enter") { e.preventDefault(); go(hits[active]!); }
          if (e.key === "Escape") setHits(null);
        }}
        onBlur={() => setTimeout(() => setHits(null), 150)} />
      {hits && (
        <ul className="search-results" id="search-results" role="listbox">
          {!hits.length && <li className="muted pad">No matches.</li>}
          {hits.map((h, i) => (
            <li key={`${h.kind}-${h.id}`} id={`hit-${i}`} role="option" aria-selected={i === active} className={i === active ? "active" : ""} onMouseDown={(e) => { e.preventDefault(); go(h); }}>
              <span className={`kind ${h.kind}`}>{h.kind}</span><b>{h.title}</b><small>{h.sub}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
