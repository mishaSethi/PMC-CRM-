import clsx from "clsx";
import { Stethoscope } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { MentionList, type MentionListRow } from "@/components/keywords/mention-list";
import { MentionRingsChart } from "@/components/keywords/mention-rings-chart";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { PageLoader } from "@/components/ui/page-loader";
import { can, requireUser } from "@/lib/auth/dal";
import { listServices, MENTION_PERIODS, serviceMentionStats, type ServiceCount } from "@/modules/keywords/service";

export const metadata: Metadata = { title: "Services" };

/**
 * Keywords → Services: which services callers and staff talk about on calls,
 * found by Grok in each call transcript and counted once per call, split into
 * services the clinic offers and Negative services (ones it does not offer);
 * below, the clinic's service list with each service's count.
 */
export default function ServicesPage({ searchParams }: PageProps<"/keywords/services">) {
  return (
    <>
      <PageHeader
        title="Services"
        description="Which services come up on calls, found in each call's transcript. Services the clinic does not offer are counted separately as Negative services."
        icon={Stethoscope}
      />
      <Suspense fallback={<PageLoader />}>
        <ServicesSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ServicesSection({ searchParams }: { searchParams: PageProps<"/keywords/services">["searchParams"] }) {
  const user = await requireUser();
  if (!can(user, "keywords.read")) return <AccessDenied />;
  const sp = await searchParams;
  const raw = Array.isArray(sp.days) ? sp.days[0] : sp.days;
  const period = MENTION_PERIODS.find((p) => (p.days === null ? raw === "all" : String(p.days) === raw)) ?? MENTION_PERIODS[1];
  const [groups, stats] = await Promise.all([listServices(), serviceMentionStats(period.days)]);
  const countOf = new Map(stats.offered.filter((s) => s.serviceId).map((s) => [s.serviceId!, s.mentions]));
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const { totals } = stats;

  return (
    <div className="space-y-6">
      {/* New calls are checked for services by the CRM worker as they are transcribed: keep the figures current. */}
      <AutoRefresh seconds={60} />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500">Mentions in</span>
        <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
          {MENTION_PERIODS.map((p) => (
            <Link
              key={p.label}
              href={p.days === 30 ? "/keywords/services" : `/keywords/services?days=${p.days ?? "all"}`}
              aria-current={p === period ? "true" : undefined}
              className={clsx("rounded-md px-2.5 py-1 transition", p === period ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}
            >
              {p.days ? `Last ${p.label}` : p.label}
            </Link>
          ))}
        </div>
        <span className="text-xs text-slate-500">
          · {totals.callsChecked.toLocaleString("en-GB")} transcribed calls checked, {totals.callsWithServices.toLocaleString("en-GB")} discussed a service
          {totals.waiting > 0 && `, ${totals.waiting.toLocaleString("en-GB")} waiting to be checked`}
        </span>
      </div>

      <section className="grid gap-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Service mentions</h2>
          <p className="mt-0.5 text-xs text-slate-500">Each call counts once per service. Hover a segment for its figures.</p>
          <div className="mt-4 flex justify-center">
            <MentionRingsChart
              title="Service mentions"
              emptyText="No service mentions yet"
              groups={[
                { label: "Services", color: SERVICE_COLOR, items: stats.offered },
                { label: "Negative services", color: NEGATIVE_COLOR, items: stats.notOffered },
              ]}
            />
          </div>
        </div>
        <MentionList
          title="Services"
          note="Services the clinic offers"
          rows={stats.offered.map(listRow)}
          color={SERVICE_COLOR}
          empty="No services mentioned in this period yet."
        />
        <MentionList
          title="Negative services"
          note="Asked about, but not offered by the clinic"
          rows={stats.notOffered.map(listRow)}
          color={NEGATIVE_COLOR}
          empty="No services the clinic does not offer were mentioned in this period."
        />
      </section>

      {groups.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white px-5 py-10 text-center text-sm text-slate-500 shadow-sm">No services yet.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-500">
            The clinic&apos;s services · {groups.length} categories · {total} services · figures are mentions in {period.days ? `the last ${period.label}` : "all time"}
          </p>
          <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {groups.map((g, i) => (
              <section key={g.id} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-xs font-semibold tabular-nums text-brand-700">{i + 1}</span>
                  <h2 className="flex-1 text-sm font-semibold text-slate-900">{g.name}</h2>
                  {(countOf.get(g.id) ?? 0) > 0 && (
                    <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-brand-700" title="Calls about this category in general">
                      {countOf.get(g.id)}
                    </span>
                  )}
                  <span className="text-xs text-slate-500">{g.items.length}</span>
                </div>
                {g.items.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-slate-500">No services listed.</p>
                ) : (
                  <ul className="flex flex-wrap gap-2 px-5 py-4">
                    {g.items.map((s) => (
                      <li key={s.id} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1 text-sm text-slate-700 ring-1 ring-slate-200">
                        {s.name}
                        {(countOf.get(s.id) ?? 0) > 0 && (
                          <span className="rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold tabular-nums text-white" title={`Mentioned on ${countOf.get(s.id)} call${countOf.get(s.id) === 1 ? "" : "s"}`}>
                            {countOf.get(s.id)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const SERVICE_COLOR = "var(--chart-service)";
const NEGATIVE_COLOR = "var(--chart-negative)";

/** A service's row in the ranked lists: its category, and a tag when staff named a service missing from the list. */
function listRow(r: ServiceCount): MentionListRow {
  return {
    key: r.key,
    name: r.name,
    mentions: r.mentions,
    detail: r.category && r.category !== r.name ? r.category : null,
    tag:
      r.kind === "offered" && !r.serviceId
        ? { text: "Not on the service list", title: "Staff said on the call that the clinic provides this, but it is not in the clinic's service list below" }
        : null,
  };
}
