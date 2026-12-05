"use server";

import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { rolePermissions, roles, sessions, userCredentials, userRoles, users } from "@/db/schema";
import { can, getCurrentUser, type CurrentUser } from "@/lib/auth/dal";
import { hashPassword } from "@/lib/auth/password";
import { passwordContainsPersonalInfo, passwordSchema } from "@/lib/auth/password-rules";
import { getRequestMeta } from "@/lib/auth/session";
import { fieldErrorsOf, type FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { DIRECTORY_CACHE_TAG } from "@/modules/xelion-directory/service";
import { SUPER_ADMIN_ROLE_KEY, accountHref, holdsAll } from "./rules";
import { isUuid, otherActiveSuperAdmins, permissionsOfUser, roleKeysOfUser } from "./service";

/**
 * Settings › Users: create users, change their details and role, set a new
 * password, unlock, deactivate and reactivate. Users are never deleted, so
 * their calls, leads and audit history keep showing who did what.
 */

const NOT_ALLOWED: FormState = { error: "You do not have permission to manage users." };
const TOO_POWERFUL = "This user has access you do not have, so only a Super Admin can change them.";

async function userManager(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user && can(user, "users.manage") ? user : null;
}

const details = z.object({
  name: z.string().trim().min(2, "Enter their full name").max(100, "Use at most 100 characters"),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  roleId: z.uuid("Choose a role"),
});

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The role, if it exists and the actor may hand it out (they hold all its permissions). */
async function assignableRole(db: Db, actor: CurrentUser, roleId: string) {
  const [role] = await db.select({ id: roles.id, key: roles.key, name: roles.name }).from(roles).where(eq(roles.id, roleId));
  if (!role) return { error: "Choose a role" } as const;
  const perms = await db.select({ key: rolePermissions.permissionKey }).from(rolePermissions).where(eq(rolePermissions.roleId, roleId));
  if (!holdsAll(actor.permissions, perms.map((p) => p.key))) {
    return { error: "You cannot give a role with access you do not have yourself" } as const;
  }
  return { role } as const;
}

async function emailTaken(db: Db, email: string, exceptId?: string): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(exceptId ? and(eq(sql`lower(${users.email})`, email), ne(users.id, exceptId)) : eq(sql`lower(${users.email})`, email))
    .limit(1);
  return Boolean(row);
}

/** The target user, if the actor may change them (the actor holds every permission the target has). */
async function manageableTarget(db: Db, actor: CurrentUser, id: unknown) {
  if (!isUuid(id)) return { error: "That user does not exist." } as const;
  const [target] = await db.select({ id: users.id, name: users.name, email: users.email, isActive: users.isActive }).from(users).where(eq(users.id, id));
  if (!target) return { error: "That user does not exist." } as const;
  if (!holdsAll(actor.permissions, await permissionsOfUser(db, id))) return { error: TOO_POWERFUL } as const;
  return { target } as const;
}

async function revokeAllSessions(tx: Tx, userId: string) {
  await tx.update(sessions).set({ revokedAt: sql`now()` }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

function changed() {
  // The Xelion staff list on User management shows linked users' names (cached for a few minutes).
  updateTag(DIRECTORY_CACHE_TAG);
  refresh();
}

/** Adds a user with a temporary password the administrator hands to them. */
export async function createAccountAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await userManager();
  if (!actor) return NOT_ALLOWED;

  const parsed = details.extend({ password: passwordSchema }).safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    roleId: formData.get("roleId"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { name, email, roleId, password } = parsed.data;
  if (passwordContainsPersonalInfo(password, email, name)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { password: "Do not include their name or email in the password" } };
  }

  const db = getDb();
  const assignable = await assignableRole(db, actor, roleId);
  if ("error" in assignable) return { error: "Please correct the highlighted fields.", fieldErrors: { roleId: assignable.error } };
  if (await emailTaken(db, email)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { email: "A user with this email address already exists" } };
  }

  const passwordHash = await hashPassword(password);
  const meta = await getRequestMeta();
  const id = await db.transaction(async (tx) => {
    const [user] = await tx.insert(users).values({ name, email }).returning({ id: users.id });
    await tx.insert(userCredentials).values({ userId: user.id, passwordHash });
    await tx.insert(userRoles).values({ userId: user.id, roleId });
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "user.created",
      entityType: "user",
      entityId: user.id,
      after: { name, email, role: assignable.role.key },
      ...meta,
    });
    return user.id;
  });
  changed();
  redirect(accountHref(id, true));
}

