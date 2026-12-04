import "server-only";

import { and, eq, lt, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import { permissions as permissionsTable, rolePermissions, roles, sessions, userAvatars, userRoles, users } from "@/db/schema";
import { hasPermission, type PermissionKey } from "@/lib/rbac/permissions";
import { initialsOf } from "./avatar";
import { activeSessionWhere, readSessionToken } from "./session";
import { SESSION_TOUCH_INTERVAL_SECONDS, hashSessionToken } from "./tokens";

/**
 * Data Access Layer for the signed-in user. Every page section, Server Action
 * and Route Handler that needs the user calls getCurrentUser() / requireUser()
 * itself: the proxy only does a quick cookie check and is not relied on.
 */

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  createdAt: Date;
  lastLoginAt: Date | null;
  sessionId: string;
  roles: { key: string; name: string }[];
  permissions: ReadonlySet<string>;
  avatarUpdatedAt: Date | null;
};

/** Looks up the session behind the cookie. Cached for the duration of one request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = await readSessionToken();
  if (!token) return null;

  const db = getDb();
  const [row] = await db
    .select({
      sessionId: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      id: users.id,
      email: users.email,
      name: users.name,
      createdAt: users.createdAt,
      lastLoginAt: users.lastLoginAt,
      avatarUpdatedAt: userAvatars.updatedAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(userAvatars, eq(userAvatars.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), activeSessionWhere(), eq(users.isActive, true)))
    .limit(1);
  if (!row) return null;

  const grants = await db
    .select({ roleKey: roles.key, roleName: roles.name, permissionKey: permissionsTable.key })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .leftJoin(permissionsTable, eq(permissionsTable.key, rolePermissions.permissionKey))
    .where(eq(userRoles.userId, row.id));

  const roleMap = new Map<string, string>();
  const perms = new Set<string>();
  for (const g of grants) {
    roleMap.set(g.roleKey, g.roleName);
    if (g.permissionKey) perms.add(g.permissionKey);
  }

  // Keep the idle timer running, but write at most every few minutes.
  if (Date.now() - row.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_SECONDS * 1000) {
    await db
      .update(sessions)
      .set({ lastSeenAt: sql`now()` })
      .where(and(eq(sessions.id, row.sessionId), lt(sessions.lastSeenAt, sql`now()`)));
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
    sessionId: row.sessionId,
    roles: [...roleMap].map(([key, name]) => ({ key, name })),
    permissions: perms,
    avatarUpdatedAt: row.avatarUpdatedAt,
  };
});

/** For pages: the signed-in user, or a redirect to the login page. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export function can(user: CurrentUser, permission: PermissionKey): boolean {
  return hasPermission(user.permissions, permission);
}

/** What client components may see about the user. No permissions list, no session id. */
export type UserView = {
  id: string;
  name: string;
  email: string;
  initials: string;
  roleNames: string[];
  avatarUrl: string | null;
  canManageSettings: boolean;
};

export function toUserView(user: CurrentUser): UserView {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    initials: initialsOf(user.name),
    roleNames: user.roles.map((r) => r.name),
    avatarUrl: avatarUrlFor(user.id, user.avatarUpdatedAt),
    canManageSettings: can(user, "settings.manage"),
  };
}

export function avatarUrlFor(userId: string, updatedAt: Date | null): string | null {
  return updatedAt ? `/api/avatars/${userId}?v=${updatedAt.getTime()}` : null;
}
