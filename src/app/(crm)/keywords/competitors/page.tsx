import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, Hospital, MapPin } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CallDialog } from "@/components/calls/call-dialog";
import { CompetitorLabel } from "@/components/competitors/competitor-label";
import { MentionBoard } from "@/components/keywords/mention-board";
import { MentionRingsChart } from "@/components/keywords/mention-rings-chart";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { PageHeader } from "@/components/page-header";
import { DialogLoading } from "@/components/semble/patient-dialog";
import { AccessDenied } from "@/components/settings/panel";
import { PageLoader } from "@/components/ui/page-loader";
import { buttonClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { moveCompetitorAction } from "@/modules/competitors/actions";
import { COMPETITOR_KINDS, SAID_BY, type CompetitorKind } from "@/modules/competitors/contract";
import {
  competitorCoverage,
  competitorMentionStats,
  listCompetitors,
  listMentions,
  MENTIONS_PAGE_SIZE,
  parseMentionFilters,
  type ClinicCount,
  type MentionRow,
} from "@/modules/competitors/service";
import { getSettings } from "@/modules/settings/service";
import { DateRangePicker } from "@/components/calls/date-range-picker";
import { rangeBounds, rangeLabel, rangeParams } from "@/lib/date-range";
import { pageRange } from "@/lib/date-range-server";
import { todayIn } from "@/lib/dates";

export const metadata: Metadata = { title: "Competitors" };

/**
 * Keywords → Competitors: every clinic other than Private Medical Clinic named
 * on a call (found by Grok from the transcript), with the caller's details and
 * a link to the call. ?competitor= shows one clinic, ?mention= highlights the
 * row a "Competitor Mentioned" label was clicked from.
 */
export default function CompetitorsPage({ searchParams }: PageProps<"/keywords/competitors">) {
  return (
    <>
      <PageHeader
        title="Competitors"
        description="Other clinics named on calls, found automatically from the call transcripts, with who mentioned them and when."
        icon={Hospital}
      />
      <Suspense fallback={<PageLoader />}>
        <Competitors searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const NAME_SOURCE: Record<NonNullable<MentionRow["patientNameSource"]>, string> = {
  call: "Said on the call",
  lead: "From the lead",
  semble: "Semble patient with this number",
  phone: "Name shown by the phone system",
};

async function Competitors({ searchParams }: { searchParams: PageProps<"/keywords/competitors">["searchParams"] }) {
  const user = await requireUser();
  if (!can(user, "keywords.read")) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const timeZone = settings["general.timezone"];
  // The CRM-wide date range: calls made in it (URL, else the one chosen in another module, else the last 30 days).
  const today = todayIn(timeZone);
  const range = await pageRange(sp, { period: "30d" });
  const periodText = rangeLabel(range);
  const f = { ...parseMentionFilters(sp), ...rangeBounds(range, today, timeZone) };
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const highlight = one("mention");
  const openCall = one("call")?.slice(0, 40);

  const [clinics, mentions, coverage, stats] = await Promise.all([listCompetitors(user, f), listMentions(user, f), competitorCoverage(), competitorMentionStats(user, f)]);
  if (!clinics || !mentions || !stats) return <AccessDenied />;

  const href = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const base = { ...rangeParams(range), competitor: f.competitor, kind: f.kind, page: f.page > 1 ? f.page : undefined, ...extra };
    for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `/keywords/competitors?${s}` : "/keywords/competitors";
  };
  const selected = clinics.find((c) => c.id === f.competitor);
  const pages = Math.max(1, Math.ceil(mentions.total / MENTIONS_PAGE_SIZE));
  const clinicRow = (c: ClinicCount) => ({
    key: c.key,
    moveId: c.competitorId,
    name: c.name,
    mentions: c.mentions,
    detail: c.kind === "competitor" ? null : COMPETITOR_KINDS[c.kind],
    href: href({ competitor: c.competitorId, kind: undefined, page: undefined }) + "#mentions",
  });
  const kinds: [CompetitorKind | undefined, string][] = [[undefined, "All mentions"], ...(Object.entries(COMPETITOR_KINDS) as [CompetitorKind, string][])];

  return (
    <div className="space-y-6">
      {/* New calls are checked for other clinics by the CRM worker as they are transcribed: keep the figures current. */}
      <AutoRefresh seconds={60} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500">Mentions in</span>
        <DateRangePicker value={rangeParams(range)} label={periodText} today={today} heading="" />
      </div>

      <section className="grid gap-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Clinic mentions</h2>
          <p className="mt-0.5 text-xs text-slate-500">Each call counts once per clinic. Hover a segment for its figures.</p>
          <div className="mt-4 flex justify-center">
            <MentionRingsChart
              title="Clinic mentions"
              emptyText="No other clinics named yet"
              groups={[
                { label: "Competitors", color: COMPETITOR_COLOR, items: stats.competitors },
                { label: "Other clinics", color: OTHER_COLOR, items: stats.others },
              ]}
            />
          </div>
        </div>
        <MentionBoard
          canMove={can(user, "keywords.manage")}
          move={moveCompetitorAction}
          lists={[
            {
              id: "competitor",
              title: "Competitors",
              note: "Private providers the caller used, is comparing or could go to instead",
              rows: stats.competitors.map(clinicRow),
              color: COMPETITOR_COLOR,
              empty: "No competitors named in this period.",
              hint: "Drop here: count this clinic as a competitor",
            },
            {
              id: "other",
              title: "Other clinics named",
              note: "The caller's own GP or NHS service, their workplace, or another clinic",
              rows: stats.others.map(clinicRow),
              color: OTHER_COLOR,
              empty: "No other clinics named in this period.",
              hint: "Drop here: not a competitor",
            },
          ]}
        />
      </section>

      <p className="text-sm text-slate-500">
        {coverage.checked.toLocaleString("en-GB")} transcribed call{coverage.checked === 1 ? "" : "s"} checked
        {coverage.waiting > 0 && <> · {coverage.waiting.toLocaleString("en-GB")} waiting (checked automatically by Grok once AI analysis is switched on)</>}
        {" · "}Private Medical Clinic and its own sites are never counted.
      </p>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">Clinics named on calls</h2>
        {clinics.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No other clinics found yet.</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2">
            {clinics.map((c) => (
              <li key={c.id}>
                <Link
                  // Pressing the selected clinic again closes its mentions.
                  href={f.competitor === c.id ? href({ competitor: undefined, kind: undefined, page: undefined }) : href({ competitor: c.id, page: undefined }) + "#mentions"}
                  title={`${c.calls} call${c.calls === 1 ? "" : "s"}${c.lastAt ? `, last ${formatDateTime(c.lastAt, timeZone)}` : ""}`}
                  className={clsx(
                    "inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm ring-1 ring-inset",
                    f.competitor === c.id ? "bg-brand-600 font-medium text-white ring-brand-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50",
                  )}
                >
                  {c.name}
                  <span className={clsx("rounded-full px-1.5 text-xs tabular-nums", f.competitor === c.id ? "bg-white/20" : "bg-slate-100 text-slate-600")}>{c.calls}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {clinics.length > 0 && !f.competitor && <p className="mt-3 text-xs text-slate-500">Click a clinic to see each call it was mentioned on.</p>}
      </section>

      {/* The mentions list opens only for the clinic picked above (or linked from a call's label). */}
      {f.competitor && (
      <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Type of mention">
        {kinds.map(([k, label]) => (
          <Link
            key={label}
            href={href({ kind: k, page: undefined })}
            className={clsx("rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset", f.kind === k ? "bg-slate-800 text-white ring-slate-800" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50")}
          >
            {label}
          </Link>
        ))}
      </div>

      <section id="mentions" className="scroll-mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="border-b border-slate-100 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            {mentions.total.toLocaleString("en-GB")} mention{mentions.total === 1 ? "" : "s"}
            {selected && <span className="font-normal text-slate-600"> of {selected.name}</span>}
            {f.kind && <span className="font-normal text-slate-600"> · {COMPETITOR_KINDS[f.kind]}</span>}
          </h2>
        </header>
        {mentions.rows.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No mentions here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-3">Date &amp; time</th>
                  <th className="px-4 py-3">Clinic mentioned</th>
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
                    <td className="min-w-48 px-4 py-3">
                      <p className="font-semibold text-slate-900">{m.competitorName}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <CompetitorLabel competitorId={m.competitorId} name={m.competitorName} kind={m.kind} linked={false} size="xs" />
                        {m.kind !== "competitor" && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{COMPETITOR_KINDS[m.kind]}</span>}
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
                      {m.context && <p className="text-slate-800">{m.context}</p>}
                      {m.quote && <p className="mt-1 text-xs italic text-slate-500">“{m.quote}”</p>}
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
        {mentions.total > MENTIONS_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
            <span>
              {((f.page - 1) * MENTIONS_PAGE_SIZE + 1).toLocaleString("en-GB")}–{Math.min(f.page * MENTIONS_PAGE_SIZE, mentions.total).toLocaleString("en-GB")} of {mentions.total.toLocaleString("en-GB")}
            </span>
            <div className="flex gap-2">
              {f.page > 1 && (
                <Link href={href({ page: f.page - 1 })} className={buttonClass("secondary")}>
                  Previous
                </Link>
              )}
              {f.page < pages && (
                <Link href={href({ page: f.page + 1 })} className={buttonClass("secondary")}>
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
    </div>
  );
}

/** Competitors in the clinic's alert colour (as negative services); other clinics in the main chart colour. */
const COMPETITOR_COLOR = "var(--chart-negative)";
const OTHER_COLOR = "var(--chart-service)";

/** "1985-01-04" → "04/01/1985". */
function formatDob(d: string) {
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
}
