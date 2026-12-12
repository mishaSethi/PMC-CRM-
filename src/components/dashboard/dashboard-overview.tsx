import clsx from "clsx";
import {
  Activity,
  ArrowRight,
  BarChart3,
  CalendarCheck,
  Clock,
  type LucideIcon,
  MapPin,
  PhoneMissed,
  Sparkles,
  Target,
  Users,
} from "lucide-react";
import Link from "next/link";
import { PhoneNumber } from "@/components/calls/click-to-call";
import { CallsByDay } from "@/components/calls/calls-by-day";
import { CallsOutcomeDonut, type DonutSlice } from "@/components/calls/calls-outcome-donut";
import { CallsTimelineChart } from "@/components/calls/calls-timeline-chart";
import { StaffMemberDialog } from "@/components/calls/staff-member-dialog";
import { QUALITY_HELP } from "@/components/coaching/quality";
import { ActivityChart } from "@/components/dashboard/activity-chart";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { todayIn } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import type { Scope } from "@/lib/rbac/permissions";
import { OPPORTUNITY_LEVELS, type OpportunityLevel } from "@/modules/analysis/contract";
import { BOOKING_WINDOW_DAYS, getCallAnalysis } from "@/modules/calls/analysis";
import { periodLabel, periodParams, periodRange, type CallFilters } from "@/modules/calls/service";
import { coachingScope } from "@/modules/coaching/service";
import { getDashboardFigures } from "@/modules/dashboard/service";

/**
 * The Dashboard: every CRM figure for the calls matching the filters above it,
 * in one place – the former Call Analysis (bookings, conversion, calls over
 * time, results, clinic lines, staff) together with the dashboard's own figures
 * (calls today, distinct callers, confirmed bookings, incoming calls by result,
 * latest missed calls), what happened after missed calls and the AI missed
 * opportunities.
 */

const fmt = (n: number) => n.toLocaleString("en-GB");
const rate = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

type Tone = "rose" | "emerald" | "amber" | "sky" | "brand";
const TONE: Record<Tone, string> = {
  rose: "text-rose-700",
  emerald: "text-emerald-700",
  amber: "text-amber-700",
  sky: "text-sky-700",
  brand: "text-brand-700",
};

