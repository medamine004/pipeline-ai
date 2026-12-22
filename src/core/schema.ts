// One definition per input: it validates requests at runtime and produces the JSON Schema used in the
// OpenAPI document, so documentation and validation cannot drift apart.
import { AppError } from "./errors.ts";

export interface Schema<T> {
  parse(value: unknown, path: string): T;
  json: Record<string, unknown>;
  optional: boolean;
}
export type Infer<S> = S extends Schema<infer T> ? T : never;

const fail = (path: string, message: string): never => {
  throw new AppError("invalid_input", `${path ? `${path}: ` : ""}${message}`, 400, path || undefined);
};
const make = <T>(json: Record<string, unknown>, parse: (v: unknown, path: string) => T): Schema<T> => ({ json, parse, optional: false });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{3,64}$/;

interface StringOpts { min?: number; max: number; pattern?: RegExp; format?: "email" | "date" | "uri"; trim?: boolean; description?: string }

export const s = {
  string(o: StringOpts): Schema<string> {
    return make({ type: "string", minLength: o.min ?? 0, maxLength: o.max, ...(o.format ? { format: o.format } : {}), ...(o.pattern ? { pattern: o.pattern.source } : {}), ...(o.description ? { description: o.description } : {}) }, (v, path) => {
      if (typeof v !== "string") return fail(path, "must be text.");
      const t = o.trim === false ? v : v.trim();
      if (t.length < (o.min ?? 0)) return fail(path, o.min === 1 ? "is required." : `at least ${o.min} characters.`);
      if (t.length > o.max) return fail(path, `at most ${o.max} characters.`);
      if (o.format === "email" && t && !EMAIL.test(t)) return fail(path, "must be a valid e-mail address.");
      if (o.format === "date" && t && (!DATE.test(t) || Number.isNaN(Date.parse(`${t}T00:00:00Z`)))) return fail(path, "must be a date (YYYY-MM-DD).");
      if (o.format === "uri" && t && !/^https?:\/\/[^\s]+$/.test(t)) return fail(path, "must be an http(s) address.");
      if (o.pattern && t && !o.pattern.test(t)) return fail(path, "has an invalid format.");
      return t;
    });
  },
  id(): Schema<string> {
    return make({ type: "string", pattern: ID.source }, (v, path) => (typeof v === "string" && ID.test(v) ? v : fail(path, "must be a valid id.")));
  },
  int(o: { min: number; max: number; description?: string }): Schema<number> {
    return make({ type: "integer", minimum: o.min, maximum: o.max, ...(o.description ? { description: o.description } : {}) }, (v, path) => {
      const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
      if (typeof n !== "number" || !Number.isInteger(n)) return fail(path, "must be a whole number.");
      if (n < o.min || n > o.max) return fail(path, `must be between ${o.min} and ${o.max}.`);
      return n;
    });
  },
  bool(): Schema<boolean> {
    return make({ type: "boolean" }, (v, path) => (v === true || v === "true" ? true : v === false || v === "false" ? false : fail(path, "must be true or false.")));
  },
  enum<const V extends string>(values: readonly V[]): Schema<V> {
    return make({ type: "string", enum: [...values] }, (v, path) => (values.includes(v as V) ? (v as V) : fail(path, `must be one of: ${values.join(", ")}.`)));
  },
  array<T>(item: Schema<T>, o: { min?: number; max: number }): Schema<T[]> {
    return make({ type: "array", items: item.json, minItems: o.min ?? 0, maxItems: o.max }, (v, path) => {
      if (!Array.isArray(v)) return fail(path, "must be a list.");
      if (v.length < (o.min ?? 0) || v.length > o.max) return fail(path, `must have ${o.min ?? 0}–${o.max} items.`);
      return v.map((x, i) => item.parse(x, `${path}[${i}]`));
    });
  },
  object<Shape extends Record<string, Schema<unknown>>>(shape: Shape): Schema<{ [K in keyof Shape as Shape[K]["optional"] extends true ? never : K]: Infer<Shape[K]> } & { [K in keyof Shape as Shape[K]["optional"] extends true ? K : never]?: Infer<Shape[K]> }> {
    const required = Object.entries(shape).filter(([, v]) => !v.optional).map(([k]) => k);
    const json = { type: "object", additionalProperties: false, properties: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.json])), ...(required.length ? { required } : {}) };
    return make(json, (v, path) => {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(path, "must be an object.");
      const input = v as Record<string, unknown>;
      for (const k of Object.keys(input)) if (!Object.hasOwn(shape, k)) fail(path ? `${path}.${k}` : k, "is not a known field.");
      const out: Record<string, unknown> = {};
      for (const [k, sch] of Object.entries(shape)) {
        const p = path ? `${path}.${k}` : k;
        if (input[k] === undefined) {
          if (!sch.optional) fail(p, "is required.");
          continue;
        }
        out[k] = sch.parse(input[k], p);
      }
      return out as never;
    });
  },
  optional<T>(inner: Schema<T>): Schema<T | undefined> & { optional: true } {
    return { json: inner.json, parse: (v, p) => (v === undefined ? undefined : inner.parse(v, p)), optional: true };
  },
  nullable<T>(inner: Schema<T>): Schema<T | null> {
    return make({ anyOf: [inner.json, { type: "null" }] }, (v, path) => (v === null || v === "" ? null : inner.parse(v, path)));
  },
};
