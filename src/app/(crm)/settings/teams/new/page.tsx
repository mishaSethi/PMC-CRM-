import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { NewTeamForm } from "../team-forms";

export const metadata: Metadata = { title: "New team" };

export default function NewTeamPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={2} />}>
      <NewTeam />
    </Suspense>
  );
}

async function NewTeam() {
  const user = await requireUser();
  if (!can(user, "teams.manage")) return <AccessDenied />;
  return <NewTeamForm />;
}
