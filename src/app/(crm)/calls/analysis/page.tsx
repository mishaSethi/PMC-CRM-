import { BarChart3 } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { CallsAnalysis } from "@/components/calls/calls-analysis";
import { CallsView } from "@/components/calls/calls-view";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { requireUser } from "@/lib/auth/dal";
import { callsScope, parseCallFilters } from "@/modules/calls/service";
import { resolveSearch } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { PageLoader } from "@/components/ui/page-loader";

export const metadata: Metadata = { title: "Call Analysis" };

/** Call Analysis: key figures, calls over time, results, clinic lines and staff (the call list is on All Calls). */
export default function CallAnalysisPage({ searchParams }: PageProps<"/calls/analysis">) {
  return (
    <>
      <PageHeader
        title="Call Analysis"
        description="Call analysis for every incoming and outgoing call from Xelion, matched with Semble bookings."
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
  const [raw, settings] = await Promise.all([searchParams, getSettings()]);
  // Search text is never kept in the URL: ?s=<code> stands for it.
  const { sp, s } = await resolveSearch(user.id, "/calls/analysis", raw);
  const filters = parseCallFilters(sp);
  const timeZone = settings["general.timezone"];
  // Staff member details popup (?member=<Xelion user>) and links from it, keeping the page's filters.
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const kept = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (k !== "member" && k !== "call" && one(v)) kept.set(k, one(v)!);
  const link = (extra: Record<string, string>) => {
    const p = new URLSearchParams(kept);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    const q = p.toString();
    return q ? `/calls/analysis?${q}` : "/calls/analysis";
  };
  const member = one(raw.member)?.slice(0, 80) || undefined;
  return (
    <CallsView
      user={user}
      scope={scope}
      filters={filters}
      timeZone={timeZone}
      basePath="/calls/analysis"
      search={s}
      hideList
      openCall={(Array.isArray(sp.call) ? sp.call[0] : sp.call)?.slice(0, 40) || undefined}
      insights={
        <Suspense fallback={<AnalysisSkeleton />}>
          <CallsAnalysis
            user={user}
            scope={scope}
            filters={filters}
            timeZone={timeZone}
            openMember={member}
            memberHref={(ref) => link(ref ? { member: ref } : {})}
            callHref={(id) => link({ call: id })}
          />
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
