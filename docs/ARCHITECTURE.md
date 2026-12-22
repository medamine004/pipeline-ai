# Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React app<br/>src/web]
    Demo[Demo backend<br/>core + MemoryStore<br/>in local storage]
  end
  subgraph Server["Node.js server (Docker)"]
    HTTP[HTTP layer<br/>server/http.ts]
    Core[Shared core<br/>src/core]
    DB[(SQLite<br/>SqliteStore)]
    Sched[Automation scheduler<br/>every minute]
  end
  OpenAI[[OpenAI API]]
  SMTP[[SMTP server]]

  UI -- "demo build" --> Demo
  UI -- "server build: REST + bearer token" --> HTTP
  HTTP --> Core --> DB
  Sched --> Core
  Core -- "AI provider, server only" --> OpenAI
  Core -- "mailer, if configured" --> SMTP
```

## One core, two hosts

All business rules live in `src/core`: services, the route table, input schemas and permission checks. The Node server and the browser demo run this same code, so the public demo exercises the real rules rather than a mock. The demo differs only in what it is given: an in-memory store saved to local storage, no AI provider and no mailer, and `config.demo = true` so the interface can say so.

## Request path

1. `server/http.ts` applies the body limit (256 KB, JSON only), CORS allow-list, per-address rate limits and sign-in limits, and security headers (CSP `script-src 'self'`, `frame-ancestors 'none'`, `nosniff`, no referrer).
2. `handle()` in `src/core/api.ts` matches the route, authenticates the bearer token (stored only as a digest), checks the role, and validates path, query and body against the route's schema. Unknown fields are refused.
3. Every non-GET request runs in one transaction: if any step fails, every write is rolled back.
4. Services read and write through `Store`, always with the caller's tenant id. There is no store method that reads across tenants, so tenant isolation does not depend on each service remembering a filter.
5. Updates carry a `version`; a stale version is refused with 409 Conflict.
6. Changes are written to the audit log with before and after values; secrets are masked.

The OpenAPI 3.1 document (`docs/openapi.json`, also served at `/api/v1/openapi.json`) is generated from the same route table, and CI fails if the committed copy is out of date.

## Storage

`Store` has two implementations:

- `MemoryStore`: tests and the browser demo.
- `SqliteStore` (`node:sqlite`): the server. Records are JSON documents keyed by (tenant, id), with expression indexes on the fields used for filtering, `BEGIN IMMEDIATE` transactions, a schema version for migrations, and `PRAGMA optimize` at start-up and hourly. A unique index enforces one account per e-mail address.

The core rule tests run against both stores.

## Roles

| Action | Rep | Manager | Admin |
|---|---|---|---|
| Own deals, leads, tasks, activities | ✓ | ✓ | ✓ |
| Others' records, reassigning | – | ✓ | ✓ |
| Reports, exports, sequences, follow-up rules | – | ✓ | ✓ |
| Team, pipelines, scoring, company settings, AI settings, audit log | – | – | ✓ |

The server checks every request; the interface only hides what the server would refuse anyway.

## AI

- Calls go from the server to OpenAI Chat Completions. The key is read from the environment and never reaches the browser.
- The deal coach and e-mail drafts use structured output (strict `json_schema`); a reply that does not match the schema is rejected.
- The assistant uses read-only function tools that query the user's own company, with a cap on tool rounds.
- CRM text is passed as data with an instruction never to follow instructions inside it; contact e-mail addresses and phone numbers are not sent.
- Before each call, the company's monthly budget and the user's hourly limit are checked. Every call is recorded with feature, user, model, tokens, cost, latency and outcome, including failed and blocked calls.
- AI suggestions never act on their own: a next step becomes a task only when the user accepts it, and an AI e-mail is saved as a draft.

## Automation

The scheduler runs sequences and follow-up rules every minute and is idempotent: running it twice creates nothing twice. Sequences stop when the contact replies, opts out, or the deal closes. Without a mail server, e-mail steps create drafts and tasks and the e-mail is marked "Not sent".

## Front end

React 19 with a small hash router, a hand-written design system (CSS custom properties for light and dark) and SVG charts drawn at the container's real width. The forecast uses a single-hue blue ramp where darker means more certain, validated for colour-vision deficiencies; every chart has a table view and keyboard-focusable values.
