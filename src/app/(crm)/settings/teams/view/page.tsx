import { CircleCheck, Trash2Icon, UserMinus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ConfirmAction } from "@/components/settings/confirm-dialog";
import { AccessDenied, InfoRow, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { Pill, SettingsTable, cellClass, firstCellClass } from "@/components/settings/table";
import { can, requireUser } from "@/lib/auth/dal";
import { accountHref, queryValue } from "@/modules/access/rules";
import { getTeam, listActiveUsers } from "@/modules/access/service";
import { deleteTeamAction, removeTeamMemberAction } from "@/modules/access/team-actions";
import { AddMemberForm, MemberRoleSelect, TeamDetailsForm } from "../team-forms";

export const metadata: Metadata = { title: "Team" };

export default function TeamPage({ searchParams }: PageProps<"/settings/teams/view">) {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={6} />}>
      <Team searchParams={searchParams} />
    </Suspense>
  );
}

async function Team({ searchParams }: Pick<PageProps<"/settings/teams/view">, "searchParams">) {
  const query = await searchParams;
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "teams.manage")) return <AccessDenied />;
  const canManage = can(user, "teams.manage");
  const teamId = queryValue(query.id);
  const [team, people] = await Promise.all([teamId ? getTeam(teamId) : null, canManage ? listActiveUsers() : Promise.resolve([])]);
  if (!team) notFound();
  const memberIds = new Set(team.members.map((m) => m.userId));

  return (
    <>
      {query.created === "1" && (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200">
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          Team created. Add its members and managers below.
        </p>
      )}

      {canManage ? (
        <TeamDetailsForm team={team} />
      ) : (
        <SettingsPanel title={team.name} description={team.description ?? undefined}>
          <dl className="divide-y divide-slate-100">
            <InfoRow label="Status">{team.isActive ? <Pill tone="green">Active</Pill> : <Pill>Inactive</Pill>}</InfoRow>
          </dl>
        </SettingsPanel>
      )}

      <SettingsPanel
        title={`Members (${team.members.length})`}
        description="Managers see the work of everyone in the team. Members only appear in their managers' views."
      >
        {team.members.length === 0 ? (
          <p className="text-sm text-slate-600">Nobody is in this team yet.</p>
        ) : (
          <SettingsTable head={canManage ? ["Name", "In this team", ""] : ["Name", "In this team"]}>
            {team.members.map((m) => (
              <tr key={m.userId} className="align-middle">
                <td className={firstCellClass}>
                  <Link href={accountHref(m.userId)} className="font-medium text-slate-900 hover:text-brand-700">
                    {m.name}
                  </Link>
                  <span className="block text-xs text-slate-500">{m.email}</span>
                  {!m.isActive && (
                    <span className="mt-1 inline-block">
                      <Pill>Deactivated</Pill>
                    </span>
                  )}
                </td>
                <td className={cellClass}>
                  {canManage ? (
                    <MemberRoleSelect teamId={team.id} userId={m.userId} memberRole={m.memberRole} label={`${m.name}'s role in this team`} />
                  ) : m.memberRole === "manager" ? (
                    "Manager"
                  ) : (
                    "Member"
                  )}
                </td>
                {canManage && (
                  <td className="px-4 py-3 text-right">
                    <ConfirmAction
                      action={removeTeamMemberAction}
                      fields={{ teamId: team.id, userId: m.userId }}
                      icon={<UserMinus className="size-4" aria-hidden />}
                      label="Remove"
                      className="px-3 py-1.5"
                      title={`Remove ${m.name} from ${team.name}?`}
                      message="They stay a CRM user. Their records simply stop appearing in this team's views."
                      confirmLabel="Remove"
                      pendingText="Removing…"
                    />
                  </td>
                )}
              </tr>
            ))}
          </SettingsTable>
        )}
      </SettingsPanel>

      {canManage && (
        <SettingsPanel title="Add a person" description="Only active users can be added.">
          <AddMemberForm teamId={team.id} people={people.filter((p) => !memberIds.has(p.id))} />
        </SettingsPanel>
      )}

      {canManage && (
        <SettingsPanel title="Delete team" description="Only possible when the team is empty. Otherwise, switch it to inactive above.">
          {team.members.length > 0 ? (
            <p className="text-sm text-slate-600">Remove everyone from the team first, or mark it inactive instead.</p>
          ) : (
            <ConfirmAction
              action={deleteTeamAction}
              fields={{ id: team.id }}
              icon={<Trash2Icon className="size-4" aria-hidden />}
              label="Delete team"
              title={`Delete ${team.name}?`}
              message="It is removed for good. This is recorded in the audit log."
              confirmLabel="Delete team"
              pendingText="Deleting…"
            />
          )}
        </SettingsPanel>
      )}
    </>
  );
}
