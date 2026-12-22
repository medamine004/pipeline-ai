// OpenAPI 3.1 document generated from the route table, so the documentation cannot drift from the code.
import { allRoutes } from "./api.ts";
import "./routes.ts";

const ERROR = { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" }, field: { type: "string" } } } } };

export function openApiDocument(version = "1.0.0") {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of allRoutes()) {
    const op: Record<string, unknown> = {
      tags: [r.tag], summary: r.summary, operationId: `${r.method.toLowerCase()}${r.path.replace(/\{(\w+)\}/g, "By_$1").replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ""))}`,
      ...(r.auth === "public" ? { security: [] } : {}),
      ...(r.roles ? { description: `Roles: ${r.roles.join(", ")}.` } : {}),
    };
    const params: unknown[] = r.keys.map((k) => ({ name: k, in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{3,64}$" } }));
    const q = r.query?.json as { properties?: Record<string, unknown>; required?: string[] } | undefined;
    for (const [name, schema] of Object.entries(q?.properties ?? {})) params.push({ name, in: "query", required: q?.required?.includes(name) ?? false, schema });
    if (params.length) op.parameters = params;
    if (r.body) op.requestBody = { required: true, content: { "application/json": { schema: r.body.json } } };
    const ok = String(r.status ?? (r.method === "POST" ? 201 : 200));
    op.responses = {
      [ok]: r.csv ? { description: "CSV file", content: { "text/csv": { schema: { type: "string" } } } } : { description: "Success", content: { "application/json": { schema: { type: "object" } } } },
      400: { description: "Invalid input", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
      ...(r.auth === "user" ? { 401: { description: "Not signed in or session expired", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } } : {}),
      ...(r.roles ? { 403: { description: "Role not allowed", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } } : {}),
      ...(r.keys.length ? { 404: { description: "Not found in your company", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } } : {}),
      ...(r.method !== "GET" ? { 409: { description: "Conflict (stale version, duplicate, record in use)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } } : {}),
      ...(r.tag === "AI" || r.path === "/auth/login" ? { 429: { description: "Rate limit or AI budget reached", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } } : {}),
    };
    (paths[`/api/v1${r.path}`] ??= {})[r.method.toLowerCase()] = op;
  }
  return {
    openapi: "3.1.0",
    info: { title: "Pipeline AI API", version, description: "REST API of Pipeline AI, a multi-tenant sales CRM. Every record belongs to one company (tenant); a token only ever reaches its own company's data. Amounts are integers in minor units." },
    servers: [{ url: "/" }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Token from POST /api/v1/auth/login" } }, schemas: { Error: ERROR } },
    tags: [...new Set(allRoutes().map((r) => r.tag))].map((name) => ({ name })),
    paths,
  };
}
