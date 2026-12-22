// What every service call receives: the store, the clock, the signed-in user and tenant, and the
// optional integrations (OpenAI, e-mail). Plus helpers that write audit entries and notifications.
import { AppError, forbidden, notFound } from "./errors.ts";
import type { Store } from "./store.ts";
import type { AuditEntry, Doc, PublicUser, Role, Table, TableMap, Tenant } from "./types.ts";
import type { AiProvider } from "./ai/provider.ts";

export interface Crypto {
  hashPassword(password: string): string;
  verifyPassword(password: string, hash: string): boolean;
  newToken(): string;
  digest(token: string): string;
}

export interface Mailer {
  /** Human description shown in settings, e.g. "SMTP smtp.example.com". */
  readonly label: string;
  send(msg: { to: string; toName: string; subject: string; text: string; from: string }): Promise<void>;
}

export interface AiPrice { inputPerMTok: number; outputPerMTok: number }

export interface Env {
  store: Store;
  now(): Date;
  newId(prefix: string): string;
  crypto: Crypto;
  ai: AiProvider | null;
  mailer: Mailer | null;
  config: {
    allowSignup: boolean;
    /** Sender address for automated e-mail, required to send. */
    mailFrom: string;
    aiModel: string;
    /** US dollars per million tokens, per model. A model with no price is metered in tokens only. */
    aiPrices: Record<string, AiPrice>;
    demo: boolean;
  };
}

export interface Ctx extends Env { tenant: Tenant; user: PublicUser }

// ---- permissions ---------------------------------------------------------------------------------

export const ROLE_LABEL: Record<Role, string> = { admin: "Administrator", manager: "Sales manager", rep: "Sales rep" };
export const ROLE_SUMMARY: Record<Role, string> = {
  rep: "Works their own leads, deals and tasks; reads the rest of the team's CRM; uses the AI assistant.",
  manager: "Everything a rep does on any record, plus pipelines, templates, sequences, follow-up rules, reports and exports.",
  admin: "Everything, plus users, company settings, lead scoring, AI settings and budget, and the audit log.",
};

export const isManager = (ctx: Ctx) => ctx.user.role === "admin" || ctx.user.role === "manager";
export function requireRole(ctx: Ctx, ...roles: Role[]) {
  if (!roles.includes(ctx.user.role)) throw forbidden(`This needs the ${roles.map((r) => ROLE_LABEL[r]).join(" or ")} role.`);
}
/** Reps change only records they own; managers and administrators change any. */
export function requireOwnerOrManager(ctx: Ctx, doc: { ownerId: string }) {
  if (!isManager(ctx) && doc.ownerId !== ctx.user.id) throw forbidden("You can only change records you own. Ask a manager to reassign it.");
}
/** An owner must be an active user of the same tenant. Reps can only assign to themselves. */
export function checkOwner(ctx: Ctx, ownerId: string | undefined): string {
  const id = ownerId ?? ctx.user.id;
  const u = ctx.store.get("users", ctx.tenant.id, id);
  if (!u || !u.active) throw new AppError("invalid_owner", "Choose an active team member as owner.", 400, "ownerId");
  if (!isManager(ctx) && id !== ctx.user.id) throw forbidden("Only managers can assign records to someone else.");
  return id;
}

// ---- records -------------------------------------------------------------------------------------

export type Fields<T extends Table> = Omit<TableMap[T], keyof Doc>;

export function load<T extends Table>(ctx: Ctx, table: T, id: string, what?: string): TableMap[T] {
  const doc = ctx.store.get(table, ctx.tenant.id, id);
  if (!doc) throw notFound(what);
  return doc;
}

export function insert<T extends Table>(ctx: Ctx, table: T, prefix: string, fields: Fields<T>): TableMap[T] {
  const at = ctx.now().toISOString();
  const doc = { ...fields, id: ctx.newId(prefix), tenantId: ctx.tenant.id, version: 1, createdAt: at, updatedAt: at } as TableMap[T];
  ctx.store.insert(table, doc);
  return doc;
}

/**
 * Writes `patch` over `current`. With `expectedVersion`, refuses when the record changed since the
 * caller read it (another user's edit is never silently overwritten). Returns the new record and the changes.
 */
export function patchDoc<T extends Table>(ctx: Ctx, table: T, current: TableMap[T], patch: Partial<Fields<T>>, expectedVersion?: number) {
  if (expectedVersion !== undefined && expectedVersion !== current.version) {
    throw new AppError("version_conflict", "Someone else changed this record since you opened it. Reload it to see their changes.", 409);
  }
  const changes = diff(current, patch);
  const next = { ...current, ...patch, version: current.version + 1, updatedAt: ctx.now().toISOString() } as TableMap[T];
  if (changes.length) ctx.store.update(table, next);
  return { doc: changes.length ? next : current, changes };
}

export function diff(current: object, patch: object) {
  const cur = current as Record<string, unknown>;
  return Object.entries(patch)
    .filter(([k, v]) => v !== undefined && JSON.stringify(cur[k]) !== JSON.stringify(v))
    .map(([field, to]) => ({ field, from: field === "passwordHash" ? "•••" : cur[field], to: field === "passwordHash" ? "•••" : to }));
}

// ---- audit and notifications ------------------------------------------------------------------------

export function audit(ctx: Ctx, action: AuditEntry["action"], entity: string, entityId: string, summary: string, changes: AuditEntry["changes"] = []) {
  insert(ctx, "audit", "aud", { actorId: ctx.user.id, actorName: ctx.user.name, action, entity, entityId, summary, changes });
}

export function notify(ctx: Ctx, userId: string, kind: string, text: string, link: string) {
  if (userId === ctx.user.id) return; // nobody needs to be told about their own action
  insert(ctx, "notifications", "ntf", { userId, kind, text, link, read: false });
}

/** Today's date (YYYY-MM-DD, UTC) and date arithmetic used by tasks, rules and forecasts. */
export const today = (ctx: Pick<Env, "now">) => ctx.now().toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.floor((Date.parse(to) - Date.parse(from)) / 86_400_000);
