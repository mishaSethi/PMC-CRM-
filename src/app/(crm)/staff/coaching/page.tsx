import clsx from "clsx";
import { GraduationCap } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { PageLoader } from "@/components/ui/page-loader";
import { requireUser, type CurrentUser } from "@/lib/auth/dal";
import type { Scope } from "@/lib/rbac/permissions";
import { StaffCoachingView } from "@/components/coaching/staff-coaching-view";
import { formatDateTime } from "@/lib/format";
import { coachingBacklog } from "@/modules/coaching/coach";
import { coachingScope, listCoachingStaff } from "@/modules/coaching/service";
import { getSettings } from "@/modules/settings/service";
import { DateRangePicker } from "@/components/calls/date-range-picker";
import { rangeBounds, rangeLabel, rangeParams, type Bounds } from "@/lib/date-range";
import { pageRange } from "@/lib/date-range-server";
import { todayIn } from "@/lib/dates";

export const metadata: Metadata = { title: "Staff Coaching" };

/**
 * Staff → Coaching: AI coaching for each staff member from their call
 * transcripts. Open a person to see their overall summary (strengths,
 * weaknesses, recurring areas to improve) and the coaching notes per call.
 */
export default function CoachingPage({ searchParams }: PageProps<"/staff/coaching">) {
  return (
    <>
      <PageHeader
        title="Staff Coaching"
        description="AI coaching from each staff member's call transcripts: what was said, what could have been said better, missed booking opportunities and recurring areas to improve."
        icon={GraduationCap}
      />
      <Suspense fallback={<PageLoader />}>
        <Coaching searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const num = (v: number) => v.toLocaleString("en-GB");

function Score({ value }: { value: number | null }) {
  if (value === null) return <span className="text-slate-400">—</span>;
  const tone = value >= 8 ? "text-emerald-700" : value >= 6 ? "text-amber-700" : "text-rose-700";
  return <span className={clsx("font-semibold tabular-nums", tone)}>{value.toFixed(1)}</span>;
}

async function Coaching({ searchParams }: { searchParams: PageProps<"/staff/coaching">["searchParams"] }) {
  const user = await requireUser();
  const scope = coachingScope(user);
  if (!scope) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const tz = settings["general.timezone"];
  // The CRM-wide date range: coached calls made in it (URL, else the one chosen in another module, else all time).
  const today = todayIn(tz);
  const range = await pageRange(sp, { period: "all" });
  const bounds = rangeBounds(range, today, tz);
  const staffRef = (Array.isArray(sp.staff) ? sp.staff[0] : sp.staff)?.trim();
  const bar = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-slate-500">Calls in</span>
      <DateRangePicker value={rangeParams(range)} label={rangeLabel(range)} today={today} heading="" />
    </div>
  );
  if (staffRef)
    return (
      <>
        {bar}
        <StaffCoachingView user={user} scope={scope} staffRef={staffRef} sp={sp} tz={tz} bounds={bounds} rangeQs={rangeParams(range)} />
      </>
    );
  return (
    <>
      {bar}
      <Overview user={user} scope={scope} tz={tz} bounds={bounds} />
    </>
  );
}

async function Overview({ user, scope, tz, bounds }: { user: CurrentUser; scope: Scope; tz: string; bounds: Bounds }) {
  const [staff, backlog] = await Promise.all([listCoachingStaff(user, scope, bounds), coachingBacklog()]);

  return (
    <div className="space-y-4">
      {scope === "own" && <p className="text-sm text-slate-600">You are seeing coaching on your own calls.</p>}
      {backlog > 0 && (
        <p className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900">
          {num(backlog)} call{backlog === 1 ? " is" : "s are"} waiting to be coached. New calls are coached automatically a few minutes after they are transcribed.
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {staff.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">No transcribed calls to coach yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Staff member</th>
                  <th className="px-4 py-3 text-right" title="Calls with coaching notes, of the transcribed calls this person handled">
                    Calls coached
                  </th>
                  <th className="px-4 py-3 text-right" title="Average call handling score, 1–10">
                    Avg score
                  </th>
                  <th className="px-4 py-3 text-right">Booked</th>
                  <th className="px-4 py-3 text-right" title="The caller showed interest but did not book">
                    Interested, not booked
                  </th>
                  <th className="px-4 py-3 text-right" title="Booking or service opportunities the caller showed interest in that were not taken up">
                    Missed opportunities
                  </th>
                  <th className="px-4 py-3">Top focus</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staff.map((s) => {
                  const name = s.crmUserName ?? s.name ?? `Xelion user ${s.ref}`;
                  const href = `/staff/coaching?staff=${encodeURIComponent(s.ref)}`;
                  return (
                    <tr key={s.ref} className="align-top hover:bg-slate-50/60">
                      <td className="px-5 py-3">
                        <Link href={href} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
                          {name}
                        </Link>
                        {s.name && s.name !== name && <p className="text-xs text-slate-500">{s.name}</p>}
                        {s.lastCallAt && <p className="text-xs text-slate-500">Last call {formatDateTime(s.lastCallAt, tz)}</p>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                        {num(s.coached)}
                        {s.waiting > 0 && <p className="text-xs text-slate-500">{num(s.waiting)} waiting</p>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Score value={s.avgScore} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{num(s.booked)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{num(s.interestedNotBooked)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{num(s.missedOpportunities)}</td>
                      <td className="max-w-sm px-4 py-3 text-xs text-slate-700">{s.focus ?? <span className="text-slate-400">{s.coached < 3 ? "Summary after 3 coached calls" : "Summary coming"}</span>}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <Link href={href} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                          View coaching →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-xs text-slate-500">
        Coaching is written by Grok from the call transcripts only (payment details are blanked out before sending). Quotes are checked against the transcript; anything not found
        there is left out. Staff are identified by their Xelion account, so a shared login shows its calls under one name. Scores and suggestions are a guide for coaching
        conversations, not a performance rating.
      </p>
    </div>
  );
}
