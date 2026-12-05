import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { holdsAll } from "@/modules/access/rules";
import { listRoles } from "@/modules/access/service";
import { NewAccountForm } from "../account-forms";

export const metadata: Metadata = { title: "Add user" };

export default function NewAccountPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={6} />}>
      <NewAccount />
    </Suspense>
  );
}

async function NewAccount() {
  const user = await requireUser();
  if (!can(user, "users.manage")) return <AccessDenied />;
  const roles = await listRoles();
  const options = roles.map((r) => ({
    value: r.id,
    label: `${r.name}${r.isSystem ? "" : " (custom)"}`,
    disabled: !holdsAll(user.permissions, r.permissions),
  }));
  // Most new users are call handlers, so start on the least-privileged built-in role.
  const agent = roles.find((r) => r.key === "agent");
  return <NewAccountForm roles={options} defaultRoleId={agent?.id} />;
}
