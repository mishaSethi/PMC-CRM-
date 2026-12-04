import { Settings } from "lucide-react";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { ALL_SETTINGS_SECTIONS, canSeeSection } from "@/components/settings/sections";
import { SettingsNav } from "@/components/settings/settings-nav";
import { requireUser } from "@/lib/auth/dal";

export default function SettingsLayout({ children }: LayoutProps<"/settings">) {
  return (
    <>
      <PageHeader title="Settings" description="Manage your account and, if you are an administrator, clinic-wide settings." icon={Settings} />
      <div className="grid gap-8 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <Suspense fallback={<div className="h-72 animate-pulse rounded-2xl bg-slate-100" />}>
          <SettingsNavForUser />
        </Suspense>
        <div className="min-w-0 space-y-6">{children}</div>
      </div>
    </>
  );
}

async function SettingsNavForUser() {
  const user = await requireUser();
  const allowed = ALL_SETTINGS_SECTIONS.filter((s) => canSeeSection(s, (p) => user.permissions.has(p))).map((s) => s.slug);
  return <SettingsNav allowed={allowed} />;
}
