import { PhoneMissed } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { CallsView } from "@/components/calls/calls-view";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { requireUser } from "@/lib/auth/dal";
import { callsScope, parseCallFilters } from "@/modules/calls/service";
import { getSettings } from "@/modules/settings/service";
import { PageLoader } from "@/components/ui/page-loader";

export const metadata: Metadata = { title: "Missed Calls" };

export default function MissedCallsPage({ searchParams }: PageProps<"/calls/missed">) {
  return (
    <>
      <PageHeader
        title="Missed Calls"
        description="Incoming calls that Xelion recorded as not answered. Callback tracking will be added in the next step."
        icon={PhoneMissed}
      />
      <Suspense fallback={<PageLoader />}>
        <MissedSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MissedSection({ searchParams }: { searchParams: PageProps<"/calls/missed">["searchParams"] }) {
  const user = await requireUser();
  const scope = callsScope(user);
  if (!scope) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const filters = { ...parseCallFilters(sp, { period: "7d" }), outcome: "missed" as const, direction: "inbound" as const };
  return <CallsView user={user} scope={scope} filters={filters} timeZone={settings["general.timezone"]} basePath="/calls/missed" fixedOutcome="missed" />;
}
