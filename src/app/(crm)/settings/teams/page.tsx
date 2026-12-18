import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton, SettingsActions, SettingsPanel } from "@/components/settings/panel";
import { Pill, SettingsTable, cellClass, firstCellClass } from "@/components/settings/table";
import { buttonClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { teamHref } from "@/modules/access/rules";
import { listTeams } from "@/modules/access/service";

export const metadata: Metadata = { title: "Teams" };

export default function TeamsPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={5} />}>
      <Teams />
    </Suspense>
  );
}

async function Teams() {
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "teams.manage")) return <AccessDenied />;
  const teams = await listTeams();

  return (
    <>
      {can(user, "teams.manage") && (
        <SettingsActions>
          <Link href="/settings/teams/new" className={buttonClass("primary")}>
            <Plus className="size-4" aria-hidden />
            New team
          </Link>
        </SettingsActions>
      )}

      <SettingsPanel
        title={`Teams (${teams.length})`}
        description={
          <>
            <p>Groups of staff. A team&apos;s managers see the calls, leads, callbacks and opportunities of its members.</p>
            <p>That needs a role with the &ldquo;Team&rdquo; scope (a custom role, set up in Roles).</p>
          </>
        }
      >
        {teams.length === 0 ? (
          <p className="text-sm text-slate-600">No teams yet.{can(user, "teams.manage") && " Use New team to create one."}</p>
        ) : (
          <SettingsTable head={["Team", "Managers", "Members", ""]}>
            {teams.map((t) => {
              const managers = t.members.filter((m) => m.memberRole === "manager");
              return (
                <tr key={t.id} className="align-top">
                  <td className={firstCellClass}>
                    <Link href={teamHref(t.id)} className="font-medium text-slate-900 hover:text-brand-700">
                      {t.name}
                    </Link>
                    {t.description && <span className="block text-xs text-slate-500">{t.description}</span>}
                  </td>
                  <td className={cellClass}>{managers.map((m) => m.name).join(", ") || <span className="text-amber-700">No manager</span>}</td>
                  <td className={`${cellClass} tabular-nums`}>{t.members.length}</td>
                  <td className="px-4 py-3 text-right">{!t.isActive && <Pill>Inactive</Pill>}</td>
                </tr>
              );
            })}
          </SettingsTable>
        )}
      </SettingsPanel>
    </>
  );
}
