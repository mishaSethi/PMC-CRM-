import { KeyRound, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { InfoRow, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { buttonClass } from "@/components/ui/styles";
import { requireUser } from "@/lib/auth/dal";
import { formatDate, formatDateTime } from "@/lib/format";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { getAccountDetails } from "@/modules/account/service";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Account settings" };

const MODULE_LABELS: Record<string, string> = {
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

export default function AccountPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={5} />}>
      <AccountSection />
    </Suspense>
  );
}

async function AccountSection() {
  const user = await requireUser();
  const [details, settings] = await Promise.all([getAccountDetails(user.id), getSettings()]);
  const tz = settings["general.timezone"];

  // Group the user's permissions by module for a readable "what can I do" list.
  const byModule = new Map<string, string[]>();
  for (const key of user.permissions) {
    const def = PERMISSIONS[key as keyof typeof PERMISSIONS];
    if (!def) continue;
    byModule.set(def.module, [...(byModule.get(def.module) ?? []), def.description]);
  }

  return (
    <>
      <SettingsPanel
        title="Account"
        description="Your sign-in details and account status."
        footer={
          <>
            <Link href="/settings/profile" className={buttonClass("secondary")}>
              <UserRound className="size-4" aria-hidden /> Edit profile
            </Link>
            <Link href="/settings/password" className={buttonClass("secondary")}>
              <KeyRound className="size-4" aria-hidden /> Change password
            </Link>
          </>
        }
      >
        <dl className="divide-y divide-slate-100">
          <InfoRow label="Name">{user.name}</InfoRow>
          <InfoRow label="Email (sign-in)">{user.email}</InfoRow>
          <InfoRow label="Role">{user.roles.map((r) => r.name).join(", ") || "No role assigned"}</InfoRow>
          <InfoRow label="Teams">
            {details.teams.length > 0
              ? details.teams.map((t) => `${t.name}${t.memberRole === "manager" ? " (manager)" : ""}`).join(", ")
              : "Not in a team yet"}
          </InfoRow>
          <InfoRow label="Status">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
              <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden /> Active
            </span>
          </InfoRow>
          <InfoRow label="Account created">{formatDate(user.createdAt, tz)}</InfoRow>
          <InfoRow label="Last sign-in">{formatDateTime(user.lastLoginAt, tz)}</InfoRow>
          <InfoRow label="Password last changed">{formatDateTime(details.passwordChangedAt, tz)}</InfoRow>
        </dl>
      </SettingsPanel>

      <SettingsPanel title="What you can access" description="Set by your role. Ask an administrator if something is missing.">
        {byModule.size === 0 ? (
          <p className="text-sm text-slate-500">Your account has no permissions yet.</p>
        ) : (
          <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {[...byModule].map(([module, items]) => (
              <div key={module}>
                <dt className="text-sm font-semibold text-slate-900">{MODULE_LABELS[module] ?? module}</dt>
                <dd>
                  <ul className="mt-1.5 space-y-1 text-sm text-slate-600">
                    {items.map((i) => (
                      <li key={i} className="flex gap-2">
                        <span className="mt-2 size-1 shrink-0 rounded-full bg-brand-500" aria-hidden />
                        {i}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </SettingsPanel>
    </>
  );
}
