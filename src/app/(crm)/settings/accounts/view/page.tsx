import { CircleCheck, UserCheck, UserX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ConfirmAction } from "@/components/settings/confirm-dialog";
import { AccessDenied, InfoRow, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { Pill } from "@/components/settings/table";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { holdsAll, queryValue, teamHref } from "@/modules/access/rules";
import { getAccount, listRoles } from "@/modules/access/service";
import { setAccountActiveAction } from "@/modules/access/user-actions";
import { getSettings } from "@/modules/settings/service";
import { EditAccountForm, ResetPasswordForm, UnlockForm } from "../account-forms";

export const metadata: Metadata = { title: "User" };

export default function AccountPage({ searchParams }: PageProps<"/settings/accounts/view">) {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={6} />}>
      <Account searchParams={searchParams} />
    </Suspense>
  );
}

const link = "font-medium text-brand-700 hover:text-brand-800";

async function Account({ searchParams }: Pick<PageProps<"/settings/accounts/view">, "searchParams">) {
  const query = await searchParams;
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "users.manage")) return <AccessDenied />;

  const userId = queryValue(query.id);
  const [account, roles, settings] = await Promise.all([userId ? getAccount(userId) : null, listRoles(), getSettings()]);
  if (!account) notFound();
  const tz = settings["general.timezone"];
  const isSelf = account.id === user.id;
  const locked = account.isLocked;

  // An administrator may change only users whose access they hold themselves (an Admin cannot change a Super Admin).
  const accountPermissions = roles.filter((r) => account.roles.some((ar) => ar.id === r.id)).flatMap((r) => r.permissions);
  const canManage = can(user, "users.manage") && holdsAll(user.permissions, accountPermissions);
  const roleOptions = roles.map((r) => ({
    value: r.id,
    label: `${r.name}${r.isSystem ? "" : " (custom)"}`,
    disabled: !holdsAll(user.permissions, r.permissions),
  }));
  const currentRoleId = account.roles.length === 1 ? account.roles[0].id : undefined;
  const roleLocked = isSelf ? "You cannot change your own role. Ask another administrator." : undefined;
  const roleHint = account.roles.length > 1 ? "This user has several roles. Choosing one replaces them all." : undefined;

  return (
    <>
      {query.created === "1" && (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200">
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          {account.name} can now sign in with their email address and the temporary password you set.
        </p>
      )}

      <SettingsPanel title={account.name} description={account.email}>
        <dl className="divide-y divide-slate-100">
          <InfoRow label="Status">
            <span className="flex flex-wrap gap-1.5">
              {account.isActive ? <Pill tone="green">Active</Pill> : <Pill>Deactivated</Pill>}
              {locked && <Pill tone="amber">Locked after wrong passwords</Pill>}
              {isSelf && <Pill tone="brand">You</Pill>}
            </span>
          </InfoRow>
          <InfoRow label="Role">{account.roles.map((r) => r.name).join(", ") || "No role"}</InfoRow>
          <InfoRow label="Teams">
            {account.teams.length === 0
              ? "Not in a team"
              : account.teams.map((t, i) => (
                  <span key={t.id}>
                    {i > 0 && ", "}
                    <Link href={teamHref(t.id)} className={link}>
                      {t.name}
                    </Link>
                    {t.memberRole === "manager" && " (manager)"}
                  </span>
                ))}
          </InfoRow>
          <InfoRow label="Xelion user ID">
            {account.xelion.length > 0 ? (
              <span className="font-mono text-xs">{account.xelion.map((x) => x.ref).join(", ")}</span>
            ) : (
              "Not linked"
            )}
            <span className="block text-xs text-slate-500">
              Linked on{" "}
              <Link href="/settings/users" className={link}>
                User management
              </Link>
              , so their calls are assigned to them.
            </span>
          </InfoRow>
          <InfoRow label="Last sign-in">{account.lastLoginAt ? formatDateTime(account.lastLoginAt, tz) : "Never"}</InfoRow>
          <InfoRow label="Password last set">{formatDateTime(account.passwordChangedAt, tz)}</InfoRow>
          <InfoRow label="Account created">{formatDateTime(account.createdAt, tz)}</InfoRow>
        </dl>
      </SettingsPanel>

      {!canManage ? (
        can(user, "users.manage") && (
          <SettingsPanel title="Changes" description="Why you cannot edit this user.">
            <p className="text-sm text-slate-600">This user has access you do not have yourself, so only a Super Admin can change them.</p>
          </SettingsPanel>
        )
      ) : (
        <>
          <EditAccountForm account={account} roles={roleOptions} roleId={currentRoleId} roleLocked={roleLocked} roleHint={roleHint} />

          {isSelf ? (
            <SettingsPanel title="Password" description="Your own password.">
              <p className="text-sm text-slate-600">
                Change it in{" "}
                <Link href="/settings/password" className={link}>
                  Settings › Password
                </Link>
                .
              </p>
            </SettingsPanel>
          ) : (
            <>
              {locked && (
                <SettingsPanel title="Locked" description="Too many wrong passwords. The lock ends by itself, or you can end it now.">
                  <UnlockForm accountId={account.id} />
                </SettingsPanel>
              )}
              <ResetPasswordForm accountId={account.id} />
              <SettingsPanel
                title={account.isActive ? "Deactivate" : "Reactivate"}
                description={
                  account.isActive
                    ? "They can no longer sign in and are signed out straight away. Their calls, leads and history are kept."
                    : "Lets them sign in again with their existing password."
                }
              >
                {account.isActive ? (
                  <ConfirmAction
                    action={setAccountActiveAction}
                    fields={{ id: account.id, active: "false" }}
                    icon={<UserX className="size-4" aria-hidden />}
                    label="Deactivate user"
                    title={`Deactivate ${account.name}?`}
                    message="They will be signed out and cannot sign in until someone reactivates them. Nothing they did is deleted."
                    confirmLabel="Deactivate"
                    pendingText="Deactivating…"
                  />
                ) : (
                  <ConfirmAction
                    action={setAccountActiveAction}
                    fields={{ id: account.id, active: "true" }}
                    variant="primary"
                    icon={<UserCheck className="size-4" aria-hidden />}
                    label="Reactivate user"
                    title={`Reactivate ${account.name}?`}
                    message="They can sign in again with their existing password, with the role shown above."
                    confirmLabel="Reactivate"
                    pendingText="Reactivating…"
                  />
                )}
              </SettingsPanel>
            </>
          )}
        </>
      )}
    </>
  );
}
