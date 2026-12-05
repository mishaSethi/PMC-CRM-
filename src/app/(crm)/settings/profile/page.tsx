import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsPanelSkeleton } from "@/components/settings/panel";
import { can, requireUser, toUserView } from "@/lib/auth/dal";
import { ProfileForms } from "./profile-forms";

export const metadata: Metadata = { title: "Profile information" };

export default function ProfilePage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={4} />}>
      <ProfileSection />
    </Suspense>
  );
}

async function ProfileSection() {
  const user = await requireUser();
  return <ProfileForms user={toUserView(user)} canEditEmail={can(user, "users.manage")} />;
}
