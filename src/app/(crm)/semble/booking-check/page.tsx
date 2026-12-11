import clsx from "clsx";
import { withStoredRange } from "@/lib/date-range-server";
import { ArrowDownLeft, ArrowUpRight, CalendarSearch } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { OverallBadge } from "@/components/appointments/booking-comparison";
import { CallDialog } from "@/components/calls/call-dialog";
import { DateRangePicker } from "@/components/calls/date-range-picker";
import { PageHeader } from "@/components/page-header";
import { DialogLoading } from "@/components/semble/patient-dialog";
import { PatientId } from "@/components/semble/patient-id";
import { AccessDenied } from "@/components/settings/panel";
import { PageLoader } from "@/components/ui/page-loader";
import { buttonClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { todayIn } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import { appointmentCheckBacklog } from "@/modules/appointments/extract";
import { COMPARISON_PAGE_SIZE, listBookingComparisons, VERDICTS, type ComparisonRow, type VerdictFilter } from "@/modules/appointments/service";
import { callsScope, parseCallFilters, periodLabel, periodParams } from "@/modules/calls/service";
import { getSettings } from "@/modules/settings/service";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { PhoneNumber } from "@/components/calls/click-to-call";

export const metadata: Metadata = { title: "Call vs Booking" };

/**
 * Semble → Call vs Booking: for every call where an appointment was discussed,
 * what was agreed on the phone next to what was booked in Semble, with any
 * difference in date, time or service highlighted. Click a row to see the full
 * comparison and the complete Semble booking.
 */
export default function BookingCheckPage({ searchParams }: PageProps<"/semble/booking-check">) {
  return (
    <>
      <PageHeader
        title="Call vs Booking"
        description="What was agreed on the phone next to what was booked in Semble, for every call where an appointment was discussed. Differences in date, time or service are highlighted."
        icon={CalendarSearch}
      />
      <Suspense fallback={<PageLoader />}>
        <BookingCheck searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const ORDER: VerdictFilter[] = ["differs", "check", "match", "not_found"];

async function BookingCheck({ searchParams }: { searchParams: PageProps<"/semble/booking-check">["searchParams"] }) {
  const user = await requireUser();
  const scope = callsScope(user);
  if (!scope || !can(user, "semble.read")) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const timeZone = settings["general.timezone"];
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const period = parseCallFilters(await withStoredRange(sp), { period: "30d" });
  const verdict = ORDER.find((v) => v === one("verdict"));
  const page = period.page;
  const openCall = one("call")?.slice(0, 40) || undefined;

  const [data, backlog] = await Promise.all([listBookingComparisons(user, scope, { ...period, verdict, page }, timeZone), appointmentCheckBacklog()]);
  const pages = Math.max(1, Math.ceil(data.total / COMPARISON_PAGE_SIZE));

  const href = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...periodParams(period), verdict, ...extra } as Record<string, string | number | undefined>)) if (v !== undefined && v !== "") p.set(k, String(v));
    const q = p.toString();
    return q ? `/semble/booking-check?${q}` : "/semble/booking-check";
  };

  return (
    <div className="space-y-6">
      <form method="get" action="/semble/booking-check" className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {verdict && <input type="hidden" name="verdict" value={verdict} />}
        <DateRangePicker value={periodParams(period)} label={periodLabel(period)} today={todayIn(timeZone)} />
        <button type="submit" className={buttonClass("secondary")}>
          Apply
        </button>
        <p className="ml-auto text-xs text-slate-500">
          {backlog > 0 ? `${backlog.toLocaleString("en-GB")} calls are waiting to be checked by Grok.` : "All calls with an appointment discussed have been checked."}
        </p>
      </form>

      {/* Result tiles: each filters the list */}
      <nav aria-label="Filter by result" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Tile href={href({ verdict: "", page: undefined })} active={!verdict} label="All appointments" value={data.all} />
        {ORDER.map((v) => (
          <Tile key={v} href={href({ verdict: v === verdict ? "" : v, page: undefined })} active={verdict === v} label={VERDICTS[v]} value={data.counts[v]} tone={v} />
        ))}
      </nav>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Call</th>
                <th className="px-4 py-3">Patient</th>
                <th className="px-4 py-3">Said on the call</th>
                <th className="px-4 py-3">Booked in Semble</th>
                <th className="px-4 py-3">Result</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    No appointments {verdict ? `with the result “${VERDICTS[verdict]}” ` : ""}in this period.
                  </td>
                </tr>
              ) : (
                data.rows.map((r) => <Row key={r.key} r={r} timeZone={timeZone} openHref={href({ page: page > 1 ? page : undefined, call: r.call.id })} />)
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
            <span>
              Page {page} of {pages} · {data.total.toLocaleString("en-GB")} appointments
            </span>
            <span className="flex gap-2">
              {page > 1 && (
                <Link href={href({ page: page - 1 })} className={buttonClass("secondary")}>
                  Previous
                </Link>
              )}
              {page < pages && (
                <Link href={href({ page: page + 1 })} className={buttonClass("secondary")}>
                  Next
                </Link>
              )}
            </span>
          </div>
        )}
      </section>

      <p className="text-xs text-slate-500">
        The call side is read from the call transcript by Grok and only shows what was said: anything not said is left blank, never guessed. The Semble side
        is the CRM&apos;s read-only copy of Semble, kept up to date by the Semble sync. The patient is found by Semble Patient ID first (the booking linked to
        the call, or the call&apos;s lead), and by the caller&apos;s exact phone number only when no Patient ID is linked. Each Semble booking is matched to at
        most one appointment.
      </p>

      {openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallDialog callId={openCall} user={user} timeZone={timeZone} closeHref={href({ page: page > 1 ? page : undefined })} />
        </Suspense>
      )}
    </div>
  );
}

