// Public landing page: what the product does, what is real, and how it was built.
import { backend } from "../backend.ts";
import { BrandMark, Icon } from "../ui.tsx";
import type { IconName } from "../ui.tsx";

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: "board", title: "Pipelines you shape", text: "Custom stages and probabilities per pipeline. Drag deals across the board; moving to Lost asks for the reason, and every move is kept in the deal's history." },
  { icon: "chart", title: "Forecast you can defend", text: "Quarter forecast by month in closed, commit, best case and pipeline, against each rep's quota. Overrides are visible, not hidden in a spreadsheet." },
  { icon: "lead", title: "Lead scores with reasons", text: "Every point is explained: industry, size, seniority, source, recent engagement. Change the weights and every open lead is rescored." },
  { icon: "flow", title: "Sequences and follow-up rules", text: "Timed e-mail and task steps that stop on a reply, an opt-out or a closed deal. Rules create a task when a deal goes quiet, once." },
  { icon: "spark", title: "AI that shows its work", text: "A deal coach that cites evidence for each risk, AI e-mail drafts you review, and an assistant that reads the CRM through read-only tools." },
  { icon: "meter", title: "AI cost under control", text: "Every call metered in tokens, cost and latency. Monthly budget per company and an hourly limit per user, enforced before the model is called." },
  { icon: "shield", title: "Built for many companies", text: "Each company's data is isolated by design and by test. Roles for admins, managers and reps, enforced by the server, and an audit log of every change." },
  { icon: "table", title: "Open API", text: "A versioned REST API with an OpenAPI 3.1 document generated from the same route table the server runs, so docs cannot drift." },
];

export function Landing() {
  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="brand"><BrandMark /><span>Pipeline<em>AI</em></span></div>
        <nav aria-label="Site">
          <a href="#features">Features</a>
          <a href="#honest">What is real</a>
          <a href="https://github.com/medamine004/pipeline-ai" target="_blank" rel="noreferrer"><Icon name="github" />Source</a>
          <a className="btn primary" href="#/login">{backend.mode === "demo" ? "Open the demo" : "Sign in"}</a>
        </nav>
      </header>

      <section className="hero">
        <div className="hero-text">
          <p className="eyebrow">Sales CRM · AI assistant · Multi-tenant SaaS</p>
          <h1>Know which deals will close, <span>and why.</span></h1>
          <p className="lede">Pipeline AI is a sales command center for B2B teams: pipelines, forecasting, lead scoring and follow-up automation, with an AI coach that cites its evidence and a budget you set.</p>
          <div className="hero-cta">
            <a className="btn primary big" href="#/login">{backend.mode === "demo" ? "Try the live demo" : "Sign in"}<Icon name="right" /></a>
            <a className="btn big" href="https://github.com/medamine004/pipeline-ai" target="_blank" rel="noreferrer"><Icon name="github" />Read the code</a>
          </div>
          {backend.mode === "demo" && <p className="hero-note">The demo runs entirely in your browser with fictional companies. No sign-up, no tracking.</p>}
        </div>
        <figure className="hero-figure" aria-label="Illustration of the pipeline board and deal coach">
          <figcaption className="fig-note">Illustration</figcaption>
          <div className="mini-board" aria-hidden="true">
            {[["Discovery", 3, "25%"], ["Proposal", 2, "50%"], ["Negotiation", 2, "75%"]].map(([n, c, p]) => (
              <div key={n as string} className="mini-col">
                <div className="mini-head"><b>{n}</b><small>{p}</small></div>
                {Array.from({ length: c as number }, (_, i) => <div key={i} className="mini-card"><span /><span /></div>)}
              </div>
            ))}
          </div>
          <div className="mini-coach" aria-hidden="true">
            <div className="mini-coach-head"><Icon name="spark" />Deal coach</div>
            <p><b>At risk.</b> No reply since the proposal on 26 Oct.</p>
            <p className="mini-step">→ Call the COO to walk through pricing</p>
          </div>
        </figure>
      </section>

      <section id="features" className="features" aria-labelledby="f-title">
        <h2 id="f-title">Everything a sales team runs on, in one place</h2>
        <div className="feature-grid">
          {FEATURES.map((f) => (
            <article key={f.title} className="feature">
              <span className="feature-icon"><Icon name={f.icon} /></span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="honest" className="honest" aria-labelledby="h-title">
        <h2 id="h-title">What is real here</h2>
        <div className="honest-grid">
          <div>
            <h3><Icon name="check" />Working and tested</h3>
            <ul>
              <li>Every screen in the demo runs the same business logic and REST API as the Node.js server, in your browser.</li>
              <li>Server: Node.js, SQLite, scrypt passwords, rate limits, security headers, Docker image.</li>
              <li>Automated tests: unit, API and HTTP integration, tenant isolation, and browser tests with accessibility checks.</li>
            </ul>
          </div>
          <div>
            <h3><Icon name="info" />Not in the public demo</h3>
            <ul>
              <li>AI features need an OpenAI key on a server. The demo shows them as not connected rather than imitating answers.</li>
              <li>E-mail needs an SMTP server; without one, e-mails are marked "not sent", never "sent".</li>
              <li>All companies and people are fictional. No business uses this product today.</li>
            </ul>
          </div>
          <div>
            <h3><Icon name="user" />How it was built</h3>
            <p>Designed and directed by Med Amine Labaoui, who set the requirements and architecture and reviewed and tested the result. The code was written with an AI coding assistant (Claude).</p>
          </div>
        </div>
      </section>

      <footer className="landing-foot">
        <span>Pipeline AI · open-source portfolio project · MIT licence</span>
        <a href="https://medamine004.github.io/" target="_blank" rel="noreferrer">medamine004.github.io</a>
      </footer>
    </div>
  );
}
