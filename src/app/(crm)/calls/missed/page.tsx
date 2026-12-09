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
        description="Incoming calls nobody answered, and what happened next: whether the clinic called back or the caller rang again and got through. Hover over a callback status to see the call log."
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
  return <CallsView user={user} scope={scope} filters={filters} timeZone={settings["general.timezone"]} basePath="/calls/missed" fixedOutcome="missed" openPatient={(Array.isArray(sp.patient) ? sp.patient[0] : sp.patient)?.slice(0, 40) || undefined} openCall={(Array.isArray(sp.call) ? sp.call[0] : sp.call)?.slice(0, 40) || undefined} />;
}
