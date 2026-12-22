// The model behind the AI features. The server uses OpenAI (server/openai.ts) with a key that never
// leaves the server; tests use a local stand-in; the public browser demo has none and says so.

export interface AiToolCall { id: string; name: string; arguments: string }
export type AiMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AiToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface AiTool { name: string; description: string; parameters: Record<string, unknown> }

export interface AiRequest {
  model: string;
  messages: AiMessage[];
  tools?: AiTool[];
  /** Ask for JSON that matches this schema (structured output). */
  json?: { name: string; schema: Record<string, unknown> };
  maxOutputTokens: number;
}

export interface AiResponse {
  content: string;
  toolCalls: AiToolCall[];
  usage: { inputTokens: number; outputTokens: number };
  model: string;
}

export type AiFailure = "rate_limited" | "auth" | "unavailable" | "bad_response" | "timeout" | "refused";

export class AiError extends Error {
  readonly kind: AiFailure;
  constructor(kind: AiFailure, message: string) {
    super(message);
    this.name = "AiError";
    this.kind = kind;
  }
}

export interface AiProvider {
  /** Shown in settings, e.g. "OpenAI". */
  readonly name: string;
  complete(req: AiRequest): Promise<AiResponse>;
}
