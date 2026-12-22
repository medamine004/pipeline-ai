# Pipeline AI

[![CI](https://github.com/medamine004/pipeline-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/medamine004/pipeline-ai/actions/workflows/ci.yml) · [Architecture diagram](docs/ARCHITECTURE.md)

A multi-tenant sales CRM for B2B teams: pipelines with custom stages, deals, leads with explainable scoring, tasks and activities, e-mail sequences and follow-up rules, a quarterly forecast against quota, reports and CSV exports, and AI features (deal coach, e-mail drafts and an assistant) that call OpenAI from the server, with metering and a monthly budget.

**[Live demo](https://medamine004.github.io/pipeline-ai/)** · [API reference (OpenAPI 3.1)](docs/openapi.json) · [Architecture](docs/ARCHITECTURE.md)

![Dashboard with KPIs, the quarter forecast against quota and won revenue by month](docs/screenshots/dashboard.png)

## About the demo

The live demo runs entirely in your browser with **fictional companies and people**. The same business logic that runs on the server runs in the page, and changes are kept in your browser's local storage. Pick one of four demo accounts on the sign-in page:

| Account | Role | What it shows |
|---|---|---|
| Nadia Haddad | Administrator | Everything, including team, AI settings, budget and the audit log |
| Marcus Lindqvist | Sales manager | The whole team's pipeline, reports, exports and sequences |
| Sofia Reyes | Sales rep | Edits only her own deals, leads and tasks |
| Owen Achebe | Administrator of a second company | Tenant isolation: none of the first company's data is visible |

**What the demo does not do:** a static page cannot hold an OpenAI key or an SMTP password safely, so in the demo **AI is shown as not connected and no AI output is imitated**, and **e-mails are never sent** (sending marks them "Not sent" and says why). Both work when you run the server with your own key and mail server.

## Features

- **CRM**: companies, contacts and leads, with search, owners, notes and a timeline of calls, meetings, e-mails, replies and notes.
- **Lead scoring**: a points model on fit (target industry and country, company size, decision-maker title, lead source) and engagement (activities in the last 30 days), shown with its reasons. Administrators change the weights; every open lead is rescored.
- **Lead conversion** into a company, a contact and optionally a deal, in one transaction that rolls back if any step fails.
- **Pipelines**: several pipelines with 3–12 custom stages and probabilities. Removing a stage that still holds deals requires choosing where they go.
- **Deals**: a drag-and-drop board (with a keyboard and touch "Move" menu), stage history, won and lost (lost requires a reason), forecast category overrides, and rule-based risk signals that are labelled "not AI".
- **Forecast**: the quarter by month in closed won, commit, best case and pipeline, against each rep's quota.
- **Tasks**: overdue, today, upcoming and done, linked to deals, contacts or leads.
- **E-mail and automation**: templates with merge fields, multi-step sequences (e-mail and task steps) that stop when the contact replies or opts out, and follow-up rules for stalled deals and uncontacted leads.
- **Reports**: win/loss and lost reasons, stage conversion, lead sources, activity by rep, and CSV exports with spreadsheet formula injection neutralised.
- **Team and permissions**: administrator, sales manager and sales rep roles, enforced by the server on every request.
- **Audit log** of sign-ins, changes (with before and after values), exports and settings, and in-app **notifications** when someone assigns you a company, lead, deal or task, or moves one of your deals.
- **AI** (server only):
  - *Deal coach*: health, risks with evidence and next steps as structured output; a suggestion becomes a task only when the user accepts it.
  - *AI e-mail drafts*: saved as drafts, never sent automatically.
  - *Assistant*: answers questions using read-only tools that only see the user's own company.
  - *Usage and cost*: every call is metered (tokens, cost, latency, outcome); a monthly company budget and a per-user hourly limit are checked before the model is called.

| | |
|---|---|
| ![Pipeline board](docs/screenshots/pipeline.png) | ![Deal page with stage path, signals and the AI coach](docs/screenshots/deal.png) |
| ![Reports in the dark theme](docs/screenshots/reports.png) | ![AI usage and cost](docs/screenshots/ai-usage.png) |

## Technology

- **Front end**: React 19, TypeScript, Vite. No UI or chart library: the design system and the SVG charts are written for this project. Light and dark themes, responsive down to phone size.
- **Back end**: Node.js 24 running TypeScript directly, `node:http`, `node:sqlite`, scrypt password hashing, Nodemailer for SMTP, OpenAI Chat Completions with strict JSON schema and function tools.
- **Quality**: Vitest and Testing Library, Playwright with axe-core, ESLint, GitHub Actions, Docker.

## Run it

Requirements: Node.js 24 or later.

```bash
npm ci
npm run dev          # the in-browser demo at http://localhost:5173
```

### With the server (real database, AI and e-mail)

```bash
VITE_BACKEND=server npx vite build     # the web app, talking to the API
ALLOW_SIGNUP=true npm run api          # API and web app on http://localhost:8080
```

Then create a company on the sign-in page. Or with Docker:

```bash
docker build -t pipeline-ai .
docker run -p 8080:8080 -v pipeline-data:/data -e ALLOW_SIGNUP=true -e OPENAI_API_KEY=... pipeline-ai
```

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `DATABASE_PATH` | `data/pipeline-ai.db` | SQLite file (`/data/pipeline-ai.db` in Docker) |
| `ALLOW_SIGNUP` | `false` | Allow new companies to sign up |
| `OPENAI_API_KEY` | – | Turns on the AI features. Never sent to the browser |
| `OPENAI_MODEL` | `gpt-5.4-mini` | Model used for AI features |
| `OPENAI_PRICE_INPUT`, `OPENAI_PRICE_OUTPUT` | price of the default model | USD per million tokens, used for cost monitoring. Check them against OpenAI's current price list; with an unknown model and no price, tokens are still counted but cost is shown as unknown |
| `OPENAI_BASE_URL` | OpenAI | For a compatible gateway |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | – | Turns on e-mail sending |
| `CORS_ORIGINS` | none | Comma-separated origins allowed to call the API from another site |
| `TRUST_PROXY` | `false` | Use `X-Forwarded-For` for rate limits behind a proxy |
| `STATIC_DIR` | `dist` | Built web app to serve; empty to serve the API only |
| `AUTOMATION_INTERVAL_MS` | `60000` | How often sequences and follow-up rules run |

## Tests

All numbers are from real runs on 22 December 2026.

| Check | Result |
|---|---|
| Vitest: business rules, API, SQLite, HTTP, OpenAI client, SMTP client, UI | **105 tests passed** in 8 files. Core rules run against both the in-memory and the SQLite store |
| Line coverage of `src/core` and `server` | 91.4% (statements 85.7%) |
| Playwright on desktop and phone | **11 passed**, 1 skipped by design (drag-and-drop is desktop only; the phone "Move" menu is covered by the UI tests) |
| axe-core (WCAG 2.1 A and AA) | No violations on 23 screens, a dialog, the landing and sign-in pages, in light and dark |
| `npm audit` | 0 known vulnerabilities |
| ESLint and `tsc` | Clean |

Things the tests prove include: another company's records answer 404 and never appear in lists, search, dashboards or exports; reps are refused administrator and manager actions; a stale edit is refused with 409; a lead conversion that fails half-way leaves nothing behind; AI calls over budget are blocked before the model is called; model output that does not match the schema is rejected and still metered; CRM text sent to the model is wrapped as data; and e-mail is never reported as sent without a mail server.

The OpenAI client is tested against a local fake of the OpenAI API, and the SMTP client against a local fake SMTP server. **No call to the real OpenAI API and no real e-mail delivery has been made**: no key or mail account was used while building it.

CI (GitHub Actions) runs lint, types, all tests, the dependency audit, an OpenAPI drift check, the build, the browser tests, and a Docker job that builds the image, starts the container, signs up over HTTP and checks the data survives a restart. The demo is deployed to GitHub Pages only when everything passes.

## Limits

- Not used by any real company, and not load-tested beyond the tests above. SQLite suits a single server; a large deployment would need PostgreSQL behind the same `Store` interface.
- No inbound e-mail: replies are logged by hand ("Reply" activity). No calendar or e-mail account sync.
- One currency per company; no exchange rates.
- Password sign-in only: no SSO, no two-factor authentication, no password-reset e-mail.
- The browser demo stores demo passwords unhashed in local storage; the server uses salted scrypt.

## How this was built

Pipeline AI was designed and directed by **Med Amine Labaoui**, who set the requirements, made the product and architecture decisions, and supervised testing and review. **The code was written by an AI coding assistant (Claude, by Anthropic)** working under that direction. Commits are co-authored accordingly.

## License

MIT
