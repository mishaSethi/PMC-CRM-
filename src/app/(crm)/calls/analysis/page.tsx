import { BarChart3 } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { CallsAnalysis } from "@/components/calls/calls-analysis";
import { CallsView } from "@/components/calls/calls-view";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { requireUser } from "@/lib/auth/dal";
import { callsScope, parseCallFilters } from "@/modules/calls/service";
import { getSettings } from "@/modules/settings/service";
import { PageLoader } from "@/components/ui/page-loader";

export const metadata: Metadata = { title: "Call Analysis" };

/** Call Analysis: key figures (key figures, calls over time, results, clinic lines, staff) and the full call list. */
export default function CallAnalysisPage({ searchParams }: PageProps<"/calls/analysis">) {
  return (
    <>
      <PageHeader
        title="Call Analysis"
        description="Call analysis for every incoming and outgoing call from Xelion, matched with Semble bookings – followed by each call with its result, who handled it and the recording."
        icon={BarChart3}
      />
      <Suspense fallback={<PageLoader />}>
        <AnalysisSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function AnalysisSection({ searchParams }: { searchParams: PageProps<"/calls/analysis">["searchParams"] }) {
  const user = await requireUser();
  const scope = callsScope(user);
  if (!scope) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const filters = parseCallFilters(sp);
  const timeZone = settings["general.timezone"];
  return (
    <CallsView
      user={user}
      scope={scope}
      filters={filters}
      timeZone={timeZone}
      basePath="/calls/analysis"
      openCall={(Array.isArray(sp.call) ? sp.call[0] : sp.call)?.slice(0, 40) || undefined}
      insights={
        <Suspense fallback={<AnalysisSkeleton />}>
          <CallsAnalysis user={user} scope={scope} filters={filters} timeZone={timeZone} />
        </Suspense>
      }
    />
  );
}

function AnalysisSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-100" />
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-5">
        <div className="h-96 animate-pulse rounded-2xl bg-slate-100 xl:col-span-3" />
        <div className="h-96 animate-pulse rounded-2xl bg-slate-100 xl:col-span-2" />
      </div>
    </div>
  );
}
