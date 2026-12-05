import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { holdsAll } from "@/modules/access/rules";
import { listRoles } from "@/modules/access/service";
import { NewRoleForm } from "../role-forms";

export const metadata: Metadata = { title: "New role" };

export default function NewRolePage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={3} />}>
      <NewRole />
    </Suspense>
  );
}

async function NewRole() {
  const user = await requireUser();
  if (!can(user, "roles.manage")) return <AccessDenied />;
  const roles = await listRoles();
  return (
    <NewRoleForm
      copyOptions={roles.map((r) => ({
        value: r.id,
        label: `${r.name}${r.isSystem ? "" : " (custom)"}`,
        disabled: !holdsAll(user.permissions, r.permissions),
      }))}
    />
  );
}
