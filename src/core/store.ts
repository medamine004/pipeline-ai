// Storage interface. Every read and write names the tenant: rows are keyed by (tenant, id), so a record
// of another tenant cannot be read or changed even with its id. Only authentication may look across tenants.
import { AppError } from "./errors.ts";
import { TABLES } from "./types.ts";
import type { Doc, Table, TableMap } from "./types.ts";

export type Where = Record<string, string | number | boolean | null>;

export interface Store {
  get<T extends Table>(table: T, tenantId: string, id: string): TableMap[T] | undefined;
  find<T extends Table>(table: T, tenantId: string, where?: Where): TableMap[T][];
  /** Authentication (users by e-mail, sessions by token digest) and the scheduler (the list of tenants) only. */
  findAcrossTenants<T extends "users" | "sessions" | "tenants">(table: T, where: Where): TableMap[T][];
  insert<T extends Table>(table: T, doc: TableMap[T]): void;
  /** Writes a new version. Fails when the stored version is not `doc.version - 1` (someone else changed it). */
  update<T extends Table>(table: T, doc: TableMap[T]): void;
  remove(table: Table, tenantId: string, id: string): void;
  transaction<R>(fn: () => R): R;
}

const matches = (doc: object, where?: Where) =>
  !where || Object.entries(where).every(([k, v]) => ((doc as Record<string, unknown>)[k] ?? null) === v);

type Tables = Record<string, Record<string, Record<string, Doc>>>;

/** In-memory store: the browser demo (saved to localStorage) and tests. Values are copied in and out. */
export class MemoryStore implements Store {
  private data: Tables;
  private depth = 0;
  private readonly onCommit?: (snapshot: string) => void;
  constructor(snapshot?: string | null, onCommit?: (snapshot: string) => void) {
    this.data = Object.fromEntries(TABLES.map((t) => [t, {}]));
    if (snapshot) {
      try {
        const parsed = JSON.parse(snapshot) as Tables;
        for (const t of TABLES) if (parsed[t] && typeof parsed[t] === "object") this.data[t] = parsed[t];
      } catch {
        /* unreadable snapshot: start empty */
      }
    }
    if (onCommit) this.onCommit = onCommit;
  }
  private bucket(table: Table, tenantId: string, create = false) {
    const t = this.data[table]!;
    if (!t[tenantId] && create) t[tenantId] = {};
    return t[tenantId];
  }
  get<T extends Table>(table: T, tenantId: string, id: string) {
    const d = this.bucket(table, tenantId)?.[id];
    return d ? (structuredClone(d) as TableMap[T]) : undefined;
  }
  find<T extends Table>(table: T, tenantId: string, where?: Where) {
    return Object.values(this.bucket(table, tenantId) ?? {}).filter((d) => matches(d, where)).map((d) => structuredClone(d) as TableMap[T]);
  }
  findAcrossTenants<T extends "users" | "sessions" | "tenants">(table: T, where: Where) {
    return Object.values(this.data[table]!).flatMap((b) => Object.values(b)).filter((d) => matches(d, where)).map((d) => structuredClone(d) as TableMap[T]);
  }
  insert<T extends Table>(table: T, doc: TableMap[T]) {
    const b = this.bucket(table, doc.tenantId, true)!;
    if (b[doc.id]) throw new AppError("duplicate_id", "A record with this id already exists.", 409);
    b[doc.id] = structuredClone(doc);
    this.changed();
  }
  update<T extends Table>(table: T, doc: TableMap[T]) {
    const b = this.bucket(table, doc.tenantId);
    const cur = b?.[doc.id];
    if (!b || !cur) throw new AppError("not_found", "Record not found.", 404);
    if (cur.version !== doc.version - 1) throw new AppError("version_conflict", "This record was changed by someone else. Reload it and try again.", 409);
    b[doc.id] = structuredClone(doc);
    this.changed();
  }
  remove(table: Table, tenantId: string, id: string) {
    const b = this.bucket(table, tenantId);
    if (b) delete b[id];
    this.changed();
  }
  transaction<R>(fn: () => R): R {
    const before = this.depth === 0 ? structuredClone(this.data) : null;
    this.depth++;
    try {
      const r = fn();
      this.depth--;
      if (this.depth === 0) this.flush();
      return r;
    } catch (e) {
      this.depth--;
      if (before) this.data = before;
      throw e;
    }
  }
  private changed() { if (this.depth === 0) this.flush(); }
  private flush() { this.onCommit?.(JSON.stringify(this.data)); }
  /** For the demo's "reset" and tests. */
  snapshot(): string { return JSON.stringify(this.data); }
}
