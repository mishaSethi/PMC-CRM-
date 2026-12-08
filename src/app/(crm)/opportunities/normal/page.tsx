import { Target } from "lucide-react";
import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { OpportunitiesView } from "@/components/opportunities/opportunities-view";
import { PageHeader } from "@/components/page-header";
import { PageLoader } from "@/components/ui/page-loader";
import { requireUser } from "@/lib/auth/dal";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Normal Missed Opportunities" };

export default function NormalPage({ searchParams }: PageProps<"/opportunities/normal">) {
  return (
    <>
      <PageHeader title="Normal Missed Opportunities" description="Answered calls that did not book and that the AI scores 40–69 – worth a follow-up when there is time." icon={Target} />
      <Suspense fallback={<PageLoader />}>
        <Section searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Section({ searchParams }: { searchParams: PageProps<"/opportunities/normal">["searchParams"] }) {
  const user = await requireUser();
  await io();
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  return <OpportunitiesView user={user} basePath="/opportunities/normal" min={40} max={69} sp={sp} timeZone={settings["general.timezone"]} />;
}
