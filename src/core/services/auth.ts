// Company accounts (tenants), users and sessions. Passwords are hashed by the injected Crypto (scrypt on
// the server); session tokens are stored only as digests. The tenant always comes from the session.
import { AppError, forbidden } from "../errors.ts";
import type { Ctx, Env } from "../context.ts";
import { audit, insert, patchDoc, requireRole } from "../context.ts";
import { DEFAULT_SCORING, seedTenantDefaults } from "../defaults.ts";
import type { PublicUser, Role, Session, Tenant, User } from "../types.ts";

const SESSION_HOURS = 12;
export const publicUser = ({ passwordHash: _h, ...u }: User): PublicUser => u;

function checkPassword(p: string) {
  if (p.length < 10) throw new AppError("weak_password", "Use at least 10 characters.", 400, "password");
}

function startSession(env: Env, user: User) {
  const token = env.crypto.newToken();
  const at = env.now().toISOString();
  const session: Session = {
    id: env.crypto.digest(token), tenantId: user.tenantId, userId: user.id, version: 1, createdAt: at, updatedAt: at,
    expiresAt: new Date(env.now().getTime() + SESSION_HOURS * 3_600_000).toISOString(),
  };
  env.store.insert("sessions", session);
  return token;
}

export function signup(env: Env, input: { company: string; currency: string; name: string; email: string; password: string }) {
  if (!env.config.allowSignup) throw forbidden("Sign-up is closed on this server. Ask an administrator for an account.");
  checkPassword(input.password);
  const email = input.email.toLowerCase();
  if (env.store.findAcrossTenants("users", { email }).length) throw new AppError("duplicate_email", "An account with this e-mail already exists.", 409, "email");
  return env.store.transaction(() => {
    const at = env.now().toISOString();
    const tenantId = env.newId("ten");
    const tenant: Tenant = {
      id: tenantId, tenantId, version: 1, createdAt: at, updatedAt: at, name: input.company, currency: input.currency,
      scoring: DEFAULT_SCORING, ai: { enabled: true, monthlyBudgetMicros: 20_000_000, perUserHourlyLimit: 30 },
    };
    env.store.insert("tenants", tenant);
    const user: User = {
      id: env.newId("usr"), tenantId, version: 1, createdAt: at, updatedAt: at, email, name: input.name, role: "admin",
      active: true, quotaMinor: 0, passwordHash: env.crypto.hashPassword(input.password),
    };
    env.store.insert("users", user);
    const ctx: Ctx = { ...env, tenant, user: publicUser(user) };
    seedTenantDefaults(ctx);
    audit(ctx, "create", "tenant", tenantId, `Created the company account ${tenant.name}`);
    return { token: startSession(env, user), user: publicUser(user), tenant };
  });
}

export function login(env: Env, email: string, password: string) {
  const user = env.store.findAcrossTenants("users", { email: email.trim().toLowerCase() })[0];
  // One message for unknown e-mail, wrong password and deactivated account: no account discovery.
  if (!user || !user.active || !env.crypto.verifyPassword(password, user.passwordHash)) {
    throw new AppError("invalid_credentials", "E-mail or password is incorrect.", 401);
  }
  const tenant = env.store.get("tenants", user.tenantId, user.tenantId)!;
  return env.store.transaction(() => {
    const token = startSession(env, user);
    audit({ ...env, tenant, user: publicUser(user) }, "login", "user", user.id, `${user.name} signed in`);
    return { token, user: publicUser(user), tenant };
  });
}

/** The context for a session token, or 401. */
export function resolve(env: Env, token: string): Ctx {
  const digest = env.crypto.digest(token);
  const session = env.store.findAcrossTenants("sessions", { id: digest })[0];
  const user = session && env.store.get("users", session.tenantId, session.userId);
  const tenant = session && env.store.get("tenants", session.tenantId, session.tenantId);
  if (!session || !user || !tenant || !user.active || session.expiresAt <= env.now().toISOString()) {
    if (session) env.store.remove("sessions", session.tenantId, session.id);
    throw new AppError("unauthorized", "Your session has ended. Sign in again.", 401);
  }
  return { ...env, tenant, user: publicUser(user) };
}

