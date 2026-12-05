import {
  ALL_PERMISSION_KEYS,
  PERMISSIONS,
  SCOPES,
  resolveScope,
  type PermissionKey,
  type Scope,
} from "@/lib/rbac/permissions";

/**
 * Rules for Settings › Users & access that do not touch the database, so they
 * can be unit-tested: how permissions are grouped on the Roles page, and who
 * may give which access to whom.
 */

export const SUPER_ADMIN_ROLE_KEY = "super_admin";

/** Module names, the same as on Settings › Account settings. */
export const PERMISSION_MODULE_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  leads: "Leads",
  calls: "Calls & callbacks",
  keywords: "Keywords",
  opportunities: "Missed opportunities",
  semble: "Semble",
  tracking: "Tracking",
  reports: "Reports",
  quality: "Call quality",
  users: "Users & teams",
  settings: "Settings & compliance",
};

export const SCOPE_LABELS: Record<Scope, string> = { own: "Own", team: "Team", all: "All" };

/** Labels for scoped permissions whose descriptions are not written as "<what> – <scope>". */
const SCOPED_ROW_LABELS: Record<string, string> = {
  "reports.view": "View reports",
  "quality.review": "Review quality assessments",
};

export type PermissionRow =
  | { kind: "single"; key: PermissionKey; label: string }
  | { kind: "scoped"; base: string; label: string; options: { scope: Scope; key: PermissionKey }[] };

export type PermissionGroup = { module: string; label: string; rows: PermissionRow[] };

function splitScope(key: string): { base: string; scope: Scope } | null {
  const dot = key.lastIndexOf(".");
  const scope = key.slice(dot + 1);
  return dot > 0 && (SCOPES as readonly string[]).includes(scope) ? { base: key.slice(0, dot), scope: scope as Scope } : null;
}

/**
 * The permission catalogue as shown on the Roles page: grouped by module, in
 * catalogue order. A permission that comes in several scopes (own / team / all)
 * becomes one row with a choice of scope, because only the widest one counts.
 */
export function permissionGroups(keys: readonly PermissionKey[] = ALL_PERMISSION_KEYS): PermissionGroup[] {
  const byBase = new Map<string, PermissionKey[]>();
  for (const key of keys) {
    const s = splitScope(key);
    if (s) byBase.set(s.base, [...(byBase.get(s.base) ?? []), key]);
  }

  const groups = new Map<string, PermissionGroup>();
  const doneBases = new Set<string>();
  for (const key of keys) {
    const { module, description } = PERMISSIONS[key];
    let group = groups.get(module);
    if (!group) {
      group = { module, label: PERMISSION_MODULE_LABELS[module] ?? module, rows: [] };
      groups.set(module, group);
    }

    const s = splitScope(key);
    const siblings = s ? (byBase.get(s.base) ?? []) : [];
    if (s && siblings.length > 1) {
      if (doneBases.has(s.base)) continue;
      doneBases.add(s.base);
      const options = siblings
        .map((k) => ({ scope: splitScope(k)!.scope, key: k }))
        .sort((a, b) => SCOPES.indexOf(a.scope) - SCOPES.indexOf(b.scope));
      group.rows.push({ kind: "scoped", base: s.base, label: SCOPED_ROW_LABELS[s.base] ?? description.split(" – ")[0], options });
    } else {
      group.rows.push({ kind: "single", key, label: description });
    }
  }
  return [...groups.values()];
}

/** Form field names used by the Roles page's permission list. */
export const permissionFieldName = (key: PermissionKey) => `perm:${key}`;
export const scopeFieldName = (base: string) => `scope:${base}`;

/** For each row, what a role currently has: ticked, or the widest scope held (null = none). */
export function rowValue(row: PermissionRow, granted: ReadonlySet<string>): boolean | Scope | null {
  if (row.kind === "single") return granted.has(row.key);
  return resolveScope(
    row.options.map((o) => o.key).filter((k) => granted.has(k)),
    row.base,
  );
}

/** Reads the permission list back from a submitted Roles form. Unknown values are ignored. */
export function permissionsFromForm(get: (name: string) => unknown): PermissionKey[] {
  const out: PermissionKey[] = [];
  for (const group of permissionGroups()) {
    for (const row of group.rows) {
      if (row.kind === "single") {
        if (get(permissionFieldName(row.key)) === "on") out.push(row.key);
      } else {
        const chosen = get(scopeFieldName(row.base));
        const option = row.options.find((o) => o.scope === chosen);
        if (option) out.push(option.key);
      }
    }
  }
  return out;
}

/**
 * Nobody may hand out access they do not have themselves. Used when giving a
 * user a role, when editing a role's permissions, and when changing a user
 * (an Admin may not edit, reset or deactivate a Super Admin).
 */
export function holdsAll(actorPermissions: ReadonlySet<string>, wanted: Iterable<string>): boolean {
  for (const p of wanted) if (!actorPermissions.has(p)) return false;
  return true;
}

/** Permissions in `wanted` that the actor does not hold, for error messages. */
export function missingPermissions(actorPermissions: ReadonlySet<string>, wanted: Iterable<string>): string[] {
  return [...wanted].filter((p) => !actorPermissions.has(p));
}

/** Stable key for a new custom role, e.g. "Front desk" -> "custom_front_desk_3fa2c1". */
export function customRoleKey(name: string, suffix: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return `custom_${slug || "role"}_${suffix}`;
}

// ------------------------------------------------------------------ links

/*
 * Detail pages take the id in the query string (/settings/accounts/view?id=…),
 * not as a dynamic [id] segment. The CRM layout's sidebar and top bar read the
 * pathname outside <Suspense>, which a dynamic segment would turn into a
 * blocking route (and a failed `next build`) under Cache Components.
 */
const detailHref = (section: string, id: string, created?: boolean) =>
  `/settings/${section}/view?id=${encodeURIComponent(id)}${created ? "&created=1" : ""}`;

export const accountHref = (id: string, created?: boolean) => detailHref("accounts", id, created);
export const roleHref = (id: string, created?: boolean) => detailHref("roles", id, created);
export const teamHref = (id: string, created?: boolean) => detailHref("teams", id, created);

/** A single query-string value, or undefined when it is missing or repeated. */
export const queryValue = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : undefined);
