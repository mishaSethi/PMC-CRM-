import "server-only";

import { and, asc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Database } from "@/db/client";
import {
  rolePermissions,
  roles,
  teamMembers,
  teams,
  userCredentials,
  userRoles,
  userXelionAccounts,
  users,
} from "@/db/schema";
import { SUPER_ADMIN_ROLE_KEY } from "./rules";

/**
 * Reads for Settings › Users & access. Uncached: these pages are used by a
 * few administrators and must always show the current state after a change.
 * Callers check permissions first.
 */

type Reader = Pick<Database, "select">;

export const isUuid = (v: unknown): v is string => z.uuid().safeParse(v).success;

// ---------------------------------------------------------------- users

export type AccountRow = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  passwordChangedAt: Date | null;
  /** Locked after too many wrong passwords, and the lock has not run out yet. */
  isLocked: boolean;
  roles: { id: string; key: string; name: string }[];
  teams: { id: string; name: string; memberRole: "manager" | "member" }[];
  xelion: { ref: string; displayName: string | null }[];
};

async function readAccounts(where?: SQL): Promise<AccountRow[]> {
  const db = getDb();
  const base = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
      passwordChangedAt: userCredentials.passwordChangedAt,
      isLocked: sql<boolean>`coalesce(${userCredentials.lockedUntil} > now(), false)`,
    })
    .from(users)
    .leftJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(where)
    .orderBy(asc(sql`lower(${users.name})`));
  if (base.length === 0) return [];

  const ids = base.map((u) => u.id);
  const [roleRows, teamRows, xelionRows] = await Promise.all([
    db
      .select({ userId: userRoles.userId, id: roles.id, key: roles.key, name: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(inArray(userRoles.userId, ids))
      .orderBy(asc(roles.name)),
    db
      .select({ userId: teamMembers.userId, id: teams.id, name: teams.name, memberRole: teamMembers.memberRole })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(inArray(teamMembers.userId, ids))
      .orderBy(asc(teams.name)),
    db
      .select({ userId: userXelionAccounts.userId, ref: userXelionAccounts.xelionUserRef, displayName: userXelionAccounts.displayName })
      .from(userXelionAccounts)
      .where(inArray(userXelionAccounts.userId, ids))
      .orderBy(asc(userXelionAccounts.xelionUserRef)),
  ]);

  const group = <T extends { userId: string }>(rows: T[]) => {
    const map = new Map<string, Omit<T, "userId">[]>();
    for (const { userId, ...rest } of rows) map.set(userId, [...(map.get(userId) ?? []), rest]);
    return map;
  };
  const r = group(roleRows);
  const t = group(teamRows);
  const x = group(xelionRows);
  return base.map((u) => ({ ...u, roles: r.get(u.id) ?? [], teams: t.get(u.id) ?? [], xelion: x.get(u.id) ?? [] }));
}

export function listAccounts(): Promise<AccountRow[]> {
  return readAccounts();
}

export async function getAccount(id: string): Promise<AccountRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await readAccounts(eq(users.id, id));
  return row ?? null;
}

/** Active users, for "add member" pickers. */
export function listActiveUsers(): Promise<{ id: string; name: string; email: string }[]> {
  return getDb()
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(asc(sql`lower(${users.name})`));
}

/** Every permission a user holds through their roles. */
export async function permissionsOfUser(db: Reader, userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ key: rolePermissions.permissionKey })
    .from(userRoles)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .where(eq(userRoles.userId, userId));
  return new Set(rows.map((r) => r.key));
}

export async function roleKeysOfUser(db: Reader, userId: string): Promise<string[]> {
  const rows = await db
    .select({ key: roles.key })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, userId));
  return rows.map((r) => r.key);
}

/** Active Super Admins other than `exceptUserId`. There must always be at least one. */
export async function otherActiveSuperAdmins(db: Reader, exceptUserId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${users.id})::int` })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(roles.key, SUPER_ADMIN_ROLE_KEY), eq(users.isActive, true), ne(users.id, exceptUserId)));
  return row?.n ?? 0;
}

// ---------------------------------------------------------------- roles

export type RoleRow = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  users: { id: string; name: string; isActive: boolean }[];
};

async function readRoles(where?: SQL): Promise<RoleRow[]> {
  const db = getDb();
  const base = await db
    .select({ id: roles.id, key: roles.key, name: roles.name, description: roles.description, isSystem: roles.isSystem })
    .from(roles)
    .where(where)
    .orderBy(sql`${roles.isSystem} desc`, asc(roles.createdAt), asc(roles.name));
  if (base.length === 0) return [];
  const ids = base.map((r) => r.id);
  const [perms, members] = await Promise.all([
    db.select({ roleId: rolePermissions.roleId, key: rolePermissions.permissionKey }).from(rolePermissions).where(inArray(rolePermissions.roleId, ids)),
    db
      .select({ roleId: userRoles.roleId, id: users.id, name: users.name, isActive: users.isActive })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(inArray(userRoles.roleId, ids))
      .orderBy(asc(sql`lower(${users.name})`)),
  ]);
  return base.map((r) => ({
    ...r,
    permissions: perms.filter((p) => p.roleId === r.id).map((p) => p.key),
    users: members.filter((m) => m.roleId === r.id).map((m) => ({ id: m.id, name: m.name, isActive: m.isActive })),
  }));
}

/** Built-in roles first (in the order they were created: Super Admin, Admin, Manager, Agent), then custom roles. */
export function listRoles(): Promise<RoleRow[]> {
  return readRoles();
}

export async function getRole(id: string): Promise<RoleRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await readRoles(eq(roles.id, id));
  return row ?? null;
}

// ---------------------------------------------------------------- teams

export type TeamRow = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  members: { userId: string; name: string; email: string; isActive: boolean; memberRole: "manager" | "member" }[];
};

async function readTeams(where?: SQL): Promise<TeamRow[]> {
  const db = getDb();
  const base = await db
    .select({ id: teams.id, name: teams.name, description: teams.description, isActive: teams.isActive })
    .from(teams)
    .where(where)
    .orderBy(sql`${teams.isActive} desc`, asc(sql`lower(${teams.name})`));
  if (base.length === 0) return [];
  const members = await db
    .select({
      teamId: teamMembers.teamId,
      userId: users.id,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
      memberRole: teamMembers.memberRole,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(inArray(teamMembers.teamId, base.map((t) => t.id)))
    .orderBy(sql`${teamMembers.memberRole} = 'manager' desc`, asc(sql`lower(${users.name})`));
  return base.map((t) => ({
    ...t,
    members: members
      .filter((m) => m.teamId === t.id)
      .map((m) => ({ userId: m.userId, name: m.name, email: m.email, isActive: m.isActive, memberRole: m.memberRole })),
  }));
}

export function listTeams(): Promise<TeamRow[]> {
  return readTeams();
}

export async function getTeam(id: string): Promise<TeamRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await readTeams(eq(teams.id, id));
  return row ?? null;
}
