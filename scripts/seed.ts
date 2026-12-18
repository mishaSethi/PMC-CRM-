/**
 * Reference-data seed. Safe to run repeatedly (idempotent).
 *
 *  - syncs the permission catalogue and the four system roles from code
 *  - inserts default settings, placeholder business hours, draft retention
 *    policies and "not reviewed" external processors – WITHOUT overwriting
 *    anything an administrator has already changed
 *
 * It creates no users and no customer data. Demo data for development will be
 * a separate script so it can never run against production by accident.
 */
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { closeDb, getDb } from "@/db/client";
import {
  appSettings,
  businessHours,
  externalProcessors,
  permissions,
  retentionPolicies,
  rolePermissions,
  roles,
} from "@/db/schema";
import { writeAudit } from "@/modules/audit/service";
import {
  EXTERNAL_PROCESSORS,
  RETENTION_CATEGORIES,
  SETTING_DEFINITIONS,
} from "@/modules/settings/definitions";
import { ALL_PERMISSION_KEYS, PERMISSIONS, SYSTEM_ROLES } from "@/lib/rbac/permissions";

// PROVISIONAL placeholder: Monday–Friday 09:00–17:00. Change in admin settings.
const DEFAULT_HOURS = [0, 1, 2, 3, 4, 5, 6].map((day) => {
  const weekday = day >= 1 && day <= 5;
  return {
    dayOfWeek: day,
    isOpen: weekday,
    opensAt: weekday ? "09:00" : null,
    closesAt: weekday ? "17:00" : null,
  };
});

async function main() {
  const db = getDb();

  await db.transaction(async (tx) => {
    // 1. Permission catalogue
    await tx
      .insert(permissions)
      .values(ALL_PERMISSION_KEYS.map((key) => ({ key, ...PERMISSIONS[key] })))
      .onConflictDoUpdate({
        target: permissions.key,
        set: { module: sql`excluded.module`, description: sql`excluded.description` },
      });
    await tx.delete(permissions).where(notInArray(permissions.key, ALL_PERMISSION_KEYS));

    // 2. System roles and their permissions
    for (const [key, def] of Object.entries(SYSTEM_ROLES)) {
      const [role] = await tx
        .insert(roles)
        .values({ key, name: def.name, description: def.description, isSystem: true })
        .onConflictDoUpdate({
          target: roles.key,
          set: { name: def.name, description: def.description, isSystem: true },
        })
        .returning({ id: roles.id });

      await tx
        .delete(rolePermissions)
        .where(
          and(
            eq(rolePermissions.roleId, role.id),
            notInArray(rolePermissions.permissionKey, def.permissions),
          ),
        );
      await tx
        .insert(rolePermissions)
        .values(def.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })))
        .onConflictDoNothing();
    }

    // 2b. Built-in roles that were retired (e.g. Manager) are removed, but only
    //     while nobody holds them, so no user is ever left without a role.
    const retired = await tx
      .select({ id: roles.id, key: roles.key, users: sql<number>`(select count(*) from user_roles ur where ur.role_id = ${roles.id})::int` })
      .from(roles)
      .where(and(eq(roles.isSystem, true), notInArray(roles.key, Object.keys(SYSTEM_ROLES))));
    for (const r of retired) {
      if (r.users > 0) {
        console.warn(`Built-in role "${r.key}" is no longer defined but ${r.users} user(s) still have it: kept. Give them another role, then run the seed again.`);
        continue;
      }
      await tx.delete(roles).where(eq(roles.id, r.id));
      console.log(`Removed retired built-in role "${r.key}".`);
    }

    // 3. Defaults that administrators may later change – never overwritten
    await tx
      .insert(appSettings)
      .values(
        Object.entries(SETTING_DEFINITIONS).map(([key, def]) => ({ key, value: def.default })),
      )
      .onConflictDoNothing();
    await tx.insert(businessHours).values(DEFAULT_HOURS).onConflictDoNothing();
    await tx
      .insert(retentionPolicies)
      .values(RETENTION_CATEGORIES.map((c) => ({ ...c, status: "draft" as const })))
      .onConflictDoNothing();
    await tx
      .insert(externalProcessors)
      .values(EXTERNAL_PROCESSORS.map((p) => ({ ...p, dataCategories: [...p.dataCategories] })))
      .onConflictDoNothing();

    await writeAudit(tx, {
      actorType: "system",
      action: "seed.reference_data",
      metadata: { roles: Object.keys(SYSTEM_ROLES), permissions: ALL_PERMISSION_KEYS.length },
    });
  });

  const roleCount = await db.$count(roles, inArray(roles.key, Object.keys(SYSTEM_ROLES)));
  console.log(
    `Seed complete: ${ALL_PERMISSION_KEYS.length} permissions, ${roleCount} system roles, ` +
      `${Object.keys(SETTING_DEFINITIONS).length} settings, ${RETENTION_CATEGORIES.length} retention categories, ` +
      `${EXTERNAL_PROCESSORS.length} external processors.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