export function logout(env: Env, token: string) {
  const session = env.store.findAcrossTenants("sessions", { id: env.crypto.digest(token) })[0];
  if (session) env.store.remove("sessions", session.tenantId, session.id);
}

/** Any user changes their own password; the current one is required, and their other sessions end. */
export function changeOwnPassword(ctx: Ctx, token: string, current: string, next: string) {
  const user = ctx.store.get("users", ctx.tenant.id, ctx.user.id)!;
  if (!ctx.crypto.verifyPassword(current, user.passwordHash)) throw new AppError("invalid_credentials", "Your current password is incorrect.", 400, "currentPassword");
  if (next.length < 10) throw new AppError("weak_password", "Use at least 10 characters.", 400, "newPassword");
  patchDoc(ctx, "users", user, { passwordHash: ctx.crypto.hashPassword(next) });
  const keep = ctx.crypto.digest(token);
  for (const s of ctx.store.find("sessions", ctx.tenant.id, { userId: user.id })) if (s.id !== keep) ctx.store.remove("sessions", ctx.tenant.id, s.id);
  audit(ctx, "update", "user", user.id, `${user.name} changed their password`);
}

// ---- team -------------------------------------------------------------------------------------------

/** Everyone can see the team (to pick owners); only administrators change it. */
export const listUsers = (ctx: Ctx) => ctx.store.find("users", ctx.tenant.id).map(publicUser).sort((a, b) => a.name.localeCompare(b.name));

export function createUser(ctx: Ctx, input: { email: string; name: string; role: Role; password: string; quotaMinor?: number }) {
  requireRole(ctx, "admin");
  checkPassword(input.password);
  const email = input.email.toLowerCase();
  if (ctx.store.findAcrossTenants("users", { email }).length) throw new AppError("duplicate_email", "An account with this e-mail already exists.", 409, "email");
  const user = insert(ctx, "users", "usr", {
    email, name: input.name, role: input.role, active: true, quotaMinor: input.quotaMinor ?? 0, passwordHash: ctx.crypto.hashPassword(input.password),
  });
  audit(ctx, "create", "user", user.id, `Added ${user.name} as ${input.role}`);
  return publicUser(user);
}

export function updateUser(ctx: Ctx, id: string, patch: { name?: string; role?: Role; active?: boolean; quotaMinor?: number; password?: string }) {
  requireRole(ctx, "admin");
  const user = ctx.store.get("users", ctx.tenant.id, id);
  if (!user) throw new AppError("not_found", "User not found.", 404);
  if (patch.password !== undefined) checkPassword(patch.password);
  const next = { ...user, ...patch };
  if (id === ctx.user.id && (next.role !== "admin" || !next.active)) throw new AppError("self_lockout", "You cannot remove your own administrator access.", 409);
  const otherAdmins = ctx.store.find("users", ctx.tenant.id).filter((u) => u.id !== id && u.active && u.role === "admin").length;
  if (user.role === "admin" && user.active && (next.role !== "admin" || !next.active) && otherAdmins === 0) {
    throw new AppError("last_admin", "Keep at least one active administrator.", 409);
  }
  const { password, ...rest } = patch;
  const { doc, changes } = patchDoc(ctx, "users", user, { ...rest, ...(password ? { passwordHash: ctx.crypto.hashPassword(password) } : {}) });
  if (!doc.active || password || doc.role !== user.role) {
    for (const s of ctx.store.find("sessions", ctx.tenant.id, { userId: id })) ctx.store.remove("sessions", ctx.tenant.id, s.id);
  }
  if (changes.length) audit(ctx, "update", "user", id, `Updated ${doc.name}`, changes);
  return publicUser(doc);
}

export function updateTenant(ctx: Ctx, patch: Partial<Pick<Tenant, "name" | "currency" | "scoring" | "ai">>) {
  requireRole(ctx, "admin");
  const { doc, changes } = patchDoc(ctx, "tenants", ctx.tenant, patch);
  if (changes.length) audit(ctx, "settings", "tenant", doc.id, "Changed company settings", changes);
  return doc;
}
