import clsx from "clsx";
import { Sparkles } from "lucide-react";
import Link from "next/link";
import type { CurrentUser } from "@/lib/auth/dal";
import type { Scope } from "@/lib/rbac/permissions";
import { BOOKING_WINDOW_DAYS, getCallAnalysis } from "@/modules/calls/analysis";
import { periodLabel, periodParams, periodRange, type CallFilters } from "@/modules/calls/service";
import { QUALITY_HELP } from "@/components/coaching/quality";
import { coachingScope } from "@/modules/coaching/service";
import { CallsByDay } from "./calls-by-day";
import { StaffMemberDialog } from "./staff-member-dialog";
import { CallsOutcomeDonut, type DonutSlice } from "./calls-outcome-donut";
import { CallsTimelineChart } from "./calls-timeline-chart";

const fmt = (n: number) => n.toLocaleString("en-GB");
const rate = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");

function Kpi({ label, value, note, href, awaiting }: { label: string; value?: string; note: string; href?: string; awaiting?: boolean }) {
  const body = (
    <>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      {awaiting ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-slate-400">
          <Sparkles className="size-4" aria-hidden />
          Not available yet
        </p>
      ) : (
        <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums text-slate-900">{value}</p>
      )}
      <p className="mt-1 truncate text-xs text-slate-500" title={note}>
        {note}
      </p>
    </>
  );
  const cls = "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm";
  return href ? (
    <Link href={href} className={clsx(cls, "transition hover:border-brand-300 hover:shadow-md")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Card({ title, note, className, children }: { title: string; note?: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={clsx("min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {note && <p className="text-xs text-slate-500">{note}</p>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

const th = "px-3 py-2.5 font-medium";
const td = "px-3 py-2 tabular-nums";

/**
 * All Calls analysis, styled after the clinic's call-analysis report: KPI
 * tiles, calls over time, incoming calls by result, and tables by clinic line
 * and by staff member. Follows the filters above it.
 */
export async function CallsAnalysis({
  user,
  scope,
  filters,
  timeZone,
  openMember,
  memberHref,
  callHref,
}: {
  user: CurrentUser;
  scope: Scope;
  filters: CallFilters;
  timeZone: string;
  /** Xelion user whose details popup is open (?member=). */
  openMember?: string;
  /** Opens (or, with undefined, closes) a staff member's details, keeping the filters. */
  memberHref: (ref: string | undefined) => string;
  callHref: (id: string) => string;
}) {
  // The page number only affects the call list below, so it is left out of the cache key.
  const f: Omit<CallFilters, "page"> = { period: filters.period, from: filters.from, to: filters.to, direction: filters.direction, outcome: filters.outcome, recording: filters.recording, line: filters.line, source: filters.source, q: filters.q };
  const { start, end } = periodRange(f, timeZone);
  const a = await getCallAnalysis(user.id, scope, f, start, timeZone, end);
  const k = a.kpi;
  // Quality scores come from staff coaching: shown only when the user's coaching access covers the same calls.
  const coaching = coachingScope(user);
  const rank = { own: 1, team: 2, all: 3 } as const;
  const showQuality = coaching !== null && rank[coaching] >= rank[scope];
  const periodQuery = new URLSearchParams(Object.entries(periodParams(filters)).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const missedHref = `/calls/missed?${periodQuery}`;

  const slices: DonutSlice[] = [
    { key: "booked", label: "Booked", value: k.all.booked, color: "#f47230" },
    { key: "answered", label: "Answered", value: k.all.answered, color: "#6a4ce2" },
    { key: "missed", label: "Not answered", value: k.all.notAnswered, color: "#00b894" },
    { key: "voicemail", label: "Voicemail", value: k.all.voicemail, color: "#f2a600" },
    { key: "other", label: "No result recorded", value: k.all.noResult, color: "#94a3b8" },
  ];

  return (
    <div className="space-y-6">
      {/* KPI tiles */}
      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Total calls" value={fmt(k.total)} note={`${fmt(k.incoming)} in · ${fmt(k.outgoing)} out`} />
        <Kpi label="Booked calls" value={fmt(k.booked)} note={`Booking in Semble within ${BOOKING_WINDOW_DAYS} days`} />
        <Kpi label="Conversion rate" value={rate(k.booked, k.incoming)} note="Booked ÷ incoming calls" />
        <Kpi label="Missed, no booking" value={fmt(k.missedNotBooked)} note={`${fmt(k.missed)} missed in total`} href={missedHref} />
        {!showQuality ? (
          <Kpi label="Quality score" awaiting note="Needs access to staff coaching" />
        ) : k.quality === null ? (
          <Kpi label="Quality score" awaiting note="No calls scored by the AI yet" />
        ) : (
          <Kpi label="Quality score" value={`${k.quality}%`} note={`Average of ${fmt(k.qualityScored)} calls scored by the AI`} href="/staff/coaching" />
        )}
      </section>

      {/* Charts */}
      <div className="grid gap-6 xl:grid-cols-5">
        <Card title={`Calls per ${a.unit}`} note={`${periodLabel(filters)} · clinic time`} className="xl:col-span-3">
          <CallsTimelineChart points={a.timeline} unit={a.unit} />
        </Card>
        <Card title="All calls by result" note={`${fmt(k.incoming)} in · ${fmt(k.outgoing)} out`} className="xl:col-span-2">
          <CallsOutcomeDonut
            slices={slices}
            totalLabel="calls"
            caption="Every call, incoming and outgoing, counted once. Answered: the clinic answered, or the patient picked up when the clinic called. Not answered: missed incoming calls, and outgoing calls the patient did not pick up. Calls followed by a booking show as Booked."
          />
        </Card>
      </div>

      {/* Day by day */}
      <Card title={`Calls ${a.unit === "hour" ? "hour" : a.unit === "month" ? "month" : "day"} by ${a.unit === "hour" ? "hour" : a.unit === "month" ? "month" : "day"}`} note="Newest first · every call, incoming and outgoing · clinic time">
        <CallsByDay points={a.timeline} unit={a.unit} />
      </Card>

      {/* Tables */}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="By clinic line" note="Conversion = booked ÷ incoming">
          {a.lines.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No calls in this period.</p>
          ) : (
            <div className="-mx-5 -my-5 max-h-96 overflow-auto">
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className={clsx(th, "pl-5")}>Clinic line</th>
                    <th className={clsx(th, "text-right")}>Calls</th>
                    <th className={clsx(th, "text-right")}>Booked</th>
                    <th className={clsx(th, "text-right")}>Conv. %</th>
                    <th className={clsx(th, "text-right")}>Answered</th>
                    <th className={clsx(th, "pr-5 text-right")}>Missed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {a.lines.map((l, i) => (
                    <tr key={l.name} className="hover:bg-slate-50/60">
                      <td className="py-2 pl-5 pr-3">
                        <Link href={`/calls?${periodQuery}&line=${encodeURIComponent(l.name)}`} className="font-medium text-slate-900 hover:text-brand-700">
                          <span className="mr-1.5 text-xs tabular-nums text-slate-400">{i + 1}.</span>
                          {l.name}
                        </Link>
                      </td>
                      <td className={clsx(td, "text-right")}>{fmt(l.calls)}</td>
                      <td className={clsx(td, "text-right")}>{fmt(l.booked)}</td>
                      <td className={clsx(td, "text-right")}>{rate(l.booked, l.incoming)}</td>
                      <td className={clsx(td, "text-right")}>{fmt(l.answered)}</td>
                      <td className={clsx(td, "pr-5 text-right", l.missed > 0 && "text-rose-700")}>{fmt(l.missed)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="By staff member" note="Click a name for details · Conversion = booked ÷ answered">
          {a.staff.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No calls handled by staff in this period.</p>
          ) : (
            <div className="-mx-5 -my-5 max-h-96 overflow-auto">
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className={clsx(th, "pl-5")}>Staff member</th>
                    <th className={clsx(th, "text-right")}>Answered</th>
                    <th className={clsx(th, "text-right")}>Booked</th>
                    <th className={clsx(th, "text-right")}>Conv. %</th>
                    <th className={clsx(th, "pr-5 text-right")}>Outgoing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {a.staff.map((s, i) => (
                    <tr key={s.ref} className="hover:bg-slate-50/60">
                      <td className="py-2 pl-5 pr-3">
                        <Link href={memberHref(s.ref)} scroll={false} className="font-medium text-slate-900 hover:text-brand-700 hover:underline" title="Show this staff member's details">
                          <span className="mr-1.5 text-xs tabular-nums text-slate-400">{i + 1}.</span>
                          {s.name ?? <span className="text-slate-500">Xelion user {s.ref}</span>}
                        </Link>
                      </td>
                      <td className={clsx(td, "text-right")}>{fmt(s.answered)}</td>
                      <td className={clsx(td, "text-right")}>{fmt(s.booked)}</td>
                      <td className={clsx(td, "text-right")}>{rate(s.booked, s.answered)}</td>
                      <td className={clsx(td, "pr-5 text-right")}>{fmt(s.outgoing)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <p className="text-xs text-slate-500">
        A call counts as <strong className="font-medium text-slate-700">booked</strong> when Semble shows a booking created for a patient with the caller&apos;s phone number within{" "}
        {BOOKING_WINDOW_DAYS} days after the call.
        {showQuality && <> {QUALITY_HELP} Scored by the AI on answered calls of 30 seconds or more with a transcript.</>}
      </p>

      {openMember && (
        <StaffMemberDialog
          user={user}
          row={a.staff.find((s) => s.ref === openMember)}
          staffRef={openMember}
          periodLabel={periodLabel(filters)}
          start={start}
          end={end}
          showQuality={showQuality}
          closeHref={memberHref(undefined)}
          callHref={callHref}
          timeZone={timeZone}
        />
      )}
    </div>
  );
}
