// SQLite storage (node:sqlite). One table per entity, keyed by (tenant_id, id): a query always names the
// tenant, and the primary key makes a record of another tenant unreachable by id. Records are JSON
// documents; the fields used for lookups have expression indexes so filters do not scan the table.
import { DatabaseSync } from "node:sqlite";
import { AppError } from "../src/core/errors.ts";
import type { Store, Where } from "../src/core/store.ts";
import { TABLES } from "../src/core/types.ts";
import type { Table, TableMap } from "../src/core/types.ts";

/** Fields filtered on by the services, per table. Each gets an index on (tenant_id, field). */
const INDEXED: Partial<Record<Table, string[]>> = {
  users: ["email"],
  companies: ["ownerId"],
  contacts: ["companyId", "email", "ownerId"],
  leads: ["email", "status", "ownerId", "grade"],
  deals: ["ownerId", "stageId", "status", "companyId", "pipelineId"],
  activities: ["dealId", "contactId", "leadId", "companyId", "userId"],
  tasks: ["ownerId", "status", "dealId", "leadId"],
  enrollments: ["contactId", "status", "dealId", "sequenceId"],
  emails: ["contactId", "dealId", "status", "createdBy"],
  rules: ["active"],
  rule_firings: ["ruleId", "targetId"],
  notifications: ["userId", "read"],
  audit: ["actorId", "entity"],
  ai_usage: ["userId"],
  ai_threads: ["userId"],
};
const FIELD = /^[A-Za-z][A-Za-z0-9]{0,40}$/;
const SCHEMA_VERSION = 1;

export class SqliteStore implements Store {
  readonly db: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    this.migrate();
    this.optimize();
  }

  /** Refreshes the query planner's statistics so filters use the indexes (SQLite's recommended PRAGMA optimize). */
  optimize() {
    this.db.exec("PRAGMA optimize=0x10002");
  }

  private migrate() {
    const v = (this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (v > SCHEMA_VERSION) throw new Error(`Database schema ${v} is newer than this server (${SCHEMA_VERSION}).`);
    if (v === SCHEMA_VERSION) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const t of TABLES) {
        this.db.exec(`CREATE TABLE IF NOT EXISTS ${t} (
          tenant_id TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL,
          data TEXT NOT NULL CHECK (json_valid(data)), PRIMARY KEY (tenant_id, id)) WITHOUT ROWID`);
        for (const f of INDEXED[t] ?? []) this.db.exec(`CREATE INDEX IF NOT EXISTS ${t}_${f} ON ${t} (tenant_id, json_extract(data, '$.${f}'))`);
      }
      // Lookups that happen before the tenant is known (sign-in, session check).
      this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email_global ON users (json_extract(data, '$.email'))");
      this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS sessions_id_global ON sessions (id)");
      this.db.exec("CREATE INDEX IF NOT EXISTS audit_created ON audit (tenant_id, created_at)");
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  private where(where: Where | undefined, params: (string | number | null)[]) {
    if (!where) return "";
    return Object.entries(where).map(([k, v]) => {
      if (!FIELD.test(k)) throw new Error(`Invalid filter field ${k}`);
      if (v === null) return ` AND json_extract(data, '$.${k}') IS NULL`;
      params.push(typeof v === "boolean" ? (v ? 1 : 0) : v);
      return ` AND json_extract(data, '$.${k}') = ?`;
    }).join("");
  }

  get<T extends Table>(table: T, tenantId: string, id: string): TableMap[T] | undefined {
    const row = this.db.prepare(`SELECT data FROM ${table} WHERE tenant_id = ? AND id = ?`).get(tenantId, id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as TableMap[T]) : undefined;
  }

  find<T extends Table>(table: T, tenantId: string, where?: Where): TableMap[T][] {
    const params: (string | number | null)[] = [tenantId];
    const sql = `SELECT data FROM ${table} WHERE tenant_id = ?${this.where(where, params)}`;
    return (this.db.prepare(sql).all(...params) as { data: string }[]).map((r) => JSON.parse(r.data) as TableMap[T]);
  }

  findAcrossTenants<T extends "users" | "sessions" | "tenants">(table: T, where: Where): TableMap[T][] {
    const params: (string | number | null)[] = [];
    let sql = `SELECT data FROM ${table} WHERE 1 = 1`;
    if (table === "sessions" && typeof where.id === "string" && Object.keys(where).length === 1) { sql += " AND id = ?"; params.push(where.id); }
    else sql += this.where(where, params);
    return (this.db.prepare(sql).all(...params) as { data: string }[]).map((r) => JSON.parse(r.data) as TableMap[T]);
  }

  insert<T extends Table>(table: T, doc: TableMap[T]): void {
    try {
      this.db.prepare(`INSERT INTO ${table} (tenant_id, id, version, created_at, data) VALUES (?, ?, ?, ?, ?)`).run(doc.tenantId, doc.id, doc.version, doc.createdAt, JSON.stringify(doc));
    } catch (e) {
      if (/UNIQUE|PRIMARY KEY/i.test(String((e as Error).message))) throw new AppError("duplicate_id", "A record with this id or e-mail already exists.", 409);
      throw e;
    }
  }

  update<T extends Table>(table: T, doc: TableMap[T]): void {
    const r = this.db.prepare(`UPDATE ${table} SET data = ?, version = ? WHERE tenant_id = ? AND id = ? AND version = ?`).run(JSON.stringify(doc), doc.version, doc.tenantId, doc.id, doc.version - 1);
    if (r.changes === 0) {
      if (!this.get(table, doc.tenantId, doc.id)) throw new AppError("not_found", "Record not found.", 404);
      throw new AppError("version_conflict", "This record was changed by someone else. Reload it and try again.", 409);
    }
  }

  remove(table: Table, tenantId: string, id: string): void {
    this.db.prepare(`DELETE FROM ${table} WHERE tenant_id = ? AND id = ?`).run(tenantId, id);
  }

  /** BEGIN IMMEDIATE takes the write lock up front, so two requests cannot interleave read-check-write. */
  transaction<R>(fn: () => R): R {
    if (this.depth > 0) { this.depth++; try { return fn(); } finally { this.depth--; } }
    this.db.exec("BEGIN IMMEDIATE");
    this.depth = 1;
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth = 0;
    }
  }

  /** Query plan of a filter, used by the tests to prove lookups hit an index. */
  explain(table: Table, where: Where): string {
    const params: (string | number | null)[] = ["t"];
    const sql = `EXPLAIN QUERY PLAN SELECT data FROM ${table} WHERE tenant_id = ?${this.where(where, params)}`;
    return (this.db.prepare(sql).all(...params) as { detail: string }[]).map((r) => r.detail).join("; ");
  }

  close() { this.db.close(); }
}
