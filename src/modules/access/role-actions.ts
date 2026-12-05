"use server";

import { randomBytes } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { rolePermissions, roles, userRoles } from "@/db/schema";
import { can, getCurrentUser, type CurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import { fieldErrorsOf, type FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { customRoleKey, holdsAll, missingPermissions, permissionsFromForm, roleHref } from "./rules";
import { getRole, isUuid } from "./service";

/**
 * Settings › Roles & permissions. Only custom roles can be changed here: the
 * four built-in roles are reset to their defaults by the seed every time the
 * CRM starts (scripts/seed.ts), so edits to them would not last.
 */

const NOT_ALLOWED: FormState = { error: "You do not have permission to change roles." };
const BUILT_IN = "Built-in roles cannot be changed here. Create a custom role instead.";

async function roleManager(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user && can(user, "roles.manage") ? user : null;
}

const roleDetails = z.object({
  name: z.string().trim().min(2, "Enter a name").max(60, "Use at most 60 characters"),
  description: z.string().trim().max(200, "Use at most 200 characters"),
});

async function nameTaken(name: string, exceptId?: string): Promise<boolean> {
  const same = eq(sql`lower(${roles.name})`, name.toLowerCase());
  const [row] = await getDb()
    .select({ id: roles.id })
    .from(roles)
    .where(exceptId ? and(same, ne(roles.id, exceptId)) : same)
    .limit(1);
  return Boolean(row);
}

/** Creates a custom role, optionally starting from another role's permissions. */
export async function createRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await roleManager();
  if (!actor) return NOT_ALLOWED;

  const parsed = roleDetails.safeParse({ name: formData.get("name"), description: formData.get("description") ?? "" });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { name, description } = parsed.data;
  if (await nameTaken(name)) return { error: "Please correct the highlighted fields.", fieldErrors: { name: "A role with this name already exists" } };

  const copyFrom = formData.get("copyFrom");
  let permissions: string[] = [];
  if (copyFrom) {
    const source = typeof copyFrom === "string" ? await getRole(copyFrom) : null;
    if (!source) return { error: "Please correct the highlighted fields.", fieldErrors: { copyFrom: "Choose a role to start from" } };
    permissions = source.permissions;
  }
  if (!holdsAll(actor.permissions, permissions)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { copyFrom: "That role has access you do not have yourself" } };
  }

  const db = getDb();
  const meta = await getRequestMeta();
  const id = await db.transaction(async (tx) => {
    const key = customRoleKey(name, randomBytes(3).toString("hex"));
    const [role] = await tx.insert(roles).values({ key, name, description: description || null, isSystem: false }).returning({ id: roles.id });
    if (permissions.length > 0) {
      await tx.insert(rolePermissions).values(permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })));
    }
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "role.created",
      entityType: "role",
      entityId: role.id,
      after: { key, name, description, permissions },
      ...meta,
    });
    return role.id;
  });
  refresh();
  redirect(roleHref(id, true));
}

/** Saves a custom role's name, description and permission list. */
export async function updateRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await roleManager();
  if (!actor) return NOT_ALLOWED;
  const id = formData.get("id");
  const role = typeof id === "string" ? await getRole(id) : null;
  if (!role) return { error: "That role does not exist." };
  if (role.isSystem) return { error: BUILT_IN };

  const parsed = roleDetails.safeParse({ name: formData.get("name"), description: formData.get("description") ?? "" });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { name, description } = parsed.data;
  if (await nameTaken(name, role.id)) return { error: "Please correct the highlighted fields.", fieldErrors: { name: "A role with this name already exists" } };

  const permissions = permissionsFromForm((n) => formData.get(n));
  const missing = missingPermissions(actor.permissions, permissions);
  if (missing.length > 0) return { error: `You cannot give permissions you do not have yourself (${missing.join(", ")}).` };

  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    await tx.update(roles).set({ name, description: description || null }).where(eq(roles.id, role.id));
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
    if (permissions.length > 0) {
      await tx.insert(rolePermissions).values(permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })));
    }
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "role.updated",
      entityType: "role",
      entityId: role.id,
      before: { name: role.name, description: role.description, permissions: role.permissions },
      after: { name, description, permissions },
      ...meta,
    });
  });
  refresh();
  return {
    ok: true,
    message: role.users.length > 0 ? `Saved. The ${role.users.length} user(s) with this role get the new access on their next page load.` : "Saved.",
  };
}

/** Deletes a custom role that nobody has. */
export async function deleteRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await roleManager();
  if (!actor) return NOT_ALLOWED;
  const id = formData.get("id");
  if (!isUuid(id)) return { error: "That role does not exist." };
  const role = await getRole(id);
  if (!role) return { error: "That role does not exist." };
  if (role.isSystem) return { error: BUILT_IN };

  const db = getDb();
  const [inUse] = await db.select({ n: sql<number>`count(*)::int` }).from(userRoles).where(eq(userRoles.roleId, role.id));
  if ((inUse?.n ?? 0) > 0) return { error: `${inUse.n} user(s) still have this role. Give them another role first.` };

  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    await tx.delete(roles).where(and(eq(roles.id, role.id), eq(roles.isSystem, false)));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "role.deleted",
      entityType: "role",
      entityId: role.id,
      before: { key: role.key, name: role.name, description: role.description, permissions: role.permissions },
      ...meta,
    });
  });
  refresh();
  redirect("/settings/roles");
}
