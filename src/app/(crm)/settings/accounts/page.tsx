import { UserPlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton, SettingsActions, SettingsPanel } from "@/components/settings/panel";
import { Pill, SettingsTable, cellClass, firstCellClass } from "@/components/settings/table";
import { buttonClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { accountHref } from "@/modules/access/rules";
import { listAccounts, type AccountRow } from "@/modules/access/service";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Users" };

export default function AccountsPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={6} />}>
      <Accounts />
    </Suspense>
  );
}

async function Accounts() {
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "users.manage")) return <AccessDenied />;
  const [accounts, settings] = await Promise.all([listAccounts(), getSettings()]);
  const tz = settings["general.timezone"];
  const active = accounts.filter((a) => a.isActive);
  const inactive = accounts.filter((a) => !a.isActive);

  return (
    <>
      {can(user, "users.manage") && (
        <SettingsActions>
          <Link href="/settings/accounts/new" className={buttonClass("primary")}>
            <UserPlus className="size-4" aria-hidden />
            Add user
          </Link>
        </SettingsActions>
      )}

      <SettingsPanel
        title={`Active users (${active.length})`}
        description="Everyone who can sign in to the CRM. Open a user to change their role, set a new password or deactivate them."
      >
        <AccountsTable rows={active} tz={tz} meId={user.id} />
      </SettingsPanel>

      {inactive.length > 0 && (
        <SettingsPanel
          title={`Deactivated (${inactive.length})`}
          description="Cannot sign in. Kept so their calls, leads and history still show who did what. Open one to reactivate it."
        >
          <AccountsTable rows={inactive} tz={tz} meId={user.id} />
        </SettingsPanel>
      )}
    </>
  );
}

function AccountsTable({ rows, tz, meId }: { rows: AccountRow[]; tz: string; meId: string }) {
  return (
    <SettingsTable head={["Name", "Role", "Teams", "Xelion ID", "Last sign-in", ""]} empty={rows.length === 0 ? "No users." : undefined}>
      {rows.map((a) => (
        <tr key={a.id} className="align-top">
          <td className={firstCellClass}>
            <Link href={accountHref(a.id)} className="font-medium text-slate-900 hover:text-brand-700">
              {a.name}
            </Link>
            <span className="block text-xs text-slate-500">{a.email}</span>
          </td>
          <td className={cellClass}>{a.roles.map((r) => r.name).join(", ") || <span className="text-amber-700">No role</span>}</td>
          <td className={cellClass}>
            {a.teams.length === 0 ? (
              <span className="text-slate-400">—</span>
            ) : (
              a.teams.map((t) => (
                <span key={t.id} className="block whitespace-nowrap">
                  {t.name}
                  {t.memberRole === "manager" && <span className="text-xs text-slate-500"> · manager</span>}
                </span>
              ))
            )}
          </td>
          <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700">
            {a.xelion.map((x) => x.ref).join(", ") || <span className="font-sans text-sm text-slate-400">—</span>}
          </td>
          <td className="whitespace-nowrap px-4 py-3 text-slate-700">{a.lastLoginAt ? formatDateTime(a.lastLoginAt, tz) : <span className="text-slate-400">Never</span>}</td>
          <td className="px-4 py-3">
            <div className="flex flex-wrap justify-end gap-1.5">
              {a.id === meId && <Pill tone="brand">You</Pill>}
              {a.isLocked && <Pill tone="amber">Locked</Pill>}
              {!a.isActive && <Pill>Deactivated</Pill>}
            </div>
          </td>
        </tr>
      ))}
    </SettingsTable>
  );
}
