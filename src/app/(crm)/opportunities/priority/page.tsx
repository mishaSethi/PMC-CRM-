import { Target } from "lucide-react";
import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { OpportunitiesView } from "@/components/opportunities/opportunities-view";
import { PageHeader } from "@/components/page-header";
import { PageLoader } from "@/components/ui/page-loader";
import { requireUser } from "@/lib/auth/dal";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Priority Missed Opportunities" };

export default function PriorityPage({ searchParams }: PageProps<"/opportunities/priority">) {
  return (
    <>
      <PageHeader title="Priority Missed Opportunities" description="Answered calls that did not book and that the AI scores 70 or more – the callers most likely to book with a good follow-up." icon={Target} />
      <Suspense fallback={<PageLoader />}>
        <Section searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Section({ searchParams }: { searchParams: PageProps<"/opportunities/priority">["searchParams"] }) {
  const user = await requireUser();
  await io();
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  return <OpportunitiesView user={user} basePath="/opportunities/priority" min={70} max={100} sp={sp} timeZone={settings["general.timezone"]} />;
}
