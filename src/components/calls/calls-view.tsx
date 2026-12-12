import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, CalendarCheck, FileText, MapPin, PhoneCall, PhoneMissed, UserRound } from "lucide-react";
import Link from "next/link";
import { Fragment, Suspense } from "react";
import { DialogLoading, PatientDialog } from "@/components/semble/patient-dialog";
import { PatientId } from "@/components/semble/patient-id";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { inputClass, buttonClass } from "@/components/ui/styles";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { todayIn } from "@/lib/dates";
import type { WaitBenchmarks, WaitCall } from "@/lib/call-wait";
import { formatDateTime, formatGbp } from "@/lib/format";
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
  periodRange,
  COACH_FILTERS,
  type CoachFilter,
  semblePatientMatches,
  semblePatientsForCalls,
  TILES,
  type CallFilters,
  type CallPatient,
  type CallRow,
  type PatientMatch,
  type Tile,
} from "@/modules/calls/service";
import { CALLBACK_STATUSES, callbackThreads, type CallbackStatus, type CallbackThread } from "@/modules/calls/callbacks";
import type { Scope } from "@/lib/rbac/permissions";
import { HoverCard } from "@/components/ui/hover-card";
import { ScoreBadge } from "@/components/leads/score-badge";
import { BOOKING_STATUS, callBookingStatus, NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import { searchAction } from "@/modules/search-tokens/actions";
import { pathWith, tokensFor } from "@/modules/search-tokens/service";
import { CallDialog } from "./call-dialog";
import { CallsPager } from "./calls-pager";
import { CallerHistoryDialog } from "./caller-history-dialog";
import { listMissedCallers, type MissedGroup } from "@/modules/calls/missed-callers";
import { WaitDetails } from "./wait-details";
import { BookingCheckCell } from "@/components/appointments/booking-check-cell";
import { compareCalls } from "@/modules/appointments/service";
import { waitBenchmarks } from "@/modules/calls/waiting";
import { CallbackBadge, CallbackDetails } from "./callback-log";
import { DateRangePicker } from "./date-range-picker";
import { RecordingPlayer } from "./recording-player";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { PhoneNumber } from "./click-to-call";
import { BookingSourceBadge } from "@/components/semble/booking-source-badge";
import { QUALITY_HELP, QualityChip } from "@/components/coaching/quality";
import { coachingForCalls, coachingScope, listCallStaff, qualityForCalls, type CallQuality } from "@/modules/coaching/service";
import { CoachingInfo } from "@/components/coaching/coaching-info";
import { coachingPoints } from "@/components/coaching/coaching-points";
import { StaffCoachingSummary } from "@/components/coaching/staff-coaching-summary";

const OUTCOME_STYLE: Record<string, string> = {
  answered: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  missed: "bg-rose-50 text-rose-700 ring-rose-200",
  voicemail: "bg-amber-50 text-amber-800 ring-amber-200",
  outbound: "bg-sky-50 text-sky-700 ring-sky-200",
  unknown: "bg-slate-50 text-slate-600 ring-slate-200",
};

/** Only the fields the waiting time popover needs (the whole row would be sent to the browser). */
function waitCall(c: WaitCall): WaitCall {
  const { id, direction, outcome, startedAt, answeredAt, endedAt, durationSec, xelionUserName, phoneLineName } = c;
  return { id, direction, outcome, startedAt, answeredAt, endedAt, durationSec, xelionUserName, phoneLineName };
}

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
function Party({ number, name, callable = false }: { number: string | null; name: string | null; callable?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="whitespace-nowrap font-medium tabular-nums text-slate-900" title={number ?? undefined}>
        {callable ? <PhoneNumber number={number} label={phone(number)} className="font-medium" /> : phone(number)}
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
  basePath: "/calls" | "/calls/missed" | "/dashboard";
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
  /** Missed Calls: the number (last 10 digits) whose call history is open in the popup. The URL carries one of the caller's call ids (?caller=), never the number. */
  openCaller?: string;
  /** Code standing for the search text (?s=); the text itself is never put in a URL. */
  search?: string;
  /** Dashboard: show the filters and the figures only, without the call list below. */
  hideList?: boolean;
};

export async function CallsView({ user, scope, filters: requested, timeZone, basePath, fixedOutcome, insights, showBooking, openPatient, openCall, openCaller, hideList, search }: Props) {
  const missedPage = fixedOutcome === "missed";
  // Coaching filters only for users allowed to see coaching (the notes say how a call was handled).
  const canCoach = coachingScope(user) !== null;
  const filters: CallFilters = canCoach || !requested.coach ? requested : { ...requested, coach: undefined };
  const [stats, missed, list, lines, waitUsual, staffList] = await Promise.all([
    insights || missedPage ? null : callStats(user, scope, filters, timeZone),
    missedPage ? missedStats(user, scope, filters, timeZone) : null,
    // Missed Calls: one row per caller, repeated misses from the same number grouped (modules/calls/missed-callers).
    hideList ? { rows: [], total: 0 } : missedPage ? listMissedCallers(user, scope, filters, timeZone) : listCalls(user, scope, filters, timeZone),
    listPhoneLineNames(),
    // The usual wait per location, to compare each call's waiting time with (waiting time details).
    hideList ? ({} as WaitBenchmarks) : waitBenchmarks(user, scope, timeZone),
    // All Calls: the "Staff member" filter.
    showBooking ? listCallStaff(user, scope) : Promise.resolve([]),
  ]);
  const { rows, total } = list;
  // Missed Calls: each row is the newest missed call of its caller; the group holds the count and every attempt.
  const groups = (list as { groups?: Map<string, MissedGroup> }).groups ?? null;
  const missedCalls = (list as { missedCalls?: number }).missedCalls ?? total;
  const size = filters.size ?? PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(total / size));
  // Semble patient details are shown only to users allowed to see Semble data.
  const showPatients = Boolean(showBooking && can(user, "semble.read"));
  const ids = rows.map((r) => r.id);
  // The details of the page's calls, all fetched at once (each needs only the rows, not the others).
  const [threads, patients, bookingChecks, quality, coaching, missedPatients] = await Promise.all([
    // Missed Calls: what happened after each miss (callbacks, the caller ringing again).
    missedPage ? callbackThreads(ids) : new Map<string, CallbackThread>(),
    showPatients ? semblePatientsForCalls(rows) : new Map<string, CallPatient[]>(),
    showPatients ? compareCalls(rows, timeZone) : null,
    // Call quality (AI coaching: the clinic's five checks), for users allowed to see coaching. Not on Missed Calls.
    missedPage ? null : qualityForCalls(user, ids),
    // All Calls: the AI coaching notes of each call, in a popup from the (i) icon by the staff member's name (users allowed to see coaching).
    showBooking ? coachingForCalls(user, ids) : null,
    // Missed Calls: the Semble patient(s) with the caller's number, or "Patient Not Found".
    missedPage && can(user, "semble.read") ? semblePatientMatches(rows) : null,
  ]);
  // "N patients share this number" links search Semble by the number: by code, never with the number in the URL.
  const numberSearches = missedPatients
    ? await tokensFor(user.id, [...missedPatients.values()].map((m) => (m.status === "several" ? m.number : null)))
    : new Map<string, string>();

  const query = (extra: Partial<Record<string, string | number | undefined>>) => {
    const p = new URLSearchParams();
    const base = {
      ...periodParams(filters),
      direction: filters.direction,
      outcome: fixedOutcome ? undefined : filters.outcome,
      recording: filters.recording === undefined ? undefined : filters.recording ? "yes" : "no",
      line: filters.line,
      source: filters.source,
      staff: filters.staff,
      coach: filters.coach,
      s: search,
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
  // The Missed tile opens the Missed Calls page (callbacks, grouped callers) for the same period, line, source and search.
  const missedPageHref = (() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...periodParams(filters), line: filters.line, source: filters.source, s: search }))
      if (v !== undefined && v !== "") p.set(k, String(v));
    const qs = p.toString();
    return qs ? `/calls/missed?${qs}` : "/calls/missed";
  })();
  /** Opens (or, with undefined, closes) the patient popup, keeping the current filters and page. */
  const patientHref = (id: string | undefined) => query({ page: filters.page > 1 ? filters.page : undefined, patient: id });
  /** Opens (or closes) the call details popup the same way. */
  const callHref = (id: string | undefined) => query({ page: filters.page > 1 ? filters.page : undefined, call: id });
  /** Missed Calls: opens (or closes) the call history of a number. */
  const callerHref = (callId: string | undefined) => query({ page: filters.page > 1 ? filters.page : undefined, caller: callId });

  return (
    <div className="space-y-6">
      {/* New calls arrive from Xelion every couple of minutes: keep the cards and list current without a manual refresh. */}
      <AutoRefresh seconds={30} />
      {(stats || missed) && (
      <div className="space-y-3">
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
          <Stat label="Missed" value={stats.missed} tone="rose" href={missedPageHref} note="Open Missed Calls: who to ring back, callbacks and repeat callers" />
          <Stat label="With recording" value={stats.withRecording} href={tileHref("recording")} active={filters.tile === "recording"} note="Show calls with a recording" />
          {showBooking && (
            <Stat label="Bookings" value={stats.booked} tone="brand" href={tileHref("booked")} active={filters.tile === "booked"} note="Show calls followed by a confirmed Semble booking" />
          )}
        </div>
      ) : null}
      </div>
      )}

      <form action={searchAction} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <input type="hidden" name="_path" value={basePath} />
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
        {showBooking && staffList.length > 0 && (
          <label>
            <span className="block text-xs font-medium text-slate-600">Staff member</span>
            <select name="staff" defaultValue={filters.staff ?? ""} className={clsx(inputClass, "mt-1 max-w-56")}>
              <option value="">All</option>
              {staffList.map((p) => (
                <option key={p.ref} value={p.ref}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {showBooking && canCoach && (
          <label>
            <span className="block text-xs font-medium text-slate-600">Coaching</span>
            <select name="coach" defaultValue={filters.coach ?? ""} className={clsx(inputClass, "mt-1")}>
              <option value="">All calls</option>
              {(Object.keys(COACH_FILTERS) as CoachFilter[]).map((k) => (
                <option key={k} value={k}>
                  {COACH_FILTERS[k]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          <span className="block text-xs font-medium text-slate-600">Booking source</span>
          <select name="source" defaultValue={filters.source ?? ""} className={clsx(inputClass, "mt-1")}>
            <option value="">All</option>
            <option value="online">Online</option>
            <option value="calendar">Calendar</option>
          </select>
        </label>
        <button type="submit" className={buttonClass("primary")}>
          Apply
        </button>
        <Link href={basePath} className={buttonClass("secondary")}>
          Reset
        </Link>
      </form>

      {/* All Calls filtered to one staff member: their coaching figures and overall coaching summary. */}
      {showBooking && canCoach && filters.staff && !hideList && (
        <Suspense fallback={null}>
          <StaffCoachingSummary user={user} staffRef={filters.staff} bounds={periodRange(filters, timeZone)} timeZone={timeZone} callHref={(id) => callHref(id)} />
        </Suspense>
      )}

      {insights}

      {!hideList && (
      <section id="calls" className="scroll-mt-18 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {groups && total > 0 && (
          <p className="border-b border-slate-200 bg-slate-50/60 px-4 py-2.5 text-sm text-slate-600">
            <strong className="font-semibold text-slate-900">{missedCalls.toLocaleString("en-GB")}</strong> missed {missedCalls === 1 ? "call" : "calls"} from{" "}
            <strong className="font-semibold text-slate-900">{total.toLocaleString("en-GB")}</strong> {total === 1 ? "number" : "numbers"}. Repeated calls from the same number are shown once; click the number for its full call history.
          </p>
        )}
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
          // The list scrolls inside its own box so the column headings stay pinned at its top. The box leaves room for the
          // sticky top bar (3.5rem), the pager under it and the page padding: scrolled to the bottom of the page, the whole
          // box still fits below the top bar, so the bar never covers the headings (and nothing overlaps the pager).
          <div className="max-h-[calc(100dvh-13rem)] overflow-auto overscroll-contain">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 shadow-[0_1px_0_var(--color-slate-200)]">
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
                  <th className="px-4 py-3" title="Incoming calls: seconds from the call reaching the clinic's phone system until a staff member picked up. Missed calls: how long the caller waited before the call ended unanswered.">
                    Waiting time
                  </th>
                  <th className="px-4 py-3" title="Talk time, from pick-up to hang-up">Duration</th>
                  <th className="px-4 py-3">Handled by</th>
                  {quality && (
                    <th className="px-4 py-3" title={QUALITY_HELP}>
                      Quality
                    </th>
                  )}
                  <th className="px-4 py-3">Location</th>
                  {showBooking && <th className="px-4 py-3">Booking status</th>}
                  {bookingChecks && (
                    <th className="px-4 py-3" title="The appointment date and time said on the call next to the booking in Semble. Hover for the details, click to open the full comparison.">
                      Call vs Semble
                    </th>
                  )}
                  {showPatients && (
                    <th className="px-4 py-3" title="How the booking linked to this call was made in Semble: Online (online booking) or Calendar (added by staff)">
                      Booking source
                    </th>
                  )}
                  {showPatients && (
                    <th className="px-4 py-3" title="Price of the appointment booked after this call, as recorded in Semble">
                      Appointment price
                    </th>
                  )}
                  {showPatients && <th className="px-4 py-3">Semble patient</th>}
                  {!fixedOutcome && <th className="px-4 py-3">AI opportunity</th>}
                  <th className="px-4 py-3">Recording</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <Fragment key={c.id}>
                  <tr className="align-top hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-2">
                        {c.direction === "inbound" ? (
                          <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" />
                        ) : (
                          <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />
                        )}
                        <span className="tabular-nums text-slate-700">{formatDateTime(c.startedAt, timeZone)}</span>
                      </div>
                      {(groups?.get(c.id)?.count ?? 1) > 1 && (
                        <p className="mt-0.5 pl-6 text-xs tabular-nums text-slate-500" title="The first missed call from this number in the period">
                          First: {formatDateTime(groups!.get(c.id)!.firstAt, timeZone)}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {groups?.get(c.id)?.callerKey ? (
                        <MissedCaller c={c} group={groups.get(c.id)!} href={callerHref(c.id)} timeZone={timeZone} />
                      ) : (
                        <Party number={c.fromNumber} name={c.direction === "outbound" ? null : c.fromName} callable={c.direction === "inbound"} />
                      )}
                    </td>
                    {missedPatients && (
                      <td className="px-4 py-3">
                        <MissedPatient match={missedPatients.get(c.id)} href={patientHref} searchCode={numberSearches} />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <Party number={c.toNumber} name={c.direction === "inbound" ? null : c.toName} callable={c.direction === "outbound"} />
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
                              {c.ai?.patientPhone && <p className="whitespace-nowrap text-xs tabular-nums text-slate-500">Gave <PhoneNumber number={c.ai.patientPhone} label={phone(c.ai.patientPhone.startsWith("0") ? `+44${c.ai.patientPhone.slice(1)}` : c.ai.patientPhone)} /></p>}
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
                    <td className="whitespace-nowrap px-4 py-3">
                      <WaitDetails call={waitCall(c)} timeZone={timeZone} benchmark={c.phoneLineName ? waitUsual[c.phoneLineName] : null} callHref={callHref(c.id)} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{duration(c.durationSec)}</td>
                    <td className="px-4 py-3 text-slate-700">
                      {/* All Calls: the call's AI coaching notes, in a popup from the (i) icon in front of the staff member's name. */}
                      {coaching?.has(c.id) ? (
                        <span className="inline-flex items-center gap-1.5">
                          <CoachingInfo points={coachingPoints(coaching.get(c.id)!)} />
                          {c.xelionUserName ?? <span className="text-slate-400">—</span>}
                        </span>
                      ) : c.xelionUserName ??
                        (missedPage ? <MissedHandledBy thread={threads.get(c.id)} line={c.phoneLineName} href={callHref(c.id)} /> : <span className="text-slate-400">—</span>)}
                    </td>
                    {quality && (
                      <td className="whitespace-nowrap px-4 py-3">
                        <QualityCell quality={quality.get(c.id)} href={`${callHref(c.id)}#coaching`} />
                      </td>
                    )}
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
                            return (
                              <span className="flex flex-col items-start gap-1">
                                {showPatients && c.booking.patientId ? (
                                  <Link href={patientHref(c.booking.patientId)} scroll={false} title={tip} className={clsx(badge, "hover:bg-emerald-100")}>
                                    <CalendarCheck className="size-3" aria-hidden />
                                    Booked
                                  </Link>
                                ) : (
                                  <span title={tip} className={badge}>
                                    <CalendarCheck className="size-3" aria-hidden />
                                    Booked
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                      </td>
                    )}
                    {bookingChecks && (
                      <td className="px-4 py-3">
                        <BookingCheckCell result={bookingChecks.get(c.id)} href={callHref(c.id)} />
                      </td>
                    )}
                    {showPatients && (
                      <td className="whitespace-nowrap px-4 py-3">
                        {c.bookingConfirmed ? (
                          <Link href={`${callHref(c.id)}#booking-details`} scroll={false} title="Click to read the Semble booking details" className="inline-flex rounded-full hover:opacity-80 hover:ring-2 hover:ring-brand-200">
                            <BookingSourceBadge booking={c.booking} showUnknown unknownText="Not Available" />
                          </Link>
                        ) : (
                          <NotAvailable />
                        )}
                      </td>
                    )}
                    {showPatients && (
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-800">
                        {c.bookingConfirmed && formatGbp(c.booking.price) ? (
                          <Link href={`${callHref(c.id)}#booking-details`} scroll={false} title="Click to read the Semble booking details" className="font-medium text-brand-700 hover:underline">
                            {formatGbp(c.booking.price)}
                          </Link>
                        ) : (
                          <NotAvailable />
                        )}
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
                                <SembleProfileLink patientId={p.id} className="pl-5" />
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <SembleProfileLink patientId={null} />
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
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span>
                {((filters.page - 1) * size + 1).toLocaleString("en-GB")}–{Math.min(filters.page * size, total).toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} {groups ? "callers" : "calls"}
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
      {missedPage && openCaller && !openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallerHistoryDialog
            user={user}
            callerKey={openCaller}
            group={[...(groups?.values() ?? [])].find((g) => g.callerKey === openCaller)}
            periodLabel={periodLabel(filters)}
            timeZone={timeZone}
            closeHref={callerHref(undefined)}
            callHref={(id) => callHref(id)}
          />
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

/**
 * Missed Calls "Handled by": nobody answered the call itself (Xelion records no
 * staff member on a missed call, only the line it rang), so this shows who dealt
 * with it afterwards, from the callback log: who rang the caller back, who
 * answered when they rang again, or who tried to ring back.
 */
function MissedHandledBy({ thread, line, href }: { thread: CallbackThread | undefined; line: string | null; href: string }) {
  const followUps = thread?.entries.slice(1) ?? [];
  // The log stops at the first call that reached the caller, so for those statuses it is the last entry.
  const reached = thread?.status === "called_back" || thread?.status === "rang_again" ? followUps.at(-1) : undefined;
  const tried = followUps.filter((e) => e.direction === "outbound" && e.handledBy).at(-1);
  const who = reached?.handledBy ?? tried?.handledBy;
  if (!who)
    return (
      <span className="block text-xs text-slate-400" title="Nobody answered this call and nobody has rung the caller back yet">
        Not handled yet
        {line && <span className="block">Rang {line}</span>}
      </span>
    );
  const how = reached ? (thread!.status === "called_back" ? "Called back" : "Answered when they rang again") : "Tried to ring back";
  return (
    <Link href={href} scroll={false} title="Open the call and its callback log" className="block hover:opacity-80">
      <span className="block font-medium text-slate-900">{who}</span>
      <span className={clsx("block whitespace-nowrap text-xs", reached ? "text-emerald-700" : "text-amber-700")}>{how}</span>
    </Link>
  );
}

/** How many attempts the hover list shows; the history popup shows all of them. */
const HOVER_ATTEMPTS = 10;

/**
 * Missed Calls: the caller's number (a link to its call history) and, when the
 * number missed more than once in the period, "N Times Missed" with the time of
 * each attempt on hover.
 */
function MissedCaller({ c, group, href, timeZone }: { c: CallRow; group: MissedGroup; href: string; timeZone: string }) {
  const shown = group.attempts.slice(0, HOVER_ATTEMPTS);
  return (
    <div className="min-w-0">
      <div className="flex items-start gap-1.5">
        <Link href={href} scroll={false} title="Show every call with this number" className="block min-w-0 rounded-md hover:opacity-80">
          <span className="block font-medium tabular-nums text-brand-700 hover:underline">{phone(c.fromNumber)}</span>
          {c.fromName && c.fromName !== c.fromNumber && <span className="block truncate text-xs text-slate-500">{c.fromName}</span>}
        </Link>
        <PhoneNumber number={c.fromNumber} iconOnly />
      </div>
      {group.count > 1 && (
        <HoverCard
          content={
            <div className="space-y-1.5 text-xs">
              <p className="font-semibold text-slate-900">{group.count} missed calls from this number</p>
              <ol className="space-y-0.5">
                {shown.map((a, i) => (
                  <li key={a.id} className="flex justify-between gap-3 tabular-nums text-slate-700">
                    <span>{formatDateTime(new Date(a.at), timeZone)}</span>
                    <span className="text-slate-500">#{group.attempts.length - i}</span>
                  </li>
                ))}
              </ol>
              {group.count > shown.length && <p className="text-slate-500">and {group.count - shown.length} earlier</p>}
              <p className="text-slate-500">Click for the full call history.</p>
            </div>
          }
        >
          <Link
            href={href}
            scroll={false}
            className="mt-1 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-100"
          >
            <PhoneMissed className="size-3" aria-hidden />
            {group.count} Times Missed
          </Link>
        </HoverCard>
      )}
    </div>
  );
}

/** No matched Semble booking, or Semble did not record the value. */
function NotAvailable() {
  return <span className="text-xs text-slate-400">Not Available</span>;
}

/** Missed Calls: the Semble patient(s) with the caller's number (name and Patient ID), or "Patient Not Found". */
function MissedPatient({ match, href, searchCode }: { match: PatientMatch | undefined; href: (id: string | undefined) => string; searchCode: Map<string, string> }) {
  if (!match || match.status === "no_number") return <span className="text-xs text-slate-400">No caller number</span>;
  if (match.status === "not_found")
    return (
      <span className="block whitespace-nowrap text-xs">
        <span className="block font-medium text-slate-500">Patient Not Found</span>
        <SembleProfileLink patientId={null} noPatientText="No Semble profile to open" />
      </span>
    );
  if (match.status === "several")
    return (
      <Link href={pathWith("/semble/patients", { s: searchCode.get(match.number.trim().slice(0, 100)) })} className="text-xs font-medium text-amber-700 hover:underline" title="Too many patients share this number to tell who called">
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
          <SembleProfileLink patientId={p.id} className="pl-5" />
        </li>
      ))}
    </ul>
  );
}

/** All Calls "Quality": the call's quality score (click for the five checks), or why there is none. */
function QualityCell({ quality, href }: { quality: CallQuality | undefined; href: string }) {
  if (!quality) return <span className="text-slate-400" title="Not scored yet: calls are scored once transcribed and coached (none of the five checks may have applied on a very short call)">—</span>;
  if (quality.state === "scored")
    return (
      <Link href={href} scroll={false} className="inline-flex rounded-full hover:opacity-80 hover:ring-2 hover:ring-brand-200" title={`${QUALITY_HELP} Click to see the checks.`}>
        <QualityChip score={quality.score} title={`${QUALITY_HELP} Click to see the checks.`} />
      </Link>
    );
  const text = { pending: "Scoring…", not_coachable: "N/A", no_checks: "N/A" }[quality.state];
  const title = {
    pending: "Waiting for the AI to score this call (a few minutes)",
    not_coachable: "Not a conversation with a patient or enquirer (internal, supplier, wrong number…), so not scored",
    no_checks: "None of the quality checks applied on this call",
  }[quality.state];
  return (
    <Link href={href} scroll={false} className="text-xs text-slate-400 hover:text-slate-600" title={title}>
      {text}
    </Link>
  );
}
