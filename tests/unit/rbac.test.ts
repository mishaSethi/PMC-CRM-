import { describe, expect, it } from "vitest";
import {
  ALL_PERMISSION_KEYS,
  hasPermission,
  resolveScope,
  SYSTEM_ROLES,
} from "@/lib/rbac/permissions";

describe("resolveScope", () => {
  it("returns the widest scope held", () => {
    expect(resolveScope(["leads.read.own", "leads.read.team"], "leads.read")).toBe("team");
    expect(resolveScope(["leads.read.all", "leads.read.own"], "leads.read")).toBe("all");
  });

  it("returns null when the base is not granted", () => {
    expect(resolveScope(["calls.read.all"], "leads.read")).toBeNull();
  });

  it("does not confuse bases that share a prefix", () => {
    expect(resolveScope(["leads.read.all"], "leads.re")).toBeNull();
    expect(resolveScope(["leads.readers.all"], "leads.read")).toBeNull();
  });
});

describe("system roles", () => {
  it("only reference permissions that exist in the catalogue", () => {
    for (const role of Object.values(SYSTEM_ROLES)) {
      for (const p of role.permissions) expect(ALL_PERMISSION_KEYS).toContain(p);
    }
  });

  it("restrict agents to their own records", () => {
    const agent = SYSTEM_ROLES.agent.permissions;
    for (const base of ["leads.read", "calls.read", "callbacks.read", "opportunities.read"]) {
      expect(resolveScope(agent, base)).toBe("own");
    }
    expect(hasPermission(agent, "reports.export")).toBe(false);
    expect(hasPermission(agent, "users.manage")).toBe(false);
    expect(hasPermission(agent, "semble.read")).toBe(false);
  });

  it("give managers team scope but no approvals", () => {
    const manager = SYSTEM_ROLES.manager.permissions;
    expect(resolveScope(manager, "leads.read")).toBe("team");
    expect(hasPermission(manager, "processors.approve")).toBe(false);
    expect(hasPermission(manager, "retention.approve")).toBe(false);
  });

  it("reserve approvals for super admins", () => {
    expect(hasPermission(SYSTEM_ROLES.admin.permissions, "processors.approve")).toBe(false);
    expect(hasPermission(SYSTEM_ROLES.super_admin.permissions, "processors.approve")).toBe(true);
  });
});
