import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, CalendarCheck, MapPin, PhoneCall, PhoneMissed, UserRound } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { DialogLoading, PatientDialog } from "@/components/semble/patient-dialog";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { inputClass, buttonClass } from "@/components/ui/styles";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { startOfMonth, startOfWeek, todayIn } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import {
  callStats,
  listCalls,
  listPhoneLineNames,
  OUTCOMES,
  PAGE_SIZE,
  periodLabel,
  periodParams,
  semblePatientsForCalls,
  type CallFilters,
  type CallPatient,
} from "@/modules/calls/service";
import type { Scope } from "@/lib/rbac/permissions";
import { DateRangePicker } from "./date-range-picker";
import { RecordingPlayer } from "./recording-player";

const OUTCOME_STYLE: Record<string, string> = {
  answered: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  missed: "bg-rose-50 text-rose-700 ring-rose-200",
  voicemail: "bg-amber-50 text-amber-800 ring-amber-200",
  outbound: "bg-sky-50 text-sky-700 ring-sky-200",
  unknown: "bg-slate-50 text-slate-600 ring-slate-200",
};

function duration(sec: number | null): string {
  if (sec === null) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

/** Shows a UK number in the familiar national form, keeping the original in the tooltip. */
function phone(n: string | null): string {
  if (!n) return "—";
  const uk = /^\+44(\d{10})$/.exec(n);
  if (!uk) return n;
  const d = `0${uk[1]}`;
  return d.startsWith("07") ? `${d.slice(0, 5)} ${d.slice(5)}` : d.startsWith("02") ? `${d.slice(0, 3)} ${d.slice(3, 7)} ${d.slice(7)}` : `${d.slice(0, 5)} ${d.slice(5)}`;
}

/** The clinic side of a call (To on incoming, From on outgoing) shows only the number: its name is the line or location. */
function Party({ number, name }: { number: string | null; name: string | null }) {
  return (
    <div className="min-w-0">
      <p className="font-medium tabular-nums text-slate-900" title={number ?? undefined}>
        {phone(number)}
      </p>
      {name && name !== number && <p className="truncate text-xs text-slate-500">{name}</p>}
    </div>
  );
}

function Stat({ label, value, tone, note }: { label: string; value: number; tone?: "rose" | "emerald" | "brand"; note?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p
        className={clsx(
          "mt-1 text-2xl font-semibold tabular-nums",
          tone === "rose" ? "text-rose-700" : tone === "emerald" ? "text-emerald-700" : tone === "brand" ? "text-brand-700" : "text-slate-900",
        )}
        title={note}
      >
        {value.toLocaleString("en-GB")}
      </p>
    </div>
  );
}

type Props = {
  user: CurrentUser;
  scope: Scope;
  filters: CallFilters;
  timeZone: string;
  basePath: "/leads" | "/calls" | "/calls/missed";
  /** Missed Calls page: the outcome is fixed and not offered as a filter. */
  fixedOutcome?: "missed";
  /** All Calls page: the call analysis, shown under the filters in place of the summary tiles. */
  insights?: React.ReactNode;
  /** All Calls page: show the Booking column ("Confirmed Booking" or blank) and the Semble patient column. */
  showBooking?: boolean;
  /** Semble patient id whose details are open in the popup (?patient=). */
  openPatient?: string;
};

export async function CallsView({ user, scope, filters, timeZone, basePath, fixedOutcome, insights, showBooking, openPatient }: Props) {
  const [stats, { rows, total }, lines] = await Promise.all([
    insights ? null : callStats(user, scope, filters, timeZone),
    listCalls(user, scope, filters, timeZone),
    listPhoneLineNames(),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // Semble patient details are shown only to users allowed to see Semble data.
  const showPatients = Boolean(showBooking && can(user, "semble.read"));
  const patients = showPatients ? await semblePatientsForCalls(rows) : new Map<string, CallPatient[]>();

  const query = (extra: Partial<Record<string, string | number | undefined>>) => {
    const p = new URLSearchParams();
    const base = {
      ...periodParams(filters),
      direction: filters.direction,
      outcome: fixedOutcome ? undefined : filters.outcome,
      recording: filters.recording === undefined ? undefined : filters.recording ? "yes" : "no",
      line: filters.line,
      q: filters.q,
      ...extra,
    };
    for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== "") p.set(k, String(v));
    return `${basePath}?${p}`;
  };
  // Quick period buttons above the figures: Today / This week / This month / Last 30 days.
  const today = todayIn(timeZone);
  const isRange = (from: string) => filters.period === "custom" && filters.from === from && filters.to === today;
  const quick = [
    // "" clears a parameter (empty values are left out of the link).
    { label: "Today", period: "today", from: "", to: "", on: filters.period === "today" },
    { label: "This week", period: "", from: startOfWeek(today), to: today, on: isRange(startOfWeek(today)) },
    { label: "This month", period: "", from: startOfMonth(today), to: today, on: isRange(startOfMonth(today)) },
    { label: "Last 30 days", period: "30d", from: "", to: "", on: filters.period === "30d" },
  ];
  /** Opens (or, with undefined, closes) the patient popup, keeping the current filters and page. */
  const patientHref = (id: string | undefined) => query({ page: filters.page > 1 ? filters.page : undefined, patient: id });

  return (
    <div className="space-y-6">
      {/* New calls arrive from Xelion every couple of minutes: keep the cards and list current without a manual refresh. */}
      <AutoRefresh seconds={30} />
      {stats && (
      <div className="space-y-3">
      {/* Quick periods for the figures below (the date range filter offers any other range). */}
      <nav className="flex flex-wrap items-center gap-2" aria-label="Period for these figures">
        <span className="text-xs font-medium text-slate-500">Show figures for</span>
        <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
          {quick.map((q) => (
            <Link
              key={q.label}
              href={query({ period: q.period, from: q.from, to: q.to })}
              aria-current={q.on ? "true" : undefined}
              className={clsx("rounded-md px-2.5 py-1 transition", q.on ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}
            >
              {q.label}
            </Link>
          ))}
        </div>
        <span className="text-xs text-slate-500">· {periodLabel(filters)}</span>
      </nav>
      <div className={clsx("grid gap-4 sm:grid-cols-3", showBooking ? "lg:grid-cols-7" : "lg:grid-cols-6")}>
        <Stat label="Total calls" value={stats.total} />
        <Stat label="Incoming" value={stats.inbound} />
        <Stat label="Outgoing" value={stats.outbound} />
        <Stat label="Answered" value={stats.answered} tone="emerald" />
        <Stat label="Missed" value={stats.missed} tone="rose" />
        <Stat label="With recording" value={stats.withRecording} />
        {showBooking && <Stat label="Bookings" value={stats.booked} tone="brand" note="Calls followed by a confirmed Semble booking" />}
      </div>
      </div>
      )}

      <form method="get" action={basePath} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label className="min-w-56 flex-1">
          <span className="block text-xs font-medium text-slate-600">Search number or name</span>
          <input name="q" defaultValue={filters.q} placeholder="e.g. 07700 900123" className={clsx(inputClass, "mt-1")} />
        </label>
        <DateRangePicker value={periodParams(filters)} label={periodLabel(filters)} today={todayIn(timeZone)} />
        <label>
          <span className="block text-xs font-medium text-slate-600">Direction</span>
          <select name="direction" defaultValue={filters.direction ?? ""} className={clsx(inputClass, "mt-1")}>
            <option value="">All</option>
            <option value="inbound">Incoming</option>
            <option value="outbound">Outgoing</option>
          </select>
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Line / location</span>
          <select name="line" defaultValue={filters.line ?? ""} className={clsx(inputClass, "mt-1")}>
            <option value="">All</option>
            {lines.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {!fixedOutcome && (
          <label>
            <span className="block text-xs font-medium text-slate-600">Result</span>
            <select name="outcome" defaultValue={filters.outcome ?? ""} className={clsx(inputClass, "mt-1")}>
              <option value="">All</option>
              {Object.entries(OUTCOMES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          <span className="block text-xs font-medium text-slate-600">Recording</span>
          <select name="recording" defaultValue={filters.recording === undefined ? "" : filters.recording ? "yes" : "no"} className={clsx(inputClass, "mt-1")}>
            <option value="">All</option>
            <option value="yes">With recording</option>
            <option value="no">Without recording</option>
          </select>
        </label>
        <button type="submit" className={buttonClass("primary")}>
          Apply
        </button>
        <Link href={basePath} className={buttonClass("secondary")}>
          Reset
        </Link>
      </form>

      {insights}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-slate-100">
              {fixedOutcome ? <PhoneMissed className="size-5 text-slate-500" aria-hidden /> : <PhoneCall className="size-5 text-slate-500" aria-hidden />}
            </span>
            <p className="mt-4 text-sm font-semibold text-slate-900">No calls found</p>
            <p className="mt-1 max-w-md text-sm text-slate-600">
              {scope === "all"
                ? "Try a longer period or clear the filters. If no calls have been imported yet, start the import in Settings → Xelion integration."
                : "You see calls handled by you (or your teams). Calls are linked to you once your Xelion user is mapped in User Management."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Date &amp; time</th>
                  <th className="px-4 py-3">From</th>
                  <th className="px-4 py-3">To</th>
                  <th className="px-4 py-3">Result</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Handled by</th>
                  <th className="px-4 py-3">Location</th>
                  {showBooking && <th className="px-4 py-3">Booking</th>}
                  {showPatients && <th className="px-4 py-3">Semble patient</th>}
                  <th className="px-4 py-3">Recording</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <tr key={c.id} className="align-top hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-2">
                        {c.direction === "inbound" ? (
                          <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" />
                        ) : (
                          <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />
                        )}
                        <span className="tabular-nums text-slate-700">{formatDateTime(c.startedAt, timeZone)}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Party number={c.fromNumber} name={c.direction === "outbound" ? null : c.fromName} />
                    </td>
                    <td className="px-4 py-3">
                      <Party number={c.toNumber} name={c.direction === "inbound" ? null : c.toName} />
                    </td>
                    <td className="px-4 py-3">
                      <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", OUTCOME_STYLE[c.outcome])}>{OUTCOMES[c.outcome]}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{duration(c.durationSec)}</td>
                    <td className="px-4 py-3 text-slate-700">{c.xelionUserName ?? <span className="text-slate-400">—</span>}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {c.phoneLineName ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          <MapPin className="size-3 text-slate-400" aria-hidden />
                          {c.phoneLineName}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    {showBooking && (
                      <td className="whitespace-nowrap px-4 py-3">
                        {c.bookingConfirmed &&
                          (() => {
                            const tip = [
                              "Confirmed booking in Semble",
                              c.booking.startsAt ? `Appointment: ${formatDateTime(c.booking.startsAt, timeZone)}` : null,
                              c.booking.appointment,
                              c.booking.location,
                              showPatients && c.booking.patientId ? "Click to see the patient's details" : null,
                            ]
                              .filter(Boolean)
                              .join("\n");
                            const badge = "inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200";
                            return showPatients && c.booking.patientId ? (
                              <Link href={patientHref(c.booking.patientId)} scroll={false} title={tip} className={clsx(badge, "hover:bg-emerald-100")}>
                                <CalendarCheck className="size-3" aria-hidden />
                                Confirmed Booking
                              </Link>
                            ) : (
                              <span title={tip} className={badge}>
                                <CalendarCheck className="size-3" aria-hidden />
                                Confirmed Booking
                              </span>
                            );
                          })()}
                      </td>
                    )}
                    {showPatients && (
                      <td className="px-4 py-3">
                        {(patients.get(c.id) ?? []).length > 0 ? (
                          <ul className="space-y-1">
                            {patients.get(c.id)!.map((p) => (
                              <li key={p.id}>
                                <Link
                                  href={patientHref(p.id)}
                                  scroll={false}
                                  className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-brand-700 hover:text-brand-800 hover:underline"
                                  title="View this patient's details from Semble"
                                >
                                  <UserRound className="size-3.5 text-slate-400" aria-hidden />
                                  {p.name}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3">{c.recordingAvailable ? <RecordingPlayer callId={c.id} /> : <span className="text-xs text-slate-400">None</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
            <span>
              {((filters.page - 1) * PAGE_SIZE + 1).toLocaleString("en-GB")}–{Math.min(filters.page * PAGE_SIZE, total).toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} calls
            </span>
            <div className="flex gap-2">
              {filters.page > 1 && (
                <Link href={query({ page: filters.page - 1 })} className={buttonClass("secondary")}>
                  Previous
                </Link>
              )}
              {filters.page < pages && (
                <Link href={query({ page: filters.page + 1 })} className={buttonClass("secondary")}>
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </section>
      {showPatients && openPatient && (
        <Suspense fallback={<DialogLoading />}>
          <PatientDialog sembleId={openPatient} user={user} timeZone={timeZone} closeHref={patientHref(undefined)} />
        </Suspense>
      )}
    </div>
  );
}
