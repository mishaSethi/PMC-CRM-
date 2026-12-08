import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_SETTINGS_SECTIONS,
  SETTINGS_GROUPS,
  findSettingsSectionForPath,
  visibleSettingsGroups,
} from "@/components/settings/sections";
import { SYSTEM_ROLES, type PermissionKey } from "@/lib/rbac/permissions";

const groupOf = (title: string) => SETTINGS_GROUPS.find((g) => g.title === title);
const slugs = (title: string) => groupOf(title)?.sections.map((s) => s.slug);
const seenBy = (permissions: PermissionKey[]) =>
  visibleSettingsGroups((p) => permissions.includes(p)).map((g) => g.title);

describe("Settings home groups", () => {
  it("are shown in this order", () => {
    expect(SETTINGS_GROUPS.map((g) => g.title)).toEqual([
      "Your account",
      "Users & access",
      "Clinic-wide",
      "Integrations",
      "Data administration",
    ]);
  });

  it("each have a unique, URL-safe anchor for the jump bar", () => {
    const ids = SETTINGS_GROUPS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  it("keep the integrations together, at their existing addresses and permissions", () => {
    expect(slugs("Clinic-wide")).toEqual(["users", "general", "system"]);
    expect(slugs("Integrations")).toEqual(["xelion", "semble", "assemblyai", "grok"]);
    for (const s of groupOf("Integrations")!.sections) expect(s.permission).toBe("settings.manage");
  });

  it("put the recycle bin under Data administration, for administrators only", () => {
    expect(slugs("Data administration")).toEqual(["recycle-bin"]);
    expect(findSettingsSectionForPath("/settings/recycle-bin")?.label).toBe("Recycle bin");
    expect(groupOf("Data administration")!.sections[0].permission).toBe("settings.manage");
  });

  it("link only to pages that exist, each once", () => {
    const all = ALL_SETTINGS_SECTIONS.map((s) => s.slug);
    expect(new Set(all).size).toBe(all.length);
    for (const slug of all) {
      expect(existsSync(path.join(process.cwd(), "src", "app", "(crm)", "settings", slug, "page.tsx")), slug).toBe(true);
    }
  });

  it("show an Agent only their own account, and a Super Admin everything", () => {
    expect(seenBy(SYSTEM_ROLES.agent.permissions)).toEqual(["Your account"]);
    expect(seenBy(SYSTEM_ROLES.super_admin.permissions)).toEqual(SETTINGS_GROUPS.map((g) => g.title));
  });
});
