import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsPanelSkeleton } from "@/components/settings/panel";
import { requireUser } from "@/lib/auth/dal";
import { getNotificationPrefs } from "@/modules/account/service";
import { notificationTypesFor } from "@/modules/preferences/notifications";
import { NotificationsForm } from "./notifications-form";

export const metadata: Metadata = { title: "Notifications" };

export default function NotificationsPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={5} />}>
      <NotificationsSection />
    </Suspense>
  );
}

async function NotificationsSection() {
  const user = await requireUser();
  const prefs = await getNotificationPrefs(user.id);
  const options = notificationTypesFor(user.permissions).map((t) => ({ key: t.key, label: t.label, enabled: prefs[t.key] }));
  return <NotificationsForm options={options} />;
}
