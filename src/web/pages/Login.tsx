// Sign in (and, when the server allows it, sign up). The demo lists its fictional accounts.
import { useState } from "react";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "../../core/demo/seed.ts";
import { backend } from "../backend.ts";
import { useSession } from "../session.tsx";
import { BrandMark, Field, Icon, fieldError, useAction } from "../ui.tsx";

export function Login() {
  const { signIn, signUp, meta } = useSession();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [up, setUp] = useState({ company: "", currency: "USD", name: "" });
  const a = useAction();
  const demo = backend.mode === "demo";
  const go = (e?: string, p?: string) => a.run(() => (mode === "up" ? signUp({ ...up, email, password }) : signIn(e ?? email, p ?? password)));
  return (
    <div className="auth">
      <div className="auth-card">
        <a className="brand" href="#/"><BrandMark /><span>Pipeline<em>AI</em></span></a>
        <h1>{mode === "up" ? "Create your company account" : "Sign in"}</h1>
        {demo && mode === "in" && (
          <div className="demo-accounts">
            <p>Choose a fictional account. Each role sees and can do different things.</p>
            <ul>
              {DEMO_ACCOUNTS.map((acc) => (
                <li key={acc.email}>
                  <button className="account" disabled={a.busy} onClick={() => void go(acc.email, DEMO_PASSWORD)}>
                    <span className={`role-dot ${acc.role}`} aria-hidden="true" />
                    <span className="account-text"><span className="sr-only">Use the</span>{" "}<b>{acc.name}</b>{" "}<span className="sr-only">account ({acc.role === "admin" ? "administrator" : acc.role === "manager" ? "sales manager" : "sales rep"}),</span>{" "}<small>{acc.company} · {acc.note}</small></span>
                    <Icon name="right" />
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted small">Or sign in below with any of these e-mails and the password <code>{DEMO_PASSWORD}</code>.</p>
          </div>
        )}
        <form className="form-grid one" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          {mode === "up" && <>
            <Field label="Company name" error={fieldError(a.error, "company")}>{(id, d) => <input id={id} aria-describedby={d} required value={up.company} onChange={(e) => setUp({ ...up, company: e.target.value })} />}</Field>
            <Field label="Currency">{(id) => <select id={id} value={up.currency} onChange={(e) => setUp({ ...up, currency: e.target.value })}>{["USD", "EUR", "GBP", "CAD", "AED", "SAR", "TND"].map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <Field label="Your name" error={fieldError(a.error, "name")}>{(id, d) => <input id={id} aria-describedby={d} required autoComplete="name" value={up.name} onChange={(e) => setUp({ ...up, name: e.target.value })} />}</Field>
          </>}
          <Field label="E-mail" error={fieldError(a.error, "email")}>{(id, d) => <input id={id} aria-describedby={d} type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Field label="Password" hint={mode === "up" ? "At least 10 characters." : undefined} error={fieldError(a.error, "password")}>{(id, d) => <input id={id} aria-describedby={d} type="password" required autoComplete={mode === "up" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
          {a.error && !a.error.field && <p className="form-error" role="alert"><Icon name="alert" />{a.error.message}</p>}
          <button className="btn primary big" disabled={a.busy}>{a.busy ? "Please wait…" : mode === "up" ? "Create account" : "Sign in"}</button>
        </form>
        {meta?.signup && <p className="muted center">{mode === "in" ? <>New here? <button className="link" onClick={() => setMode("up")}>Create a company account</button></> : <>Have an account? <button className="link" onClick={() => setMode("in")}>Sign in</button></>}</p>}
        <p className="muted center small"><a href="#/">Back to the product page</a></p>
      </div>
    </div>
  );
}
