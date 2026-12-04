import { Bell, Database, IdCard, KeyRound, PhoneCall, ServerCog, ShieldCheck, SlidersHorizontal, UserRound, Users, type LucideIcon } from "lucide-react";
import type { PermissionKey } from "@/lib/rbac/permissions";

export type SettingsSection = {
  slug: string;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Shown only to users holding at least one of these permissions. Omitted = every signed-in user. */
  permission?: PermissionKey | PermissionKey[];
};

export const SETTINGS_GROUPS: { title: string; sections: SettingsSection[] }[] = [
  {
    title: "Your account",
    sections: [
      { slug: "profile", label: "Profile information", description: "Your name and profile picture", icon: UserRound },
      { slug: "account", label: "Account settings", description: "Email, role and account details", icon: IdCard },
      { slug: "password", label: "Password", description: "Change your password", icon: KeyRound },
      { slug: "security", label: "Security", description: "Signed-in devices and two-step sign-in", icon: ShieldCheck },
      { slug: "notifications", label: "Notifications", description: "What you want to be told about", icon: Bell },
    ],
  },
  {
    title: "Clinic-wide",
    sections: [
      {
        slug: "users",
        label: "User management",
        description: "Staff, phone lines and clinic numbers from Xelion",
        icon: Users,
        permission: ["users.read", "users.manage"],
      },
      {
        slug: "general",
        label: "General settings",
        description: "Time zone and opening hours",
        icon: SlidersHorizontal,
        permission: "settings.manage",
      },
      {
        slug: "system",
        label: "System preferences",
        description: "Callback, lead, transcript and quality rules",
        icon: ServerCog,
        permission: "settings.manage",
      },
      {
        slug: "xelion",
        label: "Xelion integration",
        description: "Call history sync, recordings and connection status",
        icon: PhoneCall,
        permission: "settings.manage",
      },
      {
        slug: "semble",
        label: "Semble integration",
        description: "Read-only patient and booking sync from Semble",
        icon: Database,
        permission: "settings.manage",
      },
    ],
  },
];

/** Whether a user with these permissions may see a section. */
export function canSeeSection(section: SettingsSection, has: (p: PermissionKey) => boolean): boolean {
  if (!section.permission) return true;
  return (Array.isArray(section.permission) ? section.permission : [section.permission]).some(has);
}

export const ALL_SETTINGS_SECTIONS = SETTINGS_GROUPS.flatMap((g) => g.sections);

export function findSettingsSection(slug: string): SettingsSection | undefined {
  return ALL_SETTINGS_SECTIONS.find((s) => s.slug === slug);
}
