import { Target } from "lucide-react";
import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { OpportunitiesView } from "@/components/opportunities/opportunities-view";
import { PageHeader } from "@/components/page-header";
import { PageLoader } from "@/components/ui/page-loader";
import { requireUser } from "@/lib/auth/dal";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Missed Opportunities" };

/** Missed Opportunities: every opportunity in one list, filtered by priority (Priority / Medium / Low). */
export default function OpportunitiesPage({ searchParams }: PageProps<"/opportunities">) {
  return (
    <>
      <PageHeader
        title="Missed Opportunities"
        description="Answered calls that did not book, scored by the AI on how likely the caller is to book with a good follow-up. Each one is given a priority automatically: Priority (score 70+), Medium (40–69) or Low (1–39)."
        icon={Target}
      />
      <Suspense fallback={<PageLoader />}>
        <Section searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Section({ searchParams }: { searchParams: PageProps<"/opportunities">["searchParams"] }) {
  const user = await requireUser();
  await io();
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  return <OpportunitiesView user={user} sp={sp} timeZone={settings["general.timezone"]} />;
}
