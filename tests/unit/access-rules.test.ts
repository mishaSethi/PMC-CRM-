import { describe, expect, it } from "vitest";
import { passwordSchema } from "@/lib/auth/password-rules";
import { ALL_PERMISSION_KEYS, SYSTEM_ROLES } from "@/lib/rbac/permissions";
import {
  accountHref,
  customRoleKey,
  holdsAll,
  missingPermissions,
  permissionFieldName,
  permissionGroups,
  permissionsFromForm,
  queryValue,
  roleHref,
  rowValue,
  scopeFieldName,
  teamHref,
} from "@/modules/access/rules";
import { generateTemporaryPassword } from "@/modules/access/temp-password";

describe("permissionGroups", () => {
  const groups = permissionGroups();
  const rows = groups.flatMap((g) => g.rows);

  it("covers every permission in the catalogue exactly once", () => {
    const keys = rows.flatMap((r) => (r.kind === "single" ? [r.key] : r.options.map((o) => o.key)));
    expect([...keys].sort()).toEqual([...ALL_PERMISSION_KEYS].sort());
  });

  it("turns own/team/all permissions into one row with a scope choice", () => {
    const leadsRead = rows.find((r) => r.kind === "scoped" && r.base === "leads.read");
    expect(leadsRead).toMatchObject({ kind: "scoped", label: "View leads" });
    expect(leadsRead?.kind === "scoped" && leadsRead.options.map((o) => o.scope)).toEqual(["own", "team", "all"]);

    const reports = rows.find((r) => r.kind === "scoped" && r.base === "reports.view");
    expect(reports?.kind === "scoped" && reports.options.map((o) => o.scope)).toEqual(["team", "all"]);
  });

  it("keeps a permission with a single scope as a plain tick box", () => {
    expect(rows.find((r) => r.kind === "single" && r.key === "quality.view.own")).toBeDefined();
  });

  it("uses the Account settings page's module names", () => {
    expect(groups.find((g) => g.module === "calls")?.label).toBe("Calls & callbacks");
  });
});

describe("permissionsFromForm / rowValue", () => {
  it("reads ticked boxes and the chosen scope, and ignores unknown values", () => {
    const form = new Map<string, string>([
      [permissionFieldName("dashboard.view"), "on"],
      [scopeFieldName("leads.read"), "team"],
      [scopeFieldName("calls.read"), "everything"],
      ["perm:not.a.permission", "on"],
    ]);
    expect(permissionsFromForm((n) => form.get(n)).sort()).toEqual(["dashboard.view", "leads.read.team"]);
  });

  it("shows the widest scope a role holds", () => {
    const row = permissionGroups().flatMap((g) => g.rows).find((r) => r.kind === "scoped" && r.base === "leads.read")!;
    expect(rowValue(row, new Set(["leads.read.own", "leads.read.all"]))).toBe("all");
    expect(rowValue(row, new Set())).toBeNull();
  });

  it("round-trips every system role without losing its widest scopes", () => {
    for (const role of Object.values(SYSTEM_ROLES)) {
      const granted = new Set<string>(role.permissions);
      const form = new Map<string, string>();
      for (const row of permissionGroups().flatMap((g) => g.rows)) {
        const v = rowValue(row, granted);
        if (row.kind === "single" && v) form.set(permissionFieldName(row.key), "on");
        if (row.kind === "scoped" && typeof v === "string") form.set(scopeFieldName(row.base), v);
      }
      for (const key of permissionsFromForm((n) => form.get(n))) expect(granted.has(key)).toBe(true);
    }
  });
});

describe("holdsAll", () => {
  const admin = new Set<string>(SYSTEM_ROLES.admin.permissions);

  it("stops an Admin from handing out Super Admin access", () => {
    expect(holdsAll(admin, SYSTEM_ROLES.super_admin.permissions)).toBe(false);
    expect(missingPermissions(admin, SYSTEM_ROLES.super_admin.permissions)).toContain("roles.manage");
  });

  it("lets an Admin give the Manager and Agent roles", () => {
    expect(holdsAll(admin, SYSTEM_ROLES.manager.permissions)).toBe(true);
    expect(holdsAll(admin, SYSTEM_ROLES.agent.permissions)).toBe(true);
  });
});

describe("customRoleKey", () => {
  it("makes a readable, safe key", () => {
    expect(customRoleKey("Front desk – Harley St", "3fa2c1")).toBe("custom_front_desk_harley_st_3fa2c1");
    expect(customRoleKey("!!!", "abc123")).toBe("custom_role_abc123");
  });
});

describe("detail links", () => {
  const id = "285bacde-e8c9-4acb-94ea-e646f840a1d8";

  it("use a fixed path with the id in the query string", () => {
    expect(accountHref(id)).toBe(`/settings/accounts/view?id=${id}`);
    expect(roleHref(id, true)).toBe(`/settings/roles/view?id=${id}&created=1`);
    expect(teamHref(id)).toBe(`/settings/teams/view?id=${id}`);
  });

  it("escape anything unexpected in the id", () => {
    expect(accountHref("a&b=c")).toBe("/settings/accounts/view?id=a%26b%3Dc");
  });

  it("accept only a single query value", () => {
    expect(queryValue(id)).toBe(id);
    expect(queryValue([id, id])).toBeUndefined();
    expect(queryValue(undefined)).toBeUndefined();
  });
});

describe("generateTemporaryPassword", () => {
  it("always meets the password rules and differs each time", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = generateTemporaryPassword();
      expect(passwordSchema.safeParse(p).success).toBe(true);
      expect(p).toMatch(/^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/);
      seen.add(p);
    }
    expect(seen.size).toBe(200);
  });
});