/** Name, email and role. Nobody can change their own role, so no one locks themselves out by mistake. */
export async function updateAccountAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await userManager();
  if (!actor) return NOT_ALLOWED;
  const db = getDb();
  const found = await manageableTarget(db, actor, formData.get("id"));
  if ("error" in found) return { error: found.error };
  const { target } = found;

  // An empty role means "keep the current role(s)", e.g. when editing yourself (your role is locked).
  const parsed = details.extend({ roleId: z.union([z.uuid("Choose a role"), z.literal("")]) }).safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    roleId: formData.get("roleId") ?? "",
  });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { name, email, roleId } = parsed.data;

  const [currentRoles, currentRoleRows] = await Promise.all([
    roleKeysOfUser(db, target.id),
    db.select({ roleId: userRoles.roleId }).from(userRoles).where(eq(userRoles.userId, target.id)),
  ]);
  const roleChanges = roleId !== "" && (currentRoleRows.length !== 1 || currentRoleRows[0].roleId !== roleId);

  let newRoleKeys = currentRoles;
  if (roleChanges) {
    if (target.id === actor.id) {
      return { error: "Please correct the highlighted fields.", fieldErrors: { roleId: "You cannot change your own role. Ask another administrator." } };
    }
    const assignable = await assignableRole(db, actor, roleId);
    if ("error" in assignable) return { error: "Please correct the highlighted fields.", fieldErrors: { roleId: assignable.error } };
    newRoleKeys = [assignable.role.key];
    const losesSuperAdmin = currentRoles.includes(SUPER_ADMIN_ROLE_KEY) && assignable.role.key !== SUPER_ADMIN_ROLE_KEY;
    if (losesSuperAdmin && target.isActive && (await otherActiveSuperAdmins(db, target.id)) === 0) {
      return { error: "Please correct the highlighted fields.", fieldErrors: { roleId: "This is the only active Super Admin. Make someone else Super Admin first." } };
    }
  }
  if (await emailTaken(db, email, target.id)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { email: "Another user already has this email address" } };
  }

  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ name, email }).where(eq(users.id, target.id));
    if (roleChanges) {
      await tx.delete(userRoles).where(eq(userRoles.userId, target.id));
      await tx.insert(userRoles).values({ userId: target.id, roleId });
    }
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "user.updated",
      entityType: "user",
      entityId: target.id,
      before: { name: target.name, email: target.email, roles: currentRoles },
      after: { name, email, roles: newRoleKeys },
      ...meta,
    });
  });
  changed();
  return { ok: true, message: "Changes saved." };
}

/** Sets a new password chosen by an administrator, unlocks the account and signs the user out everywhere. */
export async function resetAccountPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await userManager();
  if (!actor) return NOT_ALLOWED;
  const db = getDb();
  const found = await manageableTarget(db, actor, formData.get("id"));
  if ("error" in found) return { error: found.error };
  const { target } = found;
  if (target.id === actor.id) return { error: "Change your own password in Settings › Password." };

  const parsed = passwordSchema.safeParse(formData.get("password"));
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: { password: parsed.error.issues[0]?.message } };
  if (passwordContainsPersonalInfo(parsed.data, target.email, target.name)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { password: "Do not include their name or email in the password" } };
  }

  const passwordHash = await hashPassword(parsed.data);
  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    await tx
      .insert(userCredentials)
      .values({ userId: target.id, passwordHash })
      .onConflictDoUpdate({
        target: userCredentials.userId,
        set: { passwordHash, passwordChangedAt: sql`now()`, failedAttempts: 0, lockedUntil: null },
      });
    await revokeAllSessions(tx, target.id);
    await writeAudit(tx, { actorType: "user", actorUserId: actor.id, action: "user.password_reset", entityType: "user", entityId: target.id, ...meta });
  });
  refresh();
  return { ok: true, message: `New password set. ${target.name} has been signed out everywhere — give them the new password.` };
}

/** Clears a lock caused by too many wrong passwords. */
export async function unlockAccountAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await userManager();
  if (!actor) return NOT_ALLOWED;
  const db = getDb();
  const found = await manageableTarget(db, actor, formData.get("id"));
  if ("error" in found) return { error: found.error };

  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    await tx.update(userCredentials).set({ failedAttempts: 0, lockedUntil: null }).where(eq(userCredentials.userId, found.target.id));
    await writeAudit(tx, { actorType: "user", actorUserId: actor.id, action: "user.unlocked", entityType: "user", entityId: found.target.id, ...meta });
  });
  refresh();
  return { ok: true, message: "Account unlocked. They can sign in again." };
}

/** Deactivate (cannot sign in, signed out everywhere) or reactivate. */
export async function setAccountActiveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await userManager();
  if (!actor) return NOT_ALLOWED;
  const active = formData.get("active") === "true";
  const db = getDb();
  const found = await manageableTarget(db, actor, formData.get("id"));
  if ("error" in found) return { error: found.error };
  const { target } = found;

  if (!active) {
    if (target.id === actor.id) return { error: "You cannot deactivate your own account." };
    const roleKeys = await roleKeysOfUser(db, target.id);
    if (roleKeys.includes(SUPER_ADMIN_ROLE_KEY) && (await otherActiveSuperAdmins(db, target.id)) === 0) {
      return { error: "This is the only active Super Admin. Make someone else Super Admin first." };
    }
  }

  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ isActive: active }).where(eq(users.id, target.id));
    if (!active) await revokeAllSessions(tx, target.id);
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: active ? "user.reactivated" : "user.deactivated",
      entityType: "user",
      entityId: target.id,
      before: { isActive: target.isActive },
      after: { isActive: active },
      ...meta,
    });
  });
  changed();
  return { ok: true, message: active ? `${target.name} can sign in again.` : `${target.name} is deactivated and has been signed out.` };
}
