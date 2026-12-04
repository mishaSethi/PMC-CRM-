/**
 * Single source of truth for permissions and the default permissions of the
 * four system roles. The seed script syncs this catalogue into the database.
 *
 * Scoped permissions end in .own / .team / .all:
 *   own  - records assigned to the user
 *   team - records assigned to members of teams the user manages
 *   all  - every record
 */

export const SCOPES = ["own", "team", "all"] as const;
export type Scope = (typeof SCOPES)[number];

type PermissionDef = { module: string; description: string };

function scoped<B extends string>(base: B, module: string, what: string) {
  return {
    [`${base}.own`]: { module, description: `${what} – own assigned records` },
    [`${base}.team`]: { module, description: `${what} – records of the user's teams` },
    [`${base}.all`]: { module, description: `${what} – all records` },
  } as Record<`${B}.${Scope}`, PermissionDef>;
}

export const PERMISSIONS = {
  "dashboard.view": { module: "dashboard", description: "View the dashboard" },

  ...scoped("leads.read", "leads", "View leads"),
  ...scoped("leads.update", "leads", "Edit leads and review AI-extracted fields"),
  "leads.assign": { module: "leads", description: "Assign leads to users" },
  "leads.confirm_conversion": { module: "leads", description: "Confirm or reject a lead conversion" },

  ...scoped("calls.read", "calls", "View calls"),
  ...scoped("callbacks.read", "calls", "View callbacks"),
  ...scoped("callbacks.update", "calls", "Update and complete callbacks"),

  "keywords.read": { module: "keywords", description: "View services and competitors" },
  "keywords.manage": { module: "keywords", description: "Add or edit services and competitors" },

  ...scoped("opportunities.read", "opportunities", "View missed opportunities"),
  ...scoped("opportunities.update", "opportunities", "Update missed opportunities and follow-ups"),

  "semble.read": { module: "semble", description: "View Semble patient and booking information" },
  "semble.review_matches": { module: "semble", description: "Resolve booking verifications that need review" },

  "tracking.read": { module: "tracking", description: "View lead sources and advertising calls" },
  "tracking.manage": { module: "tracking", description: "Manage lead sources, numbers and campaigns" },

  "reports.view.team": { module: "reports", description: "View reports for the user's teams" },
  "reports.view.all": { module: "reports", description: "View reports for all records" },
  "reports.export": { module: "reports", description: "Export reports to CSV or Excel" },

  "quality.view.own": { module: "quality", description: "View quality feedback on own calls" },
  "quality.review.team": { module: "quality", description: "Review quality assessments for the user's teams" },
  "quality.review.all": { module: "quality", description: "Review all quality assessments" },
  "quality.rubric.manage": { module: "quality", description: "Edit quality rubrics (draft only)" },
  "quality.rubric.approve": { module: "quality", description: "Approve a quality rubric for use" },

  "users.read": { module: "users", description: "View users" },
  "users.manage": { module: "users", description: "Create, edit and deactivate users; map Xelion users" },
  "teams.manage": { module: "users", description: "Manage teams and team membership" },
  "roles.manage": { module: "users", description: "Change role permissions" },

  "settings.manage": { module: "settings", description: "Change business hours, callback rules and other settings" },
  "retention.manage": { module: "settings", description: "Draft retention policies" },
  "retention.approve": { module: "settings", description: "Approve retention policies" },
  "processors.approve": { module: "settings", description: "Approve or suspend external data processors" },
  "audit.view": { module: "settings", description: "View the audit log" },
} as const satisfies Record<string, PermissionDef>;

export type PermissionKey = keyof typeof PERMISSIONS;
export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export type SystemRoleKey = "super_admin" | "admin" | "manager" | "agent";

const SUPER_ADMIN_ONLY: PermissionKey[] = [
  "roles.manage",
  "retention.approve",
  "processors.approve",
  "quality.rubric.approve",
];

/**
 * Default permissions per system role. PROVISIONAL – matches the agreed role
 * outline; fine-tune before go-live (e.g. whether agents may view Semble data).
 */
export const SYSTEM_ROLES: Record<
  SystemRoleKey,
  { name: string; description: string; permissions: PermissionKey[] }
> = {
  super_admin: {
    name: "Super Admin",
    description: "Full access, including approvals and role configuration",
    permissions: ALL_PERMISSION_KEYS,
  },
  admin: {
    name: "Admin",
    description: "Administrative access to all modules and settings",
    permissions: ALL_PERMISSION_KEYS.filter((k) => !SUPER_ADMIN_ONLY.includes(k)),
  },
  manager: {
    name: "Manager",
    description: "Team leads, calls, opportunities, reports and quality reviews",
    permissions: [
      "dashboard.view",
      "leads.read.team",
      "leads.update.team",
      "leads.assign",
      "leads.confirm_conversion",
      "calls.read.team",
      "callbacks.read.team",
      "callbacks.update.team",
      "keywords.read",
      "opportunities.read.team",
      "opportunities.update.team",
      "semble.read",
      "semble.review_matches",
      "tracking.read",
      "reports.view.team",
      "reports.export",
      "quality.view.own",
      "quality.review.team",
      "users.read",
    ],
  },
  agent: {
    name: "Agent / Caller",
    description: "Own assigned leads, calls, callbacks and opportunities",
    permissions: [
      "dashboard.view",
      "leads.read.own",
      "leads.update.own",
      "calls.read.own",
      "callbacks.read.own",
      "callbacks.update.own",
      "keywords.read",
      "opportunities.read.own",
      "opportunities.update.own",
      "quality.view.own",
    ],
  },
};

const SCOPE_RANK: Record<Scope, number> = { own: 1, team: 2, all: 3 };

/**
 * Widest scope a user holds for a scoped permission base, e.g.
 * resolveScope(perms, "leads.read") -> "team". Returns null if none.
 */
export function resolveScope(granted: Iterable<string>, base: string): Scope | null {
  let best: Scope | null = null;
  for (const key of granted) {
    if (!key.startsWith(`${base}.`)) continue;
    const scope = key.slice(base.length + 1);
    if ((SCOPES as readonly string[]).includes(scope)) {
      const s = scope as Scope;
      if (!best || SCOPE_RANK[s] > SCOPE_RANK[best]) best = s;
    }
  }
  return best;
}

export function hasPermission(granted: Iterable<string>, key: PermissionKey): boolean {
  for (const g of granted) if (g === key) return true;
  return false;
}
