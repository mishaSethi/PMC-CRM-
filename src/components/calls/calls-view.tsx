import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, CalendarCheck, FileText, MapPin, PhoneCall, PhoneMissed, UserRound } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { DialogLoading, PatientDialog } from "@/components/semble/patient-dialog";
import { PatientId } from "@/components/semble/patient-id";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { inputClass, buttonClass } from "@/components/ui/styles";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { startOfMonth, startOfWeek, todayIn } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import {
  callStats,
  listCalls,
  listPhoneLineNames,
  missedStats,
  OUTCOMES,
  PAGE_SIZE,
  PAGE_SIZES,
  periodLabel,
  periodParams,
  semblePatientMatches,
  semblePatientsForCalls,
  TILES,
  type CallFilters,
  type CallPatient,
  type PatientMatch,
  type Tile,
} from "@/modules/calls/service";
import { CALLBACK_STATUSES, callbackThreads, type CallbackStatus, type CallbackThread } from "@/modules/calls/callbacks";
import type { Scope } from "@/lib/rbac/permissions";
import { HoverCard } from "@/components/ui/hover-card";
import { ScoreBadge } from "@/components/leads/score-badge";
import { BOOKING_STATUS, callBookingStatus, NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import { CallDialog } from "./call-dialog";
import { CallsPager } from "./calls-pager";
import { CallbackBadge, CallbackDetails } from "./callback-log";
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

const BOOKING_STATUS_STYLE: Record<string, string> = {
  booked: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  not_booked: "bg-slate-50 text-slate-600 ring-slate-200",
};

/** 1980-04-12 → 12/04/1980 */
function dob(d: string | null | undefined): string | null {
  const m = d?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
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

type Tone = "rose" | "emerald" | "brand" | "amber" | "sky";

const TONE_TEXT: Record<Tone, string> = {
  rose: "text-rose-700",
  emerald: "text-emerald-700",
  brand: "text-brand-700",
  amber: "text-amber-800",
  sky: "text-sky-700",
};

function Stat({ label, value, tone, note, href, active }: { label: string; value: number; tone?: Tone; note?: string; href?: string; active?: boolean }) {
  const body = (
    <>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={clsx("mt-1 text-2xl font-semibold tabular-nums", tone ? TONE_TEXT[tone] : "text-slate-900")} title={note}>
        {value.toLocaleString("en-GB")}
      </p>
    </>
  );
  const box = "block rounded-2xl border bg-white p-4 shadow-sm";
  // A tile with a link filters the list below; pressing the active tile again clears the filter.
  return href ? (
    <Link
      href={href}
      title={note}
      aria-current={active ? "true" : undefined}
      className={clsx(box, "transition hover:border-slate-300", active ? "border-brand-500 ring-1 ring-brand-500" : "border-slate-200")}
    >
      {body}
    </Link>
  ) : (
    <div className={clsx(box, "border-slate-200")}>{body}</div>
  );
}

type Props = {
  user: CurrentUser;
  scope: Scope;
  filters: CallFilters;
  timeZone: string;
  basePath: "/calls" | "/calls/missed" | "/calls/analysis";
  /** Missed Calls page: the outcome is fixed and not offered as a filter. */
  fixedOutcome?: "missed";
  /** All Calls page: the call analysis, shown under the filters in place of the summary tiles. */
  insights?: React.ReactNode;
  /** All Calls page: show the Booking column ("Confirmed Booking" or blank) and the Semble patient column. */
  showBooking?: boolean;
  /** Semble patient id whose details are open in the popup (?patient=). */
  openPatient?: string;
  /** Call whose details (recording, transcript) are open in the popup (?call=). */
  openCall?: string;
  /** Call Analysis page: show the filters and analysis only, without the call list below. */
  hideList?: boolean;
};

export async function CallsView({ user, scope, filters, timeZone, basePath, fixedOutcome, insights, showBooking, openPatient, openCall, hideList }: Props) {
  const missedPage = fixedOutcome === "missed";
  const [stats, missed, { rows, total }, lines] = await Promise.all([
    insights || missedPage ? null : callStats(user, scope, filters, timeZone),
    missedPage ? missedStats(user, scope, filters, timeZone) : null,
    hideList ? { rows: [], total: 0 } : listCalls(user, scope, filters, timeZone),
    listPhoneLineNames(),
  ]);
  // Missed Calls: what happened after each miss (callbacks, the caller ringing again).
  const threads = missedPage ? await callbackThreads(rows.map((r) => r.id)) : new Map<string, CallbackThread>();
  const size = filters.size ?? PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(total / size));
  // Semble patient details are shown only to users allowed to see Semble data.
  const showPatients = Boolean(showBooking && can(user, "semble.read"));
  const patients = showPatients ? await semblePatientsForCalls(rows) : new Map<string, CallPatient[]>();
  // Missed Calls: the Semble patient(s) with the caller's number, or "Patient Not Found".
  const missedPatients = missedPage && can(user, "semble.read") ? await semblePatientMatches(rows) : null;

  const query = (extra: Partial<Record<string, string | number | undefined>>) => {
    const p = new URLSearchParams();
    const base = {
      ...periodParams(filters),
      direction: filters.direction,
      outcome: fixedOutcome ? undefined : filters.outcome,
      recording: filters.recording === undefined ? undefined : filters.recording ? "yes" : "no",
      line: filters.line,
      q: filters.q,
      callback: missedPage ? filters.callback : undefined,
      show: missedPage ? undefined : filters.tile,
      size: size === PAGE_SIZE ? undefined : size,
      ...extra,
    };
    for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== "") p.set(k, String(v));
    return `${basePath}?${p}`;
  };
  // Summary tiles filter the list below; pressing the highlighted tile again shows every call.
  const tileHref = (tile: Tile | undefined) => query({ show: tile === filters.tile ? undefined : tile }) + "#calls";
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
  /** Opens (or closes) the call details popup the same way. */
  const callHref = (id: string | undefined) => query({ page: filters.page > 1 ? filters.page : undefined, call: id });

  return (
    <div className="space-y-6">
      {/* New calls arrive from Xelion every couple of minutes: keep the cards and list current without a manual refresh. */}
      <AutoRefresh seconds={30} />
      {(stats || missed) && (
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
      {missed ? (
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Missed calls" value={missed.missed} tone="rose" href={query({ callback: undefined })} active={!filters.callback} note="Show all missed calls" />
          <Stat label="Different callers" value={missed.callers} note="One caller who rang several times counts once (withheld numbers are not counted)" />
          {(
            [
              ["called_back", missed.calledBack, "emerald", "The clinic rang the caller back and they answered"],
              ["rang_again", missed.rangAgain, "sky", "The caller rang again later and was answered"],
              ["tried", missed.tried, "amber", "The clinic rang back, but nobody answered yet"],
              ["none", missed.none, "rose", "Nobody has rung the caller back yet (includes withheld numbers)"],
            ] as [CallbackStatus, number, Tone, string][]
          ).map(([key, value, tone, note]) => (
            <Stat
              key={key}
              label={CALLBACK_STATUSES[key]}
              value={value}
              tone={tone}
              note={note}
              href={query({ callback: filters.callback === key ? undefined : key })}
              active={filters.callback === key}
            />
          ))}
        </div>
      ) : stats ? (
        <div className={clsx("grid gap-4 sm:grid-cols-3", showBooking ? "lg:grid-cols-7" : "lg:grid-cols-6")}>
          <Stat label="Total calls" value={stats.total} href={tileHref(undefined)} active={!filters.tile} note="Show all calls" />
          <Stat label="Incoming" value={stats.inbound} href={tileHref("incoming")} active={filters.tile === "incoming"} note="Show incoming calls" />
          <Stat label="Outgoing" value={stats.outbound} href={tileHref("outgoing")} active={filters.tile === "outgoing"} note="Show outgoing calls" />
          <Stat label="Answered" value={stats.answered} tone="emerald" href={tileHref("answered")} active={filters.tile === "answered"} note="Show incoming calls that were answered" />
          <Stat label="Missed" value={stats.missed} tone="rose" href={tileHref("missed")} active={filters.tile === "missed"} note="Show incoming calls nobody answered" />
          <Stat label="With recording" value={stats.withRecording} href={tileHref("recording")} active={filters.tile === "recording"} note="Show calls with a recording" />
          {showBooking && (
            <Stat label="Bookings" value={stats.booked} tone="brand" href={tileHref("booked")} active={filters.tile === "booked"} note="Show calls followed by a confirmed Semble booking" />
          )}
        </div>
      ) : null}
      </div>
      )}

      <form method="get" action={basePath} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label className="min-w-56 flex-1">
          <span className="block text-xs font-medium text-slate-600">Search number or name</span>
          <input name="q" defaultValue={filters.q} placeholder="e.g. 07700 900123" className={clsx(inputClass, "mt-1")} />
        </label>
        {/* Keep the chosen page size when the filters change. */}
        {size !== PAGE_SIZE && <input type="hidden" name="size" value={size} />}
        {filters.tile && !missedPage && <input type="hidden" name="show" value={filters.tile} />}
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
        {missedPage && (
          <label>
            <span className="block text-xs font-medium text-slate-600">Callback</span>
            <select name="callback" defaultValue={filters.callback ?? ""} className={clsx(inputClass, "mt-1")}>
              <option value="">All</option>
              {Object.entries(CALLBACK_STATUSES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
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

      {!hideList && (
      <section id="calls" className="scroll-mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {filters.tile && !missedPage && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-brand-50/60 px-4 py-2.5 text-sm">
            <span className="text-slate-700">
              Showing: <strong className="font-semibold text-slate-900">{TILES[filters.tile]}</strong> ({total.toLocaleString("en-GB")})
            </span>
            <Link href={query({ show: undefined }) + "#calls"} className="font-medium text-brand-700 hover:underline">
              Show all calls
            </Link>
          </div>
        )}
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
                  {missedPatients && (
                    <th className="px-4 py-3" title="Matched on the caller's phone number in Semble">
                      Semble patient
                    </th>
                  )}
                  <th className="px-4 py-3">To</th>
                  {showBooking && <th className="px-4 py-3" title="As said on the call (from the AI analysis of the transcript)">Patient name</th>}
                  {showBooking && <th className="px-4 py-3" title="As said on the call (from the AI analysis of the transcript)">Date of birth</th>}
                  <th className="px-4 py-3">Result</th>
                  {missedPage && <th className="px-4 py-3">Callback</th>}
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Handled by</th>
                  <th className="px-4 py-3">Location</th>
                  {showBooking && <th className="px-4 py-3">Booking status</th>}
                  {showPatients && <th className="px-4 py-3">Semble patient</th>}
                  {!fixedOutcome && <th className="px-4 py-3">AI opportunity</th>}
                  <th className="px-4 py-3">Recording</th>
                  <th className="px-4 py-3">Details</th>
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
                    {missedPatients && (
                      <td className="px-4 py-3">
                        <MissedPatient match={missedPatients.get(c.id)} href={patientHref} />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <Party number={c.toNumber} name={c.direction === "inbound" ? null : c.toName} />
                    </td>
                    {showBooking &&
                      (() => {
                        // Analysed = there is a completed AI analysis; then an empty field means "not said on the call".
                        const analysed = c.ai?.summary != null;
                        const notSaid = <span className="text-xs text-slate-400">{analysed ? "Not mentioned" : "—"}</span>;
                        return (
                          <>
                            <td className="px-4 py-3">
                              {c.ai?.patientName ? (
                                <Link href={callHref(c.id)} scroll={false} title="As said on the call – open the call to check" className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
                                  {c.ai.patientName}
                                </Link>
                              ) : (
                                notSaid
                              )}
                              {c.ai?.callerRelation && <p className="text-xs text-slate-500">Caller: {c.ai.callerRelation}</p>}
                              {c.ai?.patientPhone && <p className="whitespace-nowrap text-xs tabular-nums text-slate-500">Gave {phone(c.ai.patientPhone.startsWith("0") ? `+44${c.ai.patientPhone.slice(1)}` : c.ai.patientPhone)}</p>}
                              {c.ai?.patientEmail && <p className="max-w-48 truncate text-xs text-slate-500" title={c.ai.patientEmail}>{c.ai.patientEmail}</p>}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{dob(c.ai?.patientDob) ?? notSaid}</td>
                          </>
                        );
                      })()}
                    <td className="px-4 py-3">
                      <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", OUTCOME_STYLE[c.outcome])}>{OUTCOMES[c.outcome]}</span>
                    </td>
                    {missedPage && (
                      <td className="px-4 py-3">
                        {threads.get(c.id) ? (
                          <HoverCard content={<CallbackDetails thread={threads.get(c.id)!} timeZone={timeZone} compact />}>
                            {/* Opens the call popup, which shows the same log in full. */}
                            <Link href={callHref(c.id)} scroll={false} className="block rounded-lg hover:opacity-80">
                              <CallbackBadge thread={threads.get(c.id)!} />
                            </Link>
                          </HoverCard>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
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
                        {!c.bookingConfirmed &&
                          (() => {
                            const status = c.ai?.summary != null ? callBookingStatus(c.ai, false) : null;
                            if (!status) return <span className="text-xs text-slate-400">{c.outcome === "answered" && c.transcriptStatus === "completed" ? "Not analysed" : "—"}</span>;
                            const tip =
                              status === "booked"
                                ? "Booked on the call (AI analysis). Not yet found in Semble."
                                : status === "pending"
                                  ? "An appointment was discussed but not confirmed on the call."
                                  : "No appointment was made on this call.";
                            return (
                              <Link
                                href={callHref(c.id)}
                                scroll={false}
                                title={`${tip}\nClick to open the call.`}
                                className={clsx("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset hover:opacity-80", BOOKING_STATUS_STYLE[status])}
                              >
                                {BOOKING_STATUS[status]}
                              </Link>
                            );
                          })()}
                        {c.bookingConfirmed &&
                          (() => {
                            const tip = [
                              "Confirmed booking in Semble",
                              // Appointment details are Semble data: only for users allowed to see Semble.
                              showPatients && c.booking.startsAt ? `Appointment: ${formatDateTime(c.booking.startsAt, timeZone)}` : null,
                              showPatients ? c.booking.appointment : null,
                              showPatients ? c.booking.location : null,
                              showPatients && c.booking.patientId ? "Click to see the patient's details" : null,
                            ]
                              .filter(Boolean)
                              .join("\n");
                            const badge = "inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200";
                            return showPatients && c.booking.patientId ? (
                              <Link href={patientHref(c.booking.patientId)} scroll={false} title={tip} className={clsx(badge, "hover:bg-emerald-100")}>
                                <CalendarCheck className="size-3" aria-hidden />
                                Booked
                              </Link>
                            ) : (
                              <span title={tip} className={badge}>
                                <CalendarCheck className="size-3" aria-hidden />
                                Booked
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
                                <PatientId id={p.id} className="flex max-w-56 pl-5" label={false} />
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    {!fixedOutcome && (
                      <td className="min-w-64 max-w-80 px-4 py-3">
                        {c.outcome === "answered" && !c.bookingConfirmed && c.ai?.score != null ? (
                          // Everything is shown in the cell (no hover needed); a click opens the call.
                          <Link href={callHref(c.id)} scroll={false} className="block space-y-1.5 rounded-lg hover:opacity-80">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <ScoreBadge score={c.ai.score} withLevel />
                              {c.ai.reason && (
                                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                                  {NOT_BOOKED_REASONS[c.ai.reason as keyof typeof NOT_BOOKED_REASONS] ?? c.ai.reason}
                                </span>
                              )}
                            </span>
                            {(c.ai.opportunity ?? c.ai.summary) && <span className="block text-xs leading-snug text-slate-700">{c.ai.opportunity ?? c.ai.summary}</span>}
                            {c.ai.nextAction && (
                              <span className="block text-xs leading-snug">
                                <span className="font-semibold text-brand-800">Next step: </span>
                                <span className="text-slate-700">{c.ai.nextAction}</span>
                              </span>
                            )}
                          </Link>
                        ) : c.outcome === "answered" && c.bookingConfirmed && c.ai?.summary ? (
                          <span className="block text-xs leading-snug text-slate-600">{c.ai.summary}</span>
                        ) : (
                          <span className="text-xs text-slate-400">{c.outcome === "answered" && c.transcriptStatus === "completed" ? "Not analysed" : "—"}</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3">{c.recordingAvailable ? <RecordingPlayer callId={c.id} /> : <span className="text-xs text-slate-400">None</span>}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Link
                        href={callHref(c.id)}
                        scroll={false}
                        title={c.transcriptStatus === "completed" ? "Open the call and read its transcript" : "Open the call details"}
                        className={clsx(
                          "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
                          c.transcriptStatus === "completed" ? "bg-brand-50 text-brand-700 ring-brand-200 hover:bg-brand-100" : "text-slate-600 ring-slate-200 hover:bg-slate-100",
                        )}
                      >
                        <FileText className="size-3" aria-hidden />
                        {c.transcriptStatus === "completed" ? "Transcript" : "View"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span>
                {((filters.page - 1) * size + 1).toLocaleString("en-GB")}–{Math.min(filters.page * size, total).toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} calls
              </span>
              <CallsPager baseHref={query({ size: undefined })} page={filters.page} size={size} total={total} sizes={PAGE_SIZES} defaultSize={PAGE_SIZE} />
            </div>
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
      )}
      {(showPatients || missedPatients) && openPatient && (
        <Suspense fallback={<DialogLoading />}>
          <PatientDialog sembleId={openPatient} user={user} timeZone={timeZone} closeHref={patientHref(undefined)} />
        </Suspense>
      )}
      {openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallDialog callId={openCall} user={user} timeZone={timeZone} closeHref={callHref(undefined)} />
        </Suspense>
      )}
    </div>
  );
}

/** Missed Calls: the Semble patient(s) with the caller's number (name and Patient ID), or "Patient Not Found". */
function MissedPatient({ match, href }: { match: PatientMatch | undefined; href: (id: string | undefined) => string }) {
  if (!match || match.status === "no_number") return <span className="text-xs text-slate-400">No caller number</span>;
  if (match.status === "not_found") return <span className="whitespace-nowrap text-xs font-medium text-slate-500">Patient Not Found</span>;
  if (match.status === "several")
    return (
      <Link href={`/semble/patients?q=${encodeURIComponent(match.number)}`} className="text-xs font-medium text-amber-700 hover:underline" title="Too many patients share this number to tell who called">
        {match.count} patients share this number
      </Link>
    );
  return (
    <ul className="space-y-1.5">
      {match.patients.length > 1 && <li className="text-[11px] text-slate-500">{match.patients.length} patients share this number</li>}
      {match.patients.map((p) => (
        <li key={p.id}>
          <Link href={href(p.id)} scroll={false} className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-brand-700 hover:text-brand-800 hover:underline" title="View this patient's details from Semble">
            <UserRound className="size-3.5 text-slate-400" aria-hidden />
            {p.name}
          </Link>
          <PatientId id={p.id} className="flex max-w-56 pl-5" />
        </li>
      ))}
    </ul>
  );
}
