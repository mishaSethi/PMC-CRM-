import { CircleCheck, Info, Trash2Icon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ConfirmAction } from "@/components/settings/confirm-dialog";
import { AccessDenied, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { Pill } from "@/components/settings/table";
import { can, requireUser } from "@/lib/auth/dal";
import { deleteRoleAction } from "@/modules/access/role-actions";
import { accountHref, queryValue } from "@/modules/access/rules";
import { getRole } from "@/modules/access/service";
import { RoleForm } from "../role-forms";

export const metadata: Metadata = { title: "Role" };

export default function RolePage({ searchParams }: PageProps<"/settings/roles/view">) {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={8} />}>
      <Role searchParams={searchParams} />
    </Suspense>
  );
}

async function Role({ searchParams }: Pick<PageProps<"/settings/roles/view">, "searchParams">) {
  const query = await searchParams;
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "roles.manage")) return <AccessDenied />;
  const roleId = queryValue(query.id);
  const role = roleId ? await getRole(roleId) : null;
  if (!role) notFound();
  const canEdit = can(user, "roles.manage") && !role.isSystem;
  const activeUsers = role.users.filter((u) => u.isActive);

  return (
    <>
      {query.created === "1" && (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200">
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          Role created. Choose its permissions below, then save.
        </p>
      )}

      <SettingsPanel title={role.name} description={role.description ?? undefined}>
        <div className="space-y-4 text-sm text-slate-700">
          <div className="flex flex-wrap items-center gap-2">
            {role.isSystem ? <Pill tone="brand">Built-in</Pill> : <Pill>Custom</Pill>}
            <span>
              {activeUsers.length === 0
                ? "No active users have this role."
                : `${activeUsers.length} active user${activeUsers.length === 1 ? "" : "s"}: `}
              {activeUsers.map((u, i) => (
                <span key={u.id}>
                  {i > 0 && ", "}
                  <Link href={accountHref(u.id)} className="font-medium text-brand-700 hover:text-brand-800">
                    {u.name}
                  </Link>
                </span>
              ))}
            </span>
          </div>
          {role.isSystem && (
            <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-slate-600 ring-1 ring-inset ring-slate-200">
              <Info className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden />
              Built-in roles are restored to their agreed permissions every time the CRM starts, so they cannot be edited here.
              {can(user, "roles.manage") && " To give someone a different mix, create a custom role starting from this one."}
            </p>
          )}
        </div>
      </SettingsPanel>

      <RoleForm role={role} granted={role.permissions} actorPermissions={[...user.permissions]} readOnly={!canEdit} />

      {canEdit && (
        <SettingsPanel title="Delete role" description="Only possible when no user has it, active or deactivated.">
          {role.users.length > 0 ? (
            <p className="text-sm text-slate-600">
              {role.users.length} user{role.users.length === 1 ? " has" : "s have"} this role. Give them another role first.
            </p>
          ) : (
            <ConfirmAction
              action={deleteRoleAction}
              fields={{ id: role.id }}
              icon={<Trash2Icon className="size-4" aria-hidden />}
              label="Delete role"
              title={`Delete the ${role.name} role?`}
              message="It is removed for good. This is recorded in the audit log."
              confirmLabel="Delete role"
              pendingText="Deleting…"
            />
          )}
        </SettingsPanel>
      )}
    </>
  );
}
