import { z } from "zod";
import type { PermissionKey } from "@/lib/rbac/permissions";

/**
 * Notification choices a user can make. Each is offered only to users who
 * hold at least one of `anyOf` – there is no point asking an agent about team
 * reviews. Delivery itself is built with the modules that raise these events.
 */
export const NOTIFICATION_TYPES = [
  {
    key: "callback_assigned",
    label: "A missed-call callback is assigned to me",
    anyOf: ["callbacks.read.own", "callbacks.read.team", "callbacks.read.all"],
    default: true,
  },
  {
    key: "callback_overdue",
    label: "One of my callbacks passes its deadline",
    anyOf: ["callbacks.read.own", "callbacks.read.team", "callbacks.read.all"],
    default: true,
  },
  {
    key: "team_callback_overdue",
    label: "A callback in my team passes its deadline",
    anyOf: ["callbacks.read.team", "callbacks.read.all"],
    default: true,
  },
  {
    key: "lead_assigned",
    label: "A lead is assigned to me",
    anyOf: ["leads.read.own", "leads.read.team", "leads.read.all"],
    default: true,
  },
  {
    key: "priority_opportunity",
    label: "A new priority missed opportunity is found",
    anyOf: ["opportunities.read.own", "opportunities.read.team", "opportunities.read.all"],
    default: true,
  },
  {
    key: "quality_feedback",
    label: "New quality feedback on my calls",
    anyOf: ["quality.view.own"],
    default: true,
  },
  {
    key: "quality_review_pending",
    label: "Calls are waiting for my quality review",
    anyOf: ["quality.review.team", "quality.review.all"],
    default: false,
  },
  {
    key: "semble_match_review",
    label: "A Semble booking check needs review",
    anyOf: ["semble.review_matches"],
    default: false,
  },
  {
    key: "integration_status",
    label: "An integration stops working or an external service's approval changes",
    anyOf: ["settings.manage", "processors.approve"],
    default: true,
  },
] as const satisfies readonly { key: string; label: string; anyOf: readonly PermissionKey[]; default: boolean }[];

export type NotificationKey = (typeof NOTIFICATION_TYPES)[number]["key"];
export type NotificationPrefs = Record<NotificationKey, boolean>;

export function notificationTypesFor(permissions: ReadonlySet<string>) {
  return NOTIFICATION_TYPES.filter((t) => t.anyOf.some((p) => permissions.has(p)));
}

/** Stored values merged over the defaults; unknown or malformed keys are ignored. */
export function resolveNotificationPrefs(stored: unknown): NotificationPrefs {
  const parsed = z.record(z.string(), z.unknown()).safeParse(stored);
  const values = parsed.success ? parsed.data : {};
  return Object.fromEntries(
    NOTIFICATION_TYPES.map((t) => [t.key, typeof values[t.key] === "boolean" ? values[t.key] : t.default]),
  ) as NotificationPrefs;
}
