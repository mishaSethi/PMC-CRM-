import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { getBusinessHours, getSettings } from "@/modules/settings/service";
import { GeneralSettingsForm } from "./general-form";

export const metadata: Metadata = { title: "General settings" };

export default function GeneralSettingsPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={8} />}>
      <GeneralSection />
    </Suspense>
  );
}

async function GeneralSection() {
  const user = await requireUser();
  if (!can(user, "settings.manage")) return <AccessDenied />;
  const [settings, hours] = await Promise.all([getSettings(), getBusinessHours()]);
  return (
    <GeneralSettingsForm
      timezone={settings["general.timezone"]}
      timezones={Intl.supportedValuesOf("timeZone")}
      hours={hours}
    />
  );
}
