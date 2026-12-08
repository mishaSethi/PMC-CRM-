import {
  AudioLines,
  Bell,
  Building2Icon,
  Database,
  DatabaseBackup,
  IdCard,
  KeyRound,
  KeySquare,
  LockKeyhole,
  PhoneCall,
  Plug,
  ServerCog,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2Icon,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import type { PermissionKey } from "@/lib/rbac/permissions";

export type SettingsSection = {
  slug: string;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Shown only to users holding at least one of these permissions. Omitted = every signed-in user. */
  permission?: PermissionKey | PermissionKey[];
};

export type SettingsGroup = {
  /** Anchor on the Settings home page, e.g. /settings#integrations. */
  id: string;
  title: string;
  /** One line under the group title on the Settings home page. */
  description: string;
  icon: LucideIcon;
  sections: SettingsSection[];
};

/**
 * Every Settings page, grouped as on the Settings home page (/settings). A page
 * the user has no permission for is hidden, and a group left empty disappears.
 */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: "account",
    title: "Your account",
    description: "Your own profile, sign-in and alerts.",
    icon: UserRound,
    sections: [
      { slug: "profile", label: "Profile information", description: "Your name and profile picture", icon: UserRound },
      { slug: "account", label: "Account settings", description: "Email, role and account details", icon: IdCard },
      { slug: "password", label: "Password", description: "Change your password", icon: KeyRound },
      { slug: "security", label: "Security", description: "Signed-in devices and two-step sign-in", icon: ShieldCheck },
      { slug: "notifications", label: "Notifications", description: "What you want to be told about", icon: Bell },
    ],
  },
  {
    id: "access",
    title: "Users & access",
    description: "Who can sign in to the CRM, and what each person can see and do.",
    icon: LockKeyhole,
    sections: [
      {
        slug: "accounts",
        label: "Users",
        description: "CRM sign-in accounts, their role and status",
        icon: UserCog,
        permission: ["users.read", "users.manage"],
      },
      {
        slug: "roles",
        label: "Roles & permissions",
        description: "What each role can see and do",
        icon: KeySquare,
        permission: ["users.read", "roles.manage"],
      },
      {
        slug: "teams",
        label: "Teams",
        description: "Groups of staff and who manages them",
        icon: UsersRound,
        permission: ["users.read", "teams.manage"],
      },
    ],
  },
  {
    id: "clinic",
    title: "Clinic-wide",
    description: "Staff and phone lines, opening hours and rules for the whole clinic.",
    icon: Building2Icon,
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
    ],
  },
  {
    id: "integrations",
    title: "Integrations",
    description: "The outside systems the CRM connects to.",
    icon: Plug,
    sections: [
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
      {
        slug: "assemblyai",
        label: "AssemblyAI transcription",
        description: "Call transcripts, worker status, usage and log",
        icon: AudioLines,
        permission: "settings.manage",
      },
      {
        slug: "grok",
        label: "Grok AI analysis",
        description: "Call summaries, opportunity scores, usage and log",
        icon: Sparkles,
        permission: "settings.manage",
      },
    ],
  },
  {
    id: "data",
    title: "Data administration",
    description: "Housekeeping for the CRM's records.",
    icon: DatabaseBackup,
    sections: [
      {
        slug: "recycle-bin",
        label: "Recycle bin",
        description: "Deleted records, to restore or remove for good",
        icon: Trash2Icon,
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

/** The groups and sections a user may see, in display order. Empty groups are left out. */
export function visibleSettingsGroups(has: (p: PermissionKey) => boolean): SettingsGroup[] {
  return SETTINGS_GROUPS.map((g) => ({ ...g, sections: g.sections.filter((s) => canSeeSection(s, has)) })).filter(
    (g) => g.sections.length > 0,
  );
}

export const ALL_SETTINGS_SECTIONS = SETTINGS_GROUPS.flatMap((g) => g.sections);

export function findSettingsSection(slug: string): SettingsSection | undefined {
  return ALL_SETTINGS_SECTIONS.find((s) => s.slug === slug);
}

/** The section a Settings URL belongs to, e.g. /settings/roles/abc -> Roles & permissions. */
export function findSettingsSectionForPath(pathname: string): SettingsSection | undefined {
  const [, root, slug] = pathname.split("/");
  return root === "settings" && slug ? findSettingsSection(slug) : undefined;
}
