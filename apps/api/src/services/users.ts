import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { and, asc, eq, sql } from "drizzle-orm";
import type { CreateUserPayload, ManagedUser, UpdateUserPayload, UserAdminData, UserMembershipInput } from "@opshub/contracts";
import { recordAudit } from "../audit/audit.js";
import type { Database, Tx } from "../db/scoped.js";
import * as s from "../db/schema/index.js";
import { getActiveRelease, parseStoredConfig } from "../repositories/releases.js";
import { revokeAllRefreshTokens } from "../security/refresh.js";
import { AppError, badRequest, conflict, notFound } from "../utils/errors.js";

export const hashPassword = (password: string) => bcrypt.hash(password, 10);

interface Actor {
  userId: string;
  requestId: string;
}

const enterSite = (tx: Tx, siteId: string) => tx.execute(sql`select set_config('app.current_site_id', ${siteId}, true)`);

/** Every account with its site roles, plus the roles each site offers. Platform administrators only. */
export async function listUsers(db: Database, adminId: string): Promise<UserAdminData> {
  return db.withUser(adminId, async (tx) => {
    const users = await tx
      .select({ id: s.users.id, email: s.users.email, displayName: s.users.displayName, isPlatformAdmin: s.users.isPlatformAdmin, isActive: s.users.isActive })
      .from(s.users)
      .orderBy(asc(s.users.displayName));
    const memberships = await tx
      .select({ userId: s.userSiteRoles.userId, siteId: s.userSiteRoles.siteId, role: s.roles.key })
      .from(s.userSiteRoles)
      .innerJoin(s.roles, eq(s.roles.id, s.userSiteRoles.roleId));
    const siteRows = await tx.select({ id: s.sites.id, name: s.sites.name }).from(s.sites).where(eq(s.sites.isSystem, false)).orderBy(asc(s.sites.name));

    const sites: UserAdminData["sites"] = [];
    for (const site of siteRows) {
      await enterSite(tx, site.id);
      const active = await getActiveRelease(tx, site.id);
      if (active) sites.push({ ...site, roles: parseStoredConfig(active.configuration).roles.map((r) => ({ id: r.id, name: r.name })) });
    }
    const out: ManagedUser[] = users.map((u) => ({ ...u, memberships: memberships.filter((m) => m.userId === u.id).map((m) => ({ siteId: m.siteId, role: m.role })) }));
    return { users: out, sites };
  });
}

/** Replaces a user's site roles. Each role must exist in that site's ACTIVE configuration. */
async function setMemberships(tx: Tx, userId: string, memberships: UserMembershipInput[]): Promise<void> {
  const siteRows = await tx.select({ id: s.sites.id }).from(s.sites).where(eq(s.sites.isSystem, false));
  const roleId = new Map((await tx.select().from(s.roles)).map((r) => [r.key, r.id]));
  const wanted = new Map(memberships.map((m) => [m.siteId, m.role]));
  if (wanted.size !== memberships.length) throw badRequest("Each site can be listed only once");
  for (const siteId of wanted.keys()) if (!siteRows.some((r) => r.id === siteId)) throw notFound("Site not found");

  for (const { id: siteId } of siteRows) {
    await enterSite(tx, siteId);
    await tx.delete(s.userSiteRoles).where(and(eq(s.userSiteRoles.userId, userId), eq(s.userSiteRoles.siteId, siteId)));
    const role = wanted.get(siteId);
    if (!role) continue;
    const active = await getActiveRelease(tx, siteId);
    const known = active && parseStoredConfig(active.configuration).roles.some((r) => r.id === role);
    if (!known || !roleId.has(role)) throw new AppError(422, "unknown_role", `That site has no role "${role}"`);
    await tx.insert(s.userSiteRoles).values({ userId, siteId, roleId: roleId.get(role)! });
  }
}

export async function createUser(db: Database, actor: Actor, input: CreateUserPayload): Promise<{ id: string }> {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  const id = randomUUID();
  return db.withUser(actor.userId, async (tx) => {
    // Lists only the columns the application role may insert (never is_platform_admin).
    const inserted = await tx.execute(
      sql`insert into users (id, email, display_name, password_hash) values (${id}, ${email}, ${input.displayName}, ${passwordHash}) on conflict (email) do nothing returning id`,
    );
    if (inserted.rows.length === 0) throw conflict("duplicate_email", "A user with that email already exists");
    await setMemberships(tx, id, input.memberships);
    await tx.execute(sql`select set_config('app.current_site_id', '', true)`);
    await recordAudit(tx, { siteId: null, actorId: actor.userId, action: "user.created", entityType: "user", entityId: id, metadata: { sites: input.memberships.length }, requestId: actor.requestId });
    return { id };
  });
}

export async function updateUser(db: Database, actor: Actor, userId: string, input: UpdateUserPayload): Promise<{ id: string }> {
  const passwordHash = input.password ? await hashPassword(input.password) : undefined;
  return db.withUser(actor.userId, async (tx) => {
    const [user] = await tx.select().from(s.users).where(eq(s.users.id, userId));
    if (!user) throw notFound("User not found");
    if (input.isActive === false && userId === actor.userId) throw conflict("cannot_deactivate_self", "You cannot deactivate your own account");
    if (input.memberships && user.isPlatformAdmin) throw conflict("platform_admin", "Platform administrators already have access to every site");

    // A new password or deactivation signs the account out everywhere.
    const signOut = passwordHash !== undefined || input.isActive === false;
    await tx
      .update(s.users)
      .set({
        displayName: input.displayName ?? user.displayName,
        isActive: input.isActive ?? user.isActive,
        ...(passwordHash ? { passwordHash } : {}),
        tokenVersion: signOut ? user.tokenVersion + 1 : user.tokenVersion,
        updatedAt: new Date(),
      })
      .where(eq(s.users.id, userId));
    if (signOut) await revokeAllRefreshTokens(tx, userId);
    if (input.memberships) await setMemberships(tx, userId, input.memberships);
    await tx.execute(sql`select set_config('app.current_site_id', '', true)`);
    const changed = Object.keys(input).filter((k) => input[k as keyof UpdateUserPayload] !== undefined);
    await recordAudit(tx, { siteId: null, actorId: actor.userId, action: "user.updated", entityType: "user", entityId: userId, metadata: { changed }, requestId: actor.requestId });
    return { id: userId };
  });
}