function Kpi({ label, value, note, href, tone, awaiting }: { label: string; value?: string; note: string; href?: string; tone?: Tone; awaiting?: string }) {
  const body = (
    <>
      <p className="truncate text-xs font-medium text-slate-500" title={label}>
        {label}
      </p>
      {awaiting ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-slate-400">
          <Sparkles className="size-4" aria-hidden />
          {awaiting}
        </p>
      ) : (
        <p className={clsx("mt-1 text-3xl font-semibold tracking-tight tabular-nums", tone ? TONE[tone] : "text-slate-900")}>{value}</p>
      )}
      <p className="mt-1 truncate text-xs text-slate-500" title={note}>
        {note}
      </p>
    </>
  );
  const cls = "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm";
  return href ? (
    <Link href={href} className={clsx(cls, "transition hover:border-brand-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-brand-600")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Card({ title, icon: Icon, note, action, href, className, children }: { title: string; icon?: LucideIcon; note?: string; action?: React.ReactNode; /** Makes the title a link to the full list behind the card. */ href?: string; className?: string; children: React.ReactNode }) {
  return (
    // min-w-0: as a grid item the card may shrink below its content's width, so a wide chart cannot push the page sideways on a phone.
    <section className={clsx("min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          {Icon && <Icon className="size-4 text-slate-400" aria-hidden />}
          {href ? (
            <Link href={href} className="group inline-flex items-center gap-1 hover:text-brand-700">
              {title}
              <ArrowRight className="size-3.5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
            </Link>
          ) : (
            title
          )}
        </h3>
        {(note || action) && (
          <div className="flex items-center gap-3">
            {note && <p className="text-xs text-slate-500">{note}</p>}
            {action}
          </div>
        )}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div>
        <h2 id={id} className="text-lg font-semibold tracking-tight text-slate-900">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-slate-600">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-6 text-center text-sm text-slate-500">{text}</p>;
}

const th = "px-3 py-2.5 font-medium";
const td = "px-3 py-2 tabular-nums";

export async function DashboardOverview({
  user,
  scope,
  filters,
  timeZone,
  search,
  openMember,
  memberHref,
  callHref,
}: {
  user: CurrentUser;
  scope: Scope;
  filters: CallFilters;
  timeZone: string;
  /** Code standing for the search text (?s=), carried into links to other pages. */
  search?: string;
  /** Xelion user whose details popup is open (?member=). */
  openMember?: string;
  /** Opens (or, with undefined, closes) a staff member's details, keeping the filters. */
  memberHref: (ref: string | undefined) => string;
  callHref: (id: string) => string;
}) {
  // The page number only affects call lists, so it is left out (and out of the analysis cache key).
  const f: Omit<CallFilters, "page"> = { period: filters.period, from: filters.from, to: filters.to, direction: filters.direction, outcome: filters.outcome, recording: filters.recording, line: filters.line, source: filters.source, q: filters.q };
  const { start, end } = periodRange(f, timeZone);
  const [a, d] = await Promise.all([
    getCallAnalysis(user.id, scope, f, start, timeZone, end),
    getDashboardFigures(user, scope, f, start, end, timeZone),
  ]);
  const k = a.kpi;
  const label = periodLabel(filters);

  // Quality scores come from staff coaching: shown only when the user's coaching access covers the same calls.
  const coaching = coachingScope(user);
  const rank = { own: 1, team: 2, all: 3 } as const;
  const showQuality = coaching !== null && rank[coaching] >= rank[scope];
  // Bookings confirmed by the booking check come from Semble, so only users who may see Semble data get them.
  const seesBookings = can(user, "semble.read");

  /** A link to another page for the same dates (and line, booking source and search where that page has them). */
  const to = (path: string, extra: Record<string, string | undefined> = {}, keep: ("line" | "source" | "s")[] = []) => {
    const p = new URLSearchParams();
    const kept = { line: filters.line, source: filters.source, s: search };
    for (const [key, v] of Object.entries({ ...periodParams(filters), ...Object.fromEntries(keep.map((x) => [x, kept[x]])), ...extra })) if (v) p.set(key, v);
    const q = p.toString();
    return q ? `${path}?${q}` : path;
  };
  const callsLink = (extra: Record<string, string | undefined> = {}) => to("/calls", extra, ["line", "source", "s"]);
  const missedLink = (extra: Record<string, string | undefined> = {}) => to("/calls/missed", extra, ["line", "source", "s"]);

  const slices: DonutSlice[] = [
    { key: "booked", label: "Booked", value: k.all.booked, color: "#f47230" },
    { key: "answered", label: "Answered", value: k.all.answered, color: "#6a4ce2" },
    { key: "missed", label: "Not answered", value: k.all.notAnswered, color: "#00b894" },
    { key: "voicemail", label: "Voicemail", value: k.all.voicemail, color: "#f2a600" },
    { key: "other", label: "No result recorded", value: k.all.noResult, color: "#94a3b8" },
  ];

  return (
    <div className="space-y-10">
      {/* 1. Overview */}
      <Section id="dash-overview" title="Overview" description={`${label} · ${fmt(d.summary.today)} calls today · ${fmt(d.summary.withRecording)} with a recording`}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <Kpi label="Total calls" value={fmt(k.total)} note={`${fmt(k.incoming)} in · ${fmt(k.outgoing)} out`} href={callsLink()} />
          <Kpi label="Answered calls" value={fmt(k.answered)} tone="emerald" note={`${pct(k.answered, k.incoming)} of incoming`} href={callsLink({ show: "answered" })} />
          <Kpi label="Missed calls" value={fmt(k.missed)} tone="rose" note={`${pct(k.missed, k.incoming)} of incoming`} href={missedLink()} />
          <Kpi label="Voicemail" value={fmt(k.voicemail)} note={`${pct(k.voicemail, k.incoming)} of incoming`} href={callsLink({ outcome: "voicemail" })} />
          <Kpi label="Unique callers" value={fmt(d.summary.uniqueCallers)} note="Different numbers that rang in" href={callsLink({ show: "incoming" })} />
        </div>
      </Section>

      {/* 2. Bookings & conversion */}
      <Section id="dash-bookings" title="Bookings & conversion" description="Calls matched with bookings in Semble.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Booked calls" value={fmt(k.booked)} tone="brand" note={`Booking in Semble within ${BOOKING_WINDOW_DAYS} days`} href={callsLink({ show: "booked" })} />
          <Kpi label="Conversion rate" value={rate(k.booked, k.incoming)} note="Booked ÷ incoming calls" href={callsLink({ show: "booked" })} />
          {seesBookings ? (
            <Kpi label="Confirmed bookings" value={fmt(d.summary.confirmed)} tone="brand" note={`${pct(d.summary.confirmed, k.total)} of calls · checked against Semble`} href={callsLink({ show: "booked" })} />
          ) : (
            <Kpi label="Confirmed bookings" awaiting="No access" note="Needs access to Semble" />
          )}
          <Kpi label="Missed, no booking" value={fmt(k.missedNotBooked)} tone="rose" note={`${fmt(k.missed)} missed in total`} href={missedLink()} />
        </div>
      </Section>

      {/* 3. Missed calls & opportunities */}
      <Section id="dash-missed" title="Missed calls & opportunities" description="The answered calls the AI thinks could still book, and the latest missed calls.">
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Missed opportunities (AI)" icon={Target} href={to("/opportunities")} className="lg:col-span-1">
            <Link href={to("/opportunities")} className="block w-fit hover:opacity-80">
              <p className="text-3xl font-semibold tracking-tight tabular-nums text-amber-700">{fmt(d.ai.opportunities.total)}</p>
            </Link>
            <p className="mb-3 text-xs text-slate-500">answered calls that could still book</p>
            <dl className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
              {(Object.keys(OPPORTUNITY_LEVELS) as OpportunityLevel[]).map((lv) => ({
                label: `${OPPORTUNITY_LEVELS[lv].label} (score ${OPPORTUNITY_LEVELS[lv].min}–${OPPORTUNITY_LEVELS[lv].max})`,
                value: d.ai.opportunities[lv],
                href: to("/opportunities", { level: lv }),
              })).map((r) => (
                <div key={r.label} className="flex items-center justify-between py-2.5">
                  <dt>
                    <Link href={r.href} className="text-slate-700 hover:text-brand-700 hover:underline">
                      {r.label}
                    </Link>
                  </dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{fmt(r.value)}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-slate-500">Answered calls with no confirmed booking, given a priority automatically from the AI&apos;s score of how likely the caller is to book with a good follow-up.</p>
          </Card>
          <Card
            title="Latest missed calls"
            icon={PhoneMissed}
            href={missedLink()}
            className="lg:col-span-2"
            action={
              <Link href={missedLink()} className="text-xs font-medium text-brand-700">
                View all
              </Link>
            }
          >
            {d.missed.length === 0 ? (
              <Empty text="No missed calls in this period." />
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {d.missed.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                    <span className="min-w-0 truncate">
                      <span className="font-medium tabular-nums text-slate-900">{m.fromNumber ? <PhoneNumber number={m.fromNumber} label={m.fromNumber} className="font-medium" /> : "Withheld"}</span>
                      {m.line && <span className="ml-2 text-xs text-slate-500">{m.line}</span>}
                    </span>
                    <Link href={callHref(m.id)} scroll={false} className="whitespace-nowrap text-xs text-slate-500 hover:text-brand-700 hover:underline">
                      {formatDateTime(m.startedAt, timeZone)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </Section>

      {/* 4. Call activity */}
      <Section id="dash-activity" title="Call activity" description="Calls over time and by result, in clinic time.">
        <div className="grid gap-6 xl:grid-cols-5">
          <Card title={`Calls per ${a.unit}`} icon={BarChart3} note="All calls, booked and missed" href={callsLink()} className="xl:col-span-3">
            <CallsTimelineChart points={a.timeline} unit={a.unit} />
          </Card>
          <Card title="All calls by result" note={`${fmt(k.incoming)} in · ${fmt(k.outgoing)} out`} href={callsLink()} className="xl:col-span-2">
            <CallsOutcomeDonut
              slices={slices}
              totalLabel="calls"
              caption="Every call, incoming and outgoing, counted once. Answered: the clinic answered, or the patient picked up when the clinic called. Not answered: missed incoming calls, and outgoing calls the patient did not pick up. Calls followed by a booking show as Booked."
            />
          </Card>
        </div>
        <Card title={`Incoming calls by result – per ${d.unit}`} icon={Activity} note="Answered, missed and voicemail; hover a bar for details" href={callsLink({ show: "incoming" })}>
          {k.total === 0 ? <Empty text="No calls in this period." /> : <ActivityChart data={d.activity} unit={d.unit} endsNow={filters.period !== "custom" || !filters.to || filters.to >= todayIn(timeZone)} />}
        </Card>
        <Card
          title={`Calls ${a.unit === "hour" ? "hour" : a.unit === "month" ? "month" : "day"} by ${a.unit === "hour" ? "hour" : a.unit === "month" ? "month" : "day"}`}
          icon={Clock}
          note="Newest first · every call, incoming and outgoing"
          href={callsLink()}
        >
          <CallsByDay points={a.timeline} unit={a.unit} />
        </Card>
      </Section>

      {/* 5. Clinic lines & staff */}
      <Section id="dash-lines-staff" title="Clinic lines & staff performance" description="Where calls come in and who handles them.">
        <div className="grid gap-6 xl:grid-cols-2">
          <Card title="By clinic line" icon={MapPin} note="Conversion = booked ÷ incoming" href={callsLink()}>
            {a.lines.length === 0 ? (
              <Empty text="No calls in this period." />
            ) : (
              <div className="-mx-5 -my-5 max-h-96 overflow-auto">
                <table className="min-w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th className={clsx(th, "pl-5")}>Clinic line</th>
                      <th className={clsx(th, "text-right")}>Calls</th>
                      <th className={clsx(th, "text-right")}>Incoming</th>
                      <th className={clsx(th, "text-right")}>Answered</th>
                      <th className={clsx(th, "text-right")}>Missed</th>
                      <th className={clsx(th, "text-right")}>Booked</th>
                      <th className={clsx(th, "pr-5 text-right")}>Conv. %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {a.lines.map((l, i) => (
                      <tr key={l.name} className="hover:bg-slate-50/60">
                        <td className="py-2 pl-5 pr-3">
                          <Link href={to("/calls", { line: l.name }, ["source", "s"])} className="font-medium text-slate-900 hover:text-brand-700">
                            <span className="mr-1.5 text-xs tabular-nums text-slate-400">{i + 1}.</span>
                            {l.name}
                          </Link>
                        </td>
                        <td className={clsx(td, "text-right")}>{fmt(l.calls)}</td>
                        <td className={clsx(td, "text-right")}>{fmt(l.incoming)}</td>
                        <td className={clsx(td, "text-right")}>{fmt(l.answered)}</td>
                        <td className={clsx(td, "text-right", l.missed > 0 && "text-rose-700")}>{fmt(l.missed)}</td>
                        <td className={clsx(td, "text-right")}>{fmt(l.booked)}</td>
                        <td className={clsx(td, "pr-5 text-right")}>{rate(l.booked, l.incoming)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card
            title="By staff member"
            icon={Users}
            href="/staff"
            note="Click a name for details"
            action={
              <Link href="/staff" className="text-xs font-medium text-brand-700">
                All staff
              </Link>
            }
          >
            {a.staff.length === 0 ? (
              <Empty text="No calls handled by staff in this period." />
            ) : (
              <div className="-mx-5 -my-5 max-h-96 overflow-auto">
                <table className="min-w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th className={clsx(th, "pl-5")}>Staff member</th>
                      <th className={clsx(th, "text-right")}>Answered</th>
                      <th className={clsx(th, "text-right")}>Outgoing</th>
                      <th className={clsx(th, "text-right")}>Booked</th>
                      <th className={clsx(th, showQuality ? "text-right" : "pr-5 text-right")} title="Booked ÷ answered">
                        Conv. %
                      </th>
                      {showQuality && <th className={clsx(th, "pr-5 text-right")}>Quality</th>}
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
                        <td className={clsx(td, "text-right")}>{fmt(s.outgoing)}</td>
                        <td className={clsx(td, "text-right")}>{fmt(s.booked)}</td>
                        <td className={clsx(td, "text-right", !showQuality && "pr-5")}>{rate(s.booked, s.answered)}</td>
                        {showQuality && <td className={clsx(td, "pr-5 text-right")}>{s.quality === null ? <span className="text-slate-400">—</span> : `${s.quality}%`}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </Section>

      <p className="flex items-start gap-1.5 text-xs text-slate-500">
        <CalendarCheck className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          A call counts as <strong className="font-medium text-slate-700">booked</strong> when Semble shows a booking created for a patient with the caller&apos;s phone number within{" "}
          {BOOKING_WINDOW_DAYS} days after the call. <strong className="font-medium text-slate-700">Confirmed bookings</strong> are calls the booking check has matched to a confirmed Semble booking.
          {showQuality && <> {QUALITY_HELP} Scored by the AI on every transcribed call a staff member handled.</>}
        </span>
      </p>

      {openMember && (
        <StaffMemberDialog
          user={user}
          row={a.staff.find((s) => s.ref === openMember)}
          staffRef={openMember}
          periodLabel={label}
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