function Tile({ href, active, label, value, tone }: { href: string; active: boolean; label: string; value: number; tone?: VerdictFilter }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={clsx(
        "rounded-2xl border bg-white p-4 shadow-sm transition hover:border-brand-300",
        active ? "border-brand-500 ring-2 ring-brand-100" : "border-slate-200",
      )}
    >
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p
        className={clsx(
          "mt-1 text-2xl font-semibold tabular-nums",
          tone === "differs" ? "text-rose-700" : tone === "check" ? "text-amber-700" : tone === "match" ? "text-emerald-700" : "text-slate-900",
        )}
      >
        {value.toLocaleString("en-GB")}
      </p>
    </Link>
  );
}

function fieldOf(r: ComparisonRow, key: string) {
  return r.fields.find((f) => f.key === key)!;
}

function Cell({ r, side }: { r: ComparisonRow; side: "said" | "semble" }) {
  const lines = (["date", "time", "service"] as const).map((k) => ({ k, f: fieldOf(r, k) }));
  if (side === "semble" && !r.booking) return <span className="text-slate-400">No matching booking</span>;
  return (
    <div className="space-y-0.5">
      {lines.map(({ k, f }) => {
        const v = side === "said" ? f.said : f.semble;
        return (
          <p key={k} className={clsx(f.verdict === "differs" ? "font-semibold text-rose-700" : f.verdict === "check" ? "text-amber-700" : "text-slate-800", k === "service" && "text-xs")}>
            {v ?? <span className="font-normal text-slate-400">{side === "said" ? `No ${k} said` : "—"}</span>}
          </p>
        );
      })}
      {side === "semble" && r.booking && <p className="text-xs text-slate-500">{fieldOf(r, "status").semble}</p>}
    </div>
  );
}

function Row({ r, timeZone, openHref }: { r: ComparisonRow; timeZone: string; openHref: string }) {
  const inbound = r.call.direction === "inbound";
  const patientName = r.booking?.patientName ?? r.said.patientName;
  const patientId = r.booking?.patientSembleId ?? (r.patients.length === 1 ? r.patients[0]!.id : null);
  return (
    <tr className={clsx("align-top hover:bg-slate-50", r.overall === "differs" && "bg-rose-50/40")}>
      <td className="whitespace-nowrap px-4 py-3">
        <Link href={openHref} scroll={false} className="font-medium text-brand-700 hover:underline">
          {formatDateTime(r.call.startedAt, timeZone)}
        </Link>
        <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
          {inbound ? <ArrowDownLeft className="size-3.5" aria-hidden /> : <ArrowUpRight className="size-3.5" aria-hidden />}
          {(inbound ? r.call.fromNumber : r.call.toNumber) ? <PhoneNumber number={inbound ? r.call.fromNumber : r.call.toNumber} label={(inbound ? r.call.fromNumber : r.call.toNumber)!} /> : "Unknown number"}
        </p>
        {r.call.xelionUserName && <p className="text-xs text-slate-500">{r.call.xelionUserName}</p>}
      </td>
      <td className="px-4 py-3">
        <p className="font-medium text-slate-900">{patientName ?? <span className="font-normal text-slate-400">Name not known</span>}</p>
        {patientId && <PatientId id={patientId} className="mt-0.5" />}
        <SembleProfileLink patientId={patientId} className="block" />
      </td>
      <td className="px-4 py-3">
        <Cell r={r} side="said" />
      </td>
      <td className="px-4 py-3">
        <Cell r={r} side="semble" />
      </td>
      <td className="px-4 py-3">
        <OverallBadge overall={r.overall} differences={r.differences} />
      </td>
      <td className="px-4 py-3">
        <Link href={`${openHref}#booking-check`} scroll={false} className="text-xs font-medium text-brand-700 hover:underline">
          Compare
        </Link>
      </td>
    </tr>
  );
}
