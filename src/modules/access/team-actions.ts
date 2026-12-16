"use server";

import { and, eq, ne, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { teamMembers, teams, users } from "@/db/schema";
import { can, getCurrentUser, type CurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import { fieldErrorsOf, type FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { resolveScope } from "@/lib/rbac/permissions";
import { holdsAll, teamHref } from "./rules";
import { getTeam, isUuid, permissionsOfUser } from "./service";

/** Team-scoped permissions whose reach a team manager widens. */
const TEAM_SCOPED = ["calls.read", "leads.read", "leads.update", "callbacks.read", "callbacks.update", "opportunities.read", "opportunities.update"];

/**
 * Settings › Teams. A team's managers see the calls, leads, callbacks and
 * opportunities of its members wherever a role grants the "Team" scope.
 */

const NOT_ALLOWED: FormState = { error: "You do not have permission to manage teams." };

async function teamManager(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user && can(user, "teams.manage") ? user : null;
}

const teamDetails = z.object({
  name: z.string().trim().min(2, "Enter a name").max(60, "Use at most 60 characters"),
  description: z.string().trim().max(200, "Use at most 200 characters"),
});

const memberRole = z.enum(["manager", "member"]);

async function nameTaken(name: string, exceptId?: string): Promise<boolean> {
  const same = eq(sql`lower(${teams.name})`, name.toLowerCase());
  const [row] = await getDb()
    .select({ id: teams.id })
    .from(teams)
    .where(exceptId ? and(same, ne(teams.id, exceptId)) : same)
    .limit(1);
  return Boolean(row);
}

export async function createTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await teamManager();
  if (!actor) return NOT_ALLOWED;
  const parsed = teamDetails.safeParse({ name: formData.get("name"), description: formData.get("description") ?? "" });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { name, description } = parsed.data;
  if (await nameTaken(name)) return { error: "Please correct the highlighted fields.", fieldErrors: { name: "A team with this name already exists" } };

  const meta = await getRequestMeta();
  const id = await getDb().transaction(async (tx) => {
    const [team] = await tx.insert(teams).values({ name, description: description || null }).returning({ id: teams.id });
    await writeAudit(tx, { actorType: "user", actorUserId: actor.id, action: "team.created", entityType: "team", entityId: team.id, after: { name, description }, ...meta });
    return team.id;
  });
  refresh();
  redirect(teamHref(id, true));
}

/** Name, description and whether the team is in use. */
export async function updateTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await teamManager();
  if (!actor) return NOT_ALLOWED;
  const id = formData.get("id");
  const team = typeof id === "string" ? await getTeam(id) : null;
  if (!team) return { error: "That team does not exist." };

  const parsed = teamDetails.safeParse({ name: formData.get("name"), description: formData.get("description") ?? "" });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { name, description } = parsed.data;
  const isActive = formData.get("isActive") === "on";
  if (await nameTaken(name, team.id)) return { error: "Please correct the highlighted fields.", fieldErrors: { name: "A team with this name already exists" } };

  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    await tx.update(teams).set({ name, description: description || null, isActive }).where(eq(teams.id, team.id));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "team.updated",
      entityType: "team",
      entityId: team.id,
      before: { name: team.name, description: team.description, isActive: team.isActive },
      after: { name, description, isActive },
      ...meta,
    });
  });
  refresh();
  return { ok: true, message: "Team saved." };
}

/** Adds a user to the team, or changes their role in it if they are already a member. */
export async function saveTeamMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await teamManager();
  if (!actor) return NOT_ALLOWED;
  const teamId = formData.get("teamId");
  const userId = formData.get("userId");
  const role = memberRole.safeParse(formData.get("memberRole"));
  if (!isUuid(teamId)) return { error: "That team does not exist." };
  if (!isUuid(userId)) return { error: "Choose a person to add.", fieldErrors: { userId: "Choose a person" } };
  if (!role.success) return { error: "Choose Manager or Member." };

  const db = getDb();
  const [[team], [user]] = await Promise.all([
    db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)),
    db.select({ id: users.id, name: users.name, isActive: users.isActive }).from(users).where(eq(users.id, userId)),
  ]);
  if (!team) return { error: "That team does not exist." };
  if (!user || !user.isActive) return { error: "That user does not exist or is deactivated." };
  // Team membership widens a manager's access, so it must not be a way to reach
  // data you could not see: no adding or re-roling people who hold permissions
  // you do not, and no making yourself a manager when that would widen your own
  // "team" scope (ask another administrator).
  if (!holdsAll(actor.permissions, await permissionsOfUser(db, userId))) {
    return { error: "You cannot change team membership for someone with more permissions than you." };
  }
  if (userId === actor.id && role.data === "manager" && TEAM_SCOPED.some((base) => resolveScope(actor.permissions, base) === "team")) {
    return { error: "You cannot make yourself a team manager. Ask another administrator." };
  }

  const [existing] = await db
    .select({ memberRole: teamMembers.memberRole })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)));

  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    await tx
      .insert(teamMembers)
      .values({ teamId, userId, memberRole: role.data })
      .onConflictDoUpdate({ target: [teamMembers.teamId, teamMembers.userId], set: { memberRole: role.data } });
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: existing ? "team.member_role_changed" : "team.member_added",
      entityType: "team",
      entityId: teamId,
      before: existing ? { userId, memberRole: existing.memberRole } : undefined,
      after: { userId, memberRole: role.data },
      ...meta,
    });
  });
  refresh();
  return { ok: true, message: existing ? `${user.name} is now a ${role.data} of this team.` : `${user.name} added.` };
}

export async function removeTeamMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await teamManager();
  if (!actor) return NOT_ALLOWED;
  const teamId = formData.get("teamId");
  const userId = formData.get("userId");
  if (!isUuid(teamId) || !isUuid(userId)) return { error: "That member does not exist." };

  const meta = await getRequestMeta();
  const removed = await getDb().transaction(async (tx) => {
    const rows = await tx
      .delete(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
      .returning({ memberRole: teamMembers.memberRole });
    if (rows.length === 0) return false;
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "team.member_removed",
      entityType: "team",
      entityId: teamId,
      before: { userId, memberRole: rows[0].memberRole },
      ...meta,
    });
    return true;
  });
  refresh();
  return removed ? { ok: true, message: "Removed from the team." } : { error: "They are not in this team." };
}

/** Deletes a team with no members. Teams still in use can be marked inactive instead. */
export async function deleteTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await teamManager();
  if (!actor) return NOT_ALLOWED;
  const id = formData.get("id");
  const team = typeof id === "string" ? await getTeam(id) : null;
  if (!team) return { error: "That team does not exist." };
  if (team.members.length > 0) return { error: "Remove everyone from the team first, or mark it inactive instead." };

  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    await tx.delete(teams).where(eq(teams.id, team.id));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: actor.id,
      action: "team.deleted",
      entityType: "team",
      entityId: team.id,
      before: { name: team.name, description: team.description, isActive: team.isActive },
      ...meta,
    });
  });
  refresh();
  redirect("/settings/teams");
}
