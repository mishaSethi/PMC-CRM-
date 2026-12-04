import "server-only";

import { and, desc, eq, inArray, or } from "drizzle-orm";
import { getDb } from "@/db/client";
import { auditLogs, sessions, teamMembers, teams, userCredentials, userPreferences } from "@/db/schema";
import { activeSessionWhere } from "@/lib/auth/session";
import { resolveNotificationPrefs } from "@/modules/preferences/notifications";

export async function getAccountDetails(userId: string) {
  const db = getDb();
  const [cred] = await db
    .select({ passwordChangedAt: userCredentials.passwordChangedAt })
    .from(userCredentials)
    .where(eq(userCredentials.userId, userId));
  const memberships = await db
    .select({ name: teams.name, memberRole: teamMembers.memberRole })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(eq(teamMembers.userId, userId))
    .orderBy(teams.name);
  return { passwordChangedAt: cred?.passwordChangedAt ?? null, teams: memberships };
}

export async function listActiveSessions(userId: string) {
  return getDb()
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), activeSessionWhere()))
    .orderBy(desc(sessions.lastSeenAt));
}

const SECURITY_ACTIONS = [
  "auth.login",
  "auth.logout",
  "auth.login_failed",
  "auth.session_revoked",
  "auth.other_sessions_revoked",
  "user.password_changed",
  "user.password_change_failed",
];

/** The user's recent sign-in and security events from the audit log. */
export async function recentSecurityActivity(userId: string, limit = 10) {
  return getDb()
    .select({
      id: auditLogs.id,
      occurredAt: auditLogs.occurredAt,
      action: auditLogs.action,
      ipAddress: auditLogs.ipAddress,
      userAgent: auditLogs.userAgent,
      metadata: auditLogs.metadata,
    })
    .from(auditLogs)
    .where(
      and(
        inArray(auditLogs.action, SECURITY_ACTIONS),
        or(eq(auditLogs.actorUserId, userId), and(eq(auditLogs.entityType, "user"), eq(auditLogs.entityId, userId))),
      ),
    )
    .orderBy(desc(auditLogs.occurredAt))
    .limit(limit);
}

export async function getNotificationPrefs(userId: string) {
  const [row] = await getDb()
    .select({ value: userPreferences.notifications })
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId));
  return resolveNotificationPrefs(row?.value);
}

/** "Edge on Windows" style label from a user-agent string. Display only. */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\//.test(userAgent)
      ? "Opera"
      : /Firefox\//.test(userAgent)
        ? "Firefox"
        : /Chrome\//.test(userAgent)
          ? "Chrome"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : "Browser";
  const os = /Windows/.test(userAgent)
    ? "Windows"
    : /iPhone|iPad/.test(userAgent)
      ? "iOS"
      : /Mac OS X/.test(userAgent)
        ? "macOS"
        : /Android/.test(userAgent)
          ? "Android"
          : /Linux/.test(userAgent)
            ? "Linux"
            : "unknown system";
  return `${browser} on ${os}`;
}
