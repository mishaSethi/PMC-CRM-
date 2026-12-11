import { PhoneCall } from "lucide-react";
import { withStoredRange } from "@/lib/date-range-server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { CallsView } from "@/components/calls/calls-view";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { requireUser } from "@/lib/auth/dal";
import { callsScope, parseCallFilters } from "@/modules/calls/service";
import { resolveSearch } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { PageLoader } from "@/components/ui/page-loader";

export const metadata: Metadata = { title: "All Calls" };

/** All Calls: every call imported from Xelion, with numbers, results and recordings. */
export default function AllCallsPage({ searchParams }: PageProps<"/calls">) {
  return (
    <>
      <PageHeader
        title="All Calls"
        description="All calls from Xelion – who called, which clinic number and line, the result and the recording. Recordings play straight from Xelion and are not stored in the CRM."
        icon={PhoneCall}
      />
      <Suspense fallback={<PageLoader />}>
        <AllCallsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function AllCallsSection({ searchParams }: { searchParams: PageProps<"/calls">["searchParams"] }) {
  const user = await requireUser();
  const scope = callsScope(user);
  if (!scope) return <AccessDenied />;
  const [raw, settings] = await Promise.all([searchParams, getSettings()]);
  // Search text is never kept in the URL: ?s=<code> stands for it.
  const { sp, s } = await resolveSearch(user.id, "/calls", raw);
  const patient = (Array.isArray(sp.patient) ? sp.patient[0] : sp.patient)?.slice(0, 100) || undefined;
  return <CallsView user={user} scope={scope} filters={parseCallFilters(await withStoredRange(sp))} timeZone={settings["general.timezone"]} basePath="/calls" search={s} showBooking openPatient={patient} openCall={(Array.isArray(sp.call) ? sp.call[0] : sp.call)?.slice(0, 40) || undefined} />;
}
