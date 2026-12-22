// OpenAI Chat Completions over fetch. The API key stays on the server; the browser never sees it.
// Structured output uses response_format json_schema (strict); the assistant uses function tools.
import { AiError } from "../src/core/ai/provider.ts";
import type { AiMessage, AiProvider, AiRequest, AiResponse } from "../src/core/ai/provider.ts";

/** OpenAI strict mode requires every property to be listed as required and no extra keys. Optional fields become nullable. */
export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== "object") return schema;
  const o = { ...(schema as Record<string, unknown>) };
  for (const k of ["format", "pattern", "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "maxProperties"]) delete o[k];
  if (o.type === "object" && o.properties && typeof o.properties === "object") {
    const props = o.properties as Record<string, unknown>;
    const required = new Set((o.required as string[] | undefined) ?? []);
    o.properties = Object.fromEntries(Object.entries(props).map(([k, v]) => {
      const sv = strictSchema(v) as Record<string, unknown>;
      return [k, required.has(k) ? sv : { anyOf: [sv, { type: "null" }] }];
    }));
    o.required = Object.keys(props);
    o.additionalProperties = false;
  }
  if (o.items) o.items = strictSchema(o.items);
  if (o.anyOf) o.anyOf = (o.anyOf as unknown[]).map(strictSchema);
  return o;
}

/** Removes the nulls strict mode puts in for optional fields, so the app's own schema can validate. */
export function dropNulls(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(dropNulls);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, dropNulls(x)]));
  return v;
}

function toWire(m: AiMessage) {
  if (m.role === "assistant") {
    return { role: "assistant", content: m.content || null, ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: t.arguments } })) } : {}) };
  }
  if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  return { role: m.role, content: m.content };
}

export function openAiProvider(opts: { apiKey: string; baseUrl?: string; timeoutMs?: number; fetchImpl?: typeof fetch }): AiProvider {
  const base = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  return {
    name: base.includes("api.openai.com") ? "OpenAI" : `OpenAI-compatible (${new URL(base).host})`,
    async complete(req: AiRequest): Promise<AiResponse> {
      const body: Record<string, unknown> = { model: req.model, messages: req.messages.map(toWire), max_completion_tokens: req.maxOutputTokens };
      if (req.json) body.response_format = { type: "json_schema", json_schema: { name: req.json.name, strict: true, schema: strictSchema(req.json.schema) } };
      if (req.tools?.length) body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
      let res: Response;
      try {
        res = await doFetch(`${base}/chat/completions`, {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.apiKey}` }, body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
        });
      } catch (e) {
        if ((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") throw new AiError("timeout", "OpenAI request timed out.");
        throw new AiError("unavailable", `OpenAI not reachable: ${(e as Error).message}`);
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        if (res.status === 429) throw new AiError("rate_limited", `OpenAI 429: ${detail}`);
        if (res.status === 401 || res.status === 403) throw new AiError("auth", `OpenAI ${res.status}`);
        if (res.status >= 500) throw new AiError("unavailable", `OpenAI ${res.status}`);
        throw new AiError("bad_response", `OpenAI ${res.status}: ${detail}`);
      }
      const data = (await res.json()) as {
        model?: string;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
      };
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new AiError("bad_response", "OpenAI returned no message.");
      if (msg.refusal) throw new AiError("refused", msg.refusal);
      let content = msg.content ?? "";
      if (req.json && content) {
        try { content = JSON.stringify(dropNulls(JSON.parse(content))); } catch { /* left for the caller's validation to reject */ }
      }
      return {
        content,
        toolCalls: (msg.tool_calls ?? []).map((t) => ({ id: t.id, name: t.function.name, arguments: t.function.arguments })),
        usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
        model: data.model ?? req.model,
      };
    },
  };
}
