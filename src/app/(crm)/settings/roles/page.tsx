import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton, SettingsActions, SettingsPanel } from "@/components/settings/panel";
import { SettingsTable, cellClass, firstCellClass } from "@/components/settings/table";
import { buttonClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { ALL_PERMISSION_KEYS } from "@/lib/rbac/permissions";
import { roleHref } from "@/modules/access/rules";
import { listRoles, type RoleRow } from "@/modules/access/service";

export const metadata: Metadata = { title: "Roles & permissions" };

export default function RolesPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={5} />}>
      <Roles />
    </Suspense>
  );
}

async function Roles() {
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "roles.manage")) return <AccessDenied />;
  const roles = await listRoles();
  const builtIn = roles.filter((r) => r.isSystem);
  const custom = roles.filter((r) => !r.isSystem);

  return (
    <>
      {can(user, "roles.manage") && (
        <SettingsActions>
          <Link href="/settings/roles/new" className={buttonClass("primary")}>
            <Plus className="size-4" aria-hidden />
            New role
          </Link>
        </SettingsActions>
      )}

      <SettingsPanel
        title="Built-in roles"
        description="The four agreed roles. Their permissions are set by the system and restored each time the CRM starts, so they are view-only here."
      >
        <RolesTable roles={builtIn} />
      </SettingsPanel>

      <SettingsPanel
        title={`Custom roles (${custom.length})`}
        description="Your own mix of permissions, for people who need more or less than a built-in role gives."
      >
        {custom.length === 0 ? (
          <p className="text-sm text-slate-600">
            No custom roles yet.
            {can(user, "roles.manage") && " Use New role to create one, starting from a built-in role if you like."}
          </p>
        ) : (
          <RolesTable roles={custom} />
        )}
      </SettingsPanel>
    </>
  );
}

function RolesTable({ roles }: { roles: RoleRow[] }) {
  const total = ALL_PERMISSION_KEYS.length;
  return (
    <SettingsTable head={["Role", "Users", "Permissions"]}>
      {roles.map((r) => {
        const active = r.users.filter((u) => u.isActive).length;
        return (
          <tr key={r.id} className="align-top">
            <td className={firstCellClass}>
              <Link href={roleHref(r.id)} className="font-medium text-slate-900 hover:text-brand-700">
                {r.name}
              </Link>
              {r.description && <span className="block text-xs text-slate-500">{r.description}</span>}
            </td>
            <td className={`${cellClass} tabular-nums`}>{active}</td>
            <td className={`${cellClass} whitespace-nowrap tabular-nums`}>
              {r.permissions.length} of {total}
            </td>
          </tr>
        );
      })}
    </SettingsTable>
  );
}
