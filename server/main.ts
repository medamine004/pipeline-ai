// Production entry point. Configuration comes from environment variables (see README, "Configuration").
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AiPrice, Env } from "../src/core/context.ts";
import { runAutomation } from "../src/core/services/automation.ts";
import "../src/core/routes.ts";
import { newId, nodeCrypto } from "./crypto.ts";
import { createApp } from "./http.ts";
import { smtpMailer } from "./mailer.ts";
import { openAiProvider } from "./openai.ts";
import { SqliteStore } from "./sqliteStore.ts";

const e = process.env;
const dbPath = e.DATABASE_PATH ?? "data/pipeline-ai.db";
if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
const store = new SqliteStore(dbPath);

const model = e.OPENAI_MODEL ?? "gpt-5.4-mini";
const prices: Record<string, AiPrice> = {};
// Default price of the default model, as published by OpenAI on 2026-12-22. Override for other models or price changes.
if (model === "gpt-5.4-mini") prices[model] = { inputPerMTok: 0.75, outputPerMTok: 4.5 };
if (e.OPENAI_PRICE_INPUT && e.OPENAI_PRICE_OUTPUT) prices[model] = { inputPerMTok: Number(e.OPENAI_PRICE_INPUT), outputPerMTok: Number(e.OPENAI_PRICE_OUTPUT) };

const env: Env = {
  store,
  now: () => new Date(),
  newId,
  crypto: nodeCrypto,
  ai: e.OPENAI_API_KEY ? openAiProvider({ apiKey: e.OPENAI_API_KEY, ...(e.OPENAI_BASE_URL ? { baseUrl: e.OPENAI_BASE_URL } : {}) }) : null,
  mailer: e.SMTP_HOST ? smtpMailer({ host: e.SMTP_HOST, port: Number(e.SMTP_PORT ?? 587), secure: e.SMTP_SECURE === "true", ...(e.SMTP_USER ? { user: e.SMTP_USER } : {}), ...(e.SMTP_PASS ? { pass: e.SMTP_PASS } : {}) }) : null,
  config: { allowSignup: e.ALLOW_SIGNUP === "true", mailFrom: e.MAIL_FROM ?? "", aiModel: model, aiPrices: prices, demo: false },
};

const port = Number(e.PORT ?? 8080);
const server = createApp(env, {
  corsOrigins: (e.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  ...(e.STATIC_DIR !== "" ? { staticDir: e.STATIC_DIR ?? "dist" } : {}),
  trustProxy: e.TRUST_PROXY === "true",
});
server.listen(port, () => {
  console.log(`Pipeline AI listening on :${port} (database ${dbPath}; AI ${env.ai ? `${env.ai.name} ${model}` : "not configured"}; e-mail ${env.mailer?.label ?? "not configured"}; sign-up ${env.config.allowSignup ? "open" : "closed"})`);
});

let running = false;
const tick = async () => {
  if (running) return;
  running = true;
  try {
    const r = await runAutomation(env);
    if (r.tasks || r.emailsQueued || r.drafts || r.stopped) console.log("[automation]", JSON.stringify(r));
  } catch (err) {
    console.error("[automation]", err);
  } finally {
    running = false;
  }
};
const timer = setInterval(() => void tick(), Number(e.AUTOMATION_INTERVAL_MS ?? 60_000));
void tick();

// Keep the query planner's statistics fresh as data grows.
const optimizer = setInterval(() => store.optimize(), 3_600_000);

const stop = () => { clearInterval(timer); clearInterval(optimizer); server.close(() => { store.close(); process.exit(0); }); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
