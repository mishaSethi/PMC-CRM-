import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, MapPin, Stethoscope } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CallDialog } from "@/components/calls/call-dialog";
import { DialogLoading } from "@/components/semble/patient-dialog";
import { buttonClass } from "@/components/ui/styles";
import { formatDateTime } from "@/lib/format";
import { SAID_BY } from "@/modules/competitors/contract";
import { MentionBoard, type BoardRow } from "@/components/keywords/mention-board";
import { MentionRingsChart } from "@/components/keywords/mention-rings-chart";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { PageLoader } from "@/components/ui/page-loader";
import { can, requireUser } from "@/lib/auth/dal";
import { moveServiceAction } from "@/modules/keywords/actions";
import { SERVICE_KINDS, serviceKey, type ServiceKind } from "@/modules/keywords/contract";
import {
  listServiceCalls,
  listServiceMentions,
  listServices,
  parseServiceMentionFilters,
  SERVICE_MENTIONS_PAGE_SIZE,
  serviceMentionStats,
  servicesMarkedNotOffered,
  type ServiceCount,
  type ServiceMentionRow,
} from "@/modules/keywords/service";
import { getSettings } from "@/modules/settings/service";
import { DateRangePicker } from "@/components/calls/date-range-picker";
import { rangeBounds, rangeLabel, rangeParams } from "@/lib/date-range";
import { pageRange } from "@/lib/date-range-server";
import { todayIn } from "@/lib/dates";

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
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  // The CRM-wide date range: calls made in it (URL, else the one chosen in another module, else the last 30 days).
  const timeZone = settings["general.timezone"];
  const today = todayIn(timeZone);
  const range = await pageRange(sp, { period: "30d" });
  const periodText = rangeLabel(range);
  const bounds = rangeBounds(range, today, timeZone);
  const f = { ...parseServiceMentionFilters(sp), ...bounds };
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const highlight = one("mention");
  const openCall = one("call")?.slice(0, 40);
  const [groups, stats, notOffered, serviceCalls, mentions] = await Promise.all([
    listServices(),
    serviceMentionStats(bounds),
    servicesMarkedNotOffered(),
    listServiceCalls(user, bounds),
    // The per-call list opens only for a picked service.
    f.service ? listServiceMentions(user, f) : Promise.resolve(null),
  ]);
  const href = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const base = { ...rangeParams(range), service: f.service, kind: f.kind, page: f.page > 1 ? f.page : undefined, ...extra };
    for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== "") p.set(k, String(v));
    const q = p.toString();
    return q ? `/keywords/services?${q}` : "/keywords/services";
  };
  // Rows in the ranked lists open that service's calls (only for users who can see calls).
  const rowHref = serviceCalls ? (r: ServiceCount) => href({ service: r.key, kind: undefined, page: undefined }) + "#mentions" : undefined;
  const selected = serviceCalls?.find((c) => c.key === f.service);
  const pages = mentions ? Math.max(1, Math.ceil(mentions.total / SERVICE_MENTIONS_PAGE_SIZE)) : 1;
  const kinds: [ServiceKind | undefined, string][] = [[undefined, "All mentions"], ...(Object.entries(SERVICE_KINDS) as [ServiceKind, string][])];
  const isNotOffered = (name: string) => notOffered.has(serviceKey(name));
  const countOf = new Map(stats.offered.filter((s) => s.serviceId).map((s) => [s.serviceId!, s.mentions]));
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const { totals } = stats;

  return (
    <div className="space-y-6">
      {/* New calls are checked for services by the CRM worker as they are transcribed: keep the figures current. */}
      <AutoRefresh seconds={60} />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500">Mentions in</span>
        <DateRangePicker value={rangeParams(range)} label={periodText} today={today} heading="" />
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
        <MentionBoard
          canMove={can(user, "keywords.manage")}
          move={moveServiceAction}
          lists={[
            {
              id: "offered",
              title: "Services",
              note: "Services the clinic offers",
              rows: stats.offered.map((r) => listRow(r, rowHref)),
              color: SERVICE_COLOR,
              empty: "No services mentioned in this period yet.",
              hint: "Drop here: Private Medical Clinic provides this service",
            },
            {
              id: "not_offered",
              title: "Negative services",
              note: "Asked about, but not offered by the clinic",
              rows: stats.notOffered.map((r) => listRow(r, rowHref)),
              color: NEGATIVE_COLOR,
              empty: "No services the clinic does not offer were mentioned in this period.",
              hint: "Drop here: the clinic does not offer this service",
            },
          ]}
        />
      </section>

      {serviceCalls && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">Services discussed on calls</h2>
          {serviceCalls.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No services found on calls in this period yet.</p>
          ) : (
            <ul className="mt-3 flex flex-wrap gap-2">
              {serviceCalls.map((c) => {
                const on = f.service === c.key;
                return (
                  <li key={`${c.kind}-${c.key}`}>
                    <Link
                      // Pressing the selected service again closes its calls.
                      href={on ? href({ service: undefined, kind: undefined, page: undefined }) : href({ service: c.key, kind: undefined, page: undefined }) + "#mentions"}
                      title={`${SERVICE_KINDS[c.kind]} · ${c.calls} call${c.calls === 1 ? "" : "s"}${c.lastAt ? `, last ${formatDateTime(c.lastAt, timeZone)}` : ""}`}
                      className={clsx(
                        "inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm ring-1 ring-inset",
                        on
                          ? "bg-brand-600 font-medium text-white ring-brand-600"
                          : c.kind === "not_offered"
                            ? "bg-rose-50/60 text-slate-700 ring-rose-200 hover:bg-rose-50"
                            : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50",
                      )}
                    >
                      {c.name}
                      <span className={clsx("rounded-full px-1.5 text-xs tabular-nums", on ? "bg-white/20" : "bg-slate-100 text-slate-600")}>{c.calls}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {serviceCalls.length > 0 && !f.service && (
            <p className="mt-3 text-xs text-slate-500">Click a service to see each call it was discussed on. Pink ones are services the clinic does not offer.</p>
          )}
        </section>
      )}

      {/* The calls list opens only for the service picked above (or in the ranked lists). */}
      {mentions && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Type of mention">
            {kinds.map(([k, label]) => (
              <Link
                key={label}
                href={href({ kind: k, page: undefined }) + "#mentions"}
                className={clsx("rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset", f.kind === k ? "bg-slate-800 text-white ring-slate-800" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50")}
              >
                {label}
              </Link>
            ))}
          </div>

          <section id="mentions" className="scroll-mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <header className="border-b border-slate-100 px-5 py-3">
              <h2 className="text-sm font-semibold text-slate-900">
                {mentions.total.toLocaleString("en-GB")} call{mentions.total === 1 ? "" : "s"}
                {selected && <span className="font-normal text-slate-600"> about {selected.name}</span>}
                {f.kind && <span className="font-normal text-slate-600"> · {SERVICE_KINDS[f.kind]}</span>}
                <span className="font-normal text-slate-500"> · {periodText}</span>
              </h2>
            </header>
            {mentions.rows.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">No calls here.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Date &amp; time</th>
                      <th className="px-4 py-3">Service</th>
                      <th className="px-4 py-3">Patient / caller</th>
                      <th className="px-4 py-3">Phone</th>
                      <th className="px-4 py-3">What was said</th>
                      <th className="px-4 py-3">Handled by</th>
                      <th className="px-4 py-3">Call</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {mentions.rows.map((m) => (
                      <tr key={m.id} id={`m-${m.id}`} className={clsx("scroll-mt-24 align-top", highlight === m.id && "bg-amber-50")}>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="flex items-center gap-1.5 tabular-nums text-slate-700">
                            {m.direction === "inbound" ? <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" /> : <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />}
                            {formatDateTime(m.startedAt, timeZone)}
                          </span>
                        </td>
                        <td className="min-w-44 px-4 py-3">
                          <p className="font-semibold text-slate-900">{m.name}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={clsx(
                                "rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                                m.kind === "not_offered" ? "bg-rose-100 text-rose-800" : "bg-brand-50 text-brand-700",
                              )}
                            >
                              {m.kind === "not_offered" ? "Not offered" : "Offered"}
                            </span>
                            {m.category && m.category !== m.name && <span className="text-[11px] text-slate-500">{m.category}</span>}
                          </div>
                        </td>
                        <td className="min-w-40 px-4 py-3">
                          {m.patientName ? (
                            <>
                              <p className="font-medium text-slate-900">{m.patientName}</p>
                              <p className="text-xs text-slate-500">{m.patientNameSource ? NAME_SOURCE[m.patientNameSource] : ""}</p>
                            </>
                          ) : (
                            <p className="text-slate-400">Name not known</p>
                          )}
                          {m.dob && <p className="mt-0.5 text-xs text-slate-600">DOB {formatDob(m.dob)}</p>}
                          {m.leadId && (
                            <Link href={`/leads?lead=${m.leadId}`} className="mt-0.5 inline-block text-xs font-semibold text-brand-700 hover:text-brand-800">
                              Lead{m.leadStage ? ` (${m.leadStage})` : ""} →
                            </Link>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-900">{m.phone ?? "—"}</td>
                        <td className="min-w-72 max-w-md px-4 py-3">
                          <p className="text-slate-800">“{m.quote || m.mentionedAs}”</p>
                          {m.quote && <p className="mt-1 text-xs text-slate-500">Words used: “{m.mentionedAs}”</p>}
                          {m.saidBy && <p className="mt-1 text-xs text-slate-500">Said by the {SAID_BY[m.saidBy as keyof typeof SAID_BY]?.toLowerCase() ?? m.saidBy}</p>}
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          <p>{m.handledBy ?? "—"}</p>
                          {m.location && (
                            <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500">
                              <MapPin className="size-3" aria-hidden /> {m.location}
                            </p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Link href={href({ call: m.callId, mention: m.id })} scroll={false} className="font-semibold text-brand-700 hover:text-brand-800">
                            Call &amp; transcript
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {mentions.total > SERVICE_MENTIONS_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
                <span>
                  {((f.page - 1) * SERVICE_MENTIONS_PAGE_SIZE + 1).toLocaleString("en-GB")}–{Math.min(f.page * SERVICE_MENTIONS_PAGE_SIZE, mentions.total).toLocaleString("en-GB")} of{" "}
                  {mentions.total.toLocaleString("en-GB")}
                </span>
                <div className="flex gap-2">
                  {f.page > 1 && (
                    <Link href={href({ page: f.page - 1 }) + "#mentions"} className={buttonClass("secondary")}>
                      Previous
                    </Link>
                  )}
                  {f.page < pages && (
                    <Link href={href({ page: f.page + 1 }) + "#mentions"} className={buttonClass("secondary")}>
                      Next
                    </Link>
                  )}
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallDialog callId={openCall} user={user} timeZone={timeZone} closeHref={href({ call: undefined, mention: highlight })} />
        </Suspense>
      )}

      {groups.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white px-5 py-10 text-center text-sm text-slate-500 shadow-sm">No services yet.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-500">
            The clinic&apos;s services · {groups.length} categories · {total} services · figures are mentions in {periodText}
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
                      <li
                        key={s.id}
                        className={clsx("inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm ring-1", isNotOffered(s.name) ? "bg-rose-50/60 text-slate-500 ring-rose-200" : "bg-slate-50 text-slate-700 ring-slate-200")}
                      >
                        <span className={clsx(isNotOffered(s.name) && "line-through decoration-rose-300")}>{s.name}</span>
                        {isNotOffered(s.name) && (
                          <span className="rounded bg-rose-100 px-1 text-[10px] font-medium text-rose-800" title="Moved to Negative services: counted as a service the clinic does not offer">
                            Not offered
                          </span>
                        )}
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

const NAME_SOURCE: Record<NonNullable<ServiceMentionRow["patientNameSource"]>, string> = {
  call: "Said on the call",
  lead: "From the lead",
  semble: "Semble patient with this number",
  phone: "Name shown by the phone system",
};

/** "1985-01-04" → "04/01/1985". */
function formatDob(d: string) {
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
}

/** A service's row in the ranked lists: its category, a tag when staff named a service missing from the list, and a link to its calls. */
function listRow(r: ServiceCount, rowHref?: (r: ServiceCount) => string): BoardRow {
  return {
    href: rowHref?.(r),
    key: r.key,
    moveId: r.key,
    name: r.name,
    mentions: r.mentions,
    detail: r.category && r.category !== r.name ? r.category : null,
    tag:
      r.kind === "offered" && !r.serviceId
        ? { text: "Not on the service list", title: "Staff said on the call that the clinic provides this, but it is not in the clinic's service list below" }
        : null,
  };
}
