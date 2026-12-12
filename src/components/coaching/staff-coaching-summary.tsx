import clsx from "clsx";
import { Repeat, ThumbsDown, ThumbsUp, Target } from "lucide-react";
import Link from "next/link";
import { ActionButton } from "@/components/ui/action-button";
import type { SummaryPoint } from "@/db/schema/coaching";
import type { CurrentUser } from "@/lib/auth/dal";
import type { Bounds } from "@/lib/date-range";
import { formatDateTime } from "@/lib/format";
import { summariseStaffAction } from "@/modules/coaching/actions";
import { SUMMARY_MIN_CALLS } from "@/modules/coaching/coach";
import { getStaffCoachingSummary, type StaffCoachingSummaryData } from "@/modules/coaching/service";

const num = (v: number) => v.toLocaleString("en-GB");

type Data = StaffCoachingSummaryData;

/**
 * All Calls filtered to one staff member (?staff=<Xelion user ref>): their coaching
 * figures for the period and the overall coaching summary written from their
 * coached calls. The coaching notes of each call are in the list below.
 * Nothing is shown to users who may not see this person's coaching.
 */
export async function StaffCoachingSummary({ user, staffRef, bounds, timeZone, callHref }: { user: CurrentUser; staffRef: string; bounds: Bounds; timeZone: string; callHref: (id: string) => string }) {
  const data = await getStaffCoachingSummary(user, staffRef, bounds);
  if (!data) return null;
  const { stats } = data;
  const name = stats.crmUserName ?? stats.name ?? `Xelion user ${staffRef}`;
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Calls coached" value={num(stats.coached)} note={stats.waiting ? `${num(stats.waiting)} waiting` : undefined} />
        <Tile label="Average score" value={stats.avgScore === null ? "—" : `${stats.avgScore.toFixed(1)}/10`} />
        <Tile label="Booked" value={num(stats.booked)} />
        <Tile label="Interested, not booked" value={num(stats.interestedNotBooked)} />
        <Tile label="Missed opportunities" value={num(stats.missedOpportunities)} />
        <Tile label="Score 5 or lower" value={num(stats.lowScore)} />
      </div>
      <SummarySection data={data} name={name} tz={timeZone} callHref={callHref} />
    </section>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</p>
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  );
}
function Examples({ examples, data, tz, callHref }: { examples: { callId: string; quote: string | null }[]; data: Data; tz: string; callHref: (id: string) => string }) {
  const shown = examples.filter((e) => data.exampleCalls.has(e.callId));
  if (!shown.length) return null;
  return (
    <ul className="mt-1 space-y-0.5">
      {shown.map((e) => (
        <li key={e.callId} className="text-xs text-slate-500">
          <Link href={callHref(e.callId)} scroll={false} className="font-medium text-brand-700 hover:underline">
            Call {formatDateTime(data.exampleCalls.get(e.callId)!, tz)}
          </Link>
          {e.quote && <span className="italic"> — “{e.quote}”</span>}
        </li>
      ))}
    </ul>
  );
}

function Points({ title, icon: Icon, tone, points, data, tz, callHref }: { title: string; icon: typeof ThumbsUp; tone: "good" | "bad"; points: SummaryPoint[]; data: Data; tz: string; callHref: (id: string) => string }) {
  return (
    <div className={clsx("rounded-xl border p-4", tone === "good" ? "border-emerald-200 bg-emerald-50/40" : "border-rose-200 bg-rose-50/40")}>
      <h4 className={clsx("mb-2 flex items-center gap-1.5 text-sm font-semibold", tone === "good" ? "text-emerald-900" : "text-rose-900")}>
        <Icon className="size-4" aria-hidden /> {title}
      </h4>
      {points.length === 0 ? (
        <p className="text-sm text-slate-500">None noted.</p>
      ) : (
        <ul className="space-y-3">
          {points.map((p, i) => (
            <li key={i} className="text-sm">
              <p className="font-medium text-slate-900">{p.point}</p>
              <p className="text-slate-700">{p.detail}</p>
              <Examples examples={p.examples} data={data} tz={tz} callHref={callHref} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SummarySection({ data, name, tz, callHref }: { data: Data; name: string; tz: string; callHref: (id: string) => string }) {
  const s = data.summary;
  const enough = data.stats.coached >= SUMMARY_MIN_CALLS;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">{`Coaching summary for ${name}`}</h3>
          <p className="text-xs text-slate-500">
            {s?.summary
              ? `Based on ${num(s.callsUsed)} coached call${s.callsUsed === 1 ? "" : "s"} · updated ${formatDateTime(s.generatedAt, tz)}. Updates automatically as new calls are coached.`
              : enough
                ? "The summary is written automatically shortly; you can also write it now."
                : `Written once ${name} has ${SUMMARY_MIN_CALLS} coached calls (${data.stats.coached} so far).`}
          </p>
          {s?.status === "failed" && s.lastError && <p className="mt-1 text-xs text-amber-700">The last update did not work: {s.lastError}</p>}
        </div>
        {enough && <ActionButton action={summariseStaffAction.bind(null, data.ref)} label={s?.summary ? "Update summary" : "Write summary"} pendingText="Writing…" variant="secondary" />}
      </div>

      {s?.summary && (
        <>
          <p className="text-sm leading-relaxed text-slate-800">{s.summary.overview}</p>
          {s.summary.focus.length > 0 && (
            <div className="rounded-xl border border-brand-100 bg-brand-50/60 p-4">
              <h4 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-brand-900">
                <Target className="size-4" aria-hidden /> Focus next
              </h4>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-800">
                {s.summary.focus.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ol>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Points title="Strengths" icon={ThumbsUp} tone="good" points={s.summary.strengths} data={data} tz={tz} callHref={callHref} />
            <Points title="Weaknesses" icon={ThumbsDown} tone="bad" points={s.summary.weaknesses} data={data} tz={tz} callHref={callHref} />
          </div>
          {s.summary.recurring.length > 0 && (
            <div>
              <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Repeat className="size-4" aria-hidden /> Recurring areas to improve
              </h4>
              <ul className="space-y-3">
                {s.summary.recurring.map((r, i) => (
                  <li key={i} className="rounded-xl border border-slate-200 p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-slate-900">{r.area}</p>
                      {r.calls > 0 && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                          on {r.calls} of {s.callsUsed} calls
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-slate-700">{r.advice}</p>
                    {r.suggestedPhrase && (
                      <p className="mt-2 rounded-lg bg-emerald-50/70 p-2.5 text-slate-900 ring-1 ring-inset ring-emerald-200">
                        <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-emerald-800">Try saying</span>“{r.suggestedPhrase}”
                      </p>
                    )}
                    <Examples examples={r.examples} data={data} tz={tz} callHref={callHref} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
