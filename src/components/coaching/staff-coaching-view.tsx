import clsx from "clsx";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Repeat, ThumbsDown, ThumbsUp, Target } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { CoachingNotes, OutcomeChip, ScoreChip } from "@/components/coaching/coaching-notes";
import { CallDialog } from "@/components/calls/call-dialog";
import { DialogLoading } from "@/components/semble/patient-dialog";
import { ActionButton } from "@/components/ui/action-button";
import { buttonClass } from "@/components/ui/styles";
import type { SummaryPoint } from "@/db/schema/coaching";
import type { Scope } from "@/lib/rbac/permissions";
import type { CurrentUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { ukNumber } from "@/lib/phone";
import { coachCallAction, summariseStaffAction } from "@/modules/coaching/actions";
import { SUMMARY_MIN_CALLS } from "@/modules/coaching/coach";
import { MOMENT_TYPES } from "@/modules/coaching/contract";
import type { Bounds } from "@/lib/date-range";
import { CALL_FILTERS, COACHING_PAGE_SIZE, getStaffCoaching, type CallFilter, type StaffCoaching } from "@/modules/coaching/service";
import { PhoneNumber } from "@/components/calls/click-to-call";

const num = (v: number) => v.toLocaleString("en-GB");
const FILTERS = Object.keys(CALL_FILTERS) as CallFilter[];

/** Staff → Coaching → one staff member (?staff=<Xelion user ref>): overall summary from their call history, then the coaching notes per call. */
export async function StaffCoachingView({
  user,
  scope,
  staffRef,
  sp,
  tz,
  bounds,
  rangeQs = {},
}: {
  user: CurrentUser;
  scope: Scope;
  staffRef: string;
  sp: Record<string, string | string[] | undefined>;
  tz: string;
  /** Only calls in this period (the CRM-wide date range). */
  bounds?: Bounds;
  /** The period as URL parameters, kept in this view's links. */
  rangeQs?: Record<string, string | undefined>;
}) {
  const ref = staffRef.slice(0, 100);
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const filter = FILTERS.find((f) => f === one("show")) ?? "all";
  const page = Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1);
  const openCall = one("call")?.slice(0, 40) || undefined;

  const data = await getStaffCoaching(user, scope, ref, { filter, page, ...bounds });
  if (!data)
    return (
      <div className="space-y-3">
        <Link href="/staff/coaching" className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-brand-700">
          <ArrowLeft className="size-4" aria-hidden /> All staff
        </Link>
        <p className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center text-sm text-slate-500">No coached calls for this staff member in this period.</p>
      </div>
    );
  const { stats } = data;
  const name = stats.crmUserName ?? stats.name ?? `Xelion user ${ref}`;
  const href = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams({ staff: ref });
    for (const [k, v] of Object.entries({ ...rangeQs, show: filter === "all" ? undefined : filter, ...extra } as Record<string, string | number | undefined>)) if (v !== undefined && v !== "") p.set(k, String(v));
    return `/staff/coaching?${p}`;
  };
  const callHref = (id: string | undefined) => href({ page: page > 1 ? page : undefined, call: id });
  const pages = Math.max(1, Math.ceil(data.total / COACHING_PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div>
        <Link href="/staff/coaching" className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-brand-700">
          <ArrowLeft className="size-4" aria-hidden /> All staff
        </Link>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{name}</h2>
        {stats.name && stats.name !== name && <p className="text-sm text-slate-500">Xelion: {stats.name}</p>}
      </div>

      {/* Figures (from the saved coaching notes) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Calls coached" value={num(stats.coached)} note={stats.waiting ? `${num(stats.waiting)} waiting` : undefined} />
        <Tile label="Average score" value={stats.avgScore === null ? "—" : `${stats.avgScore.toFixed(1)}/10`} />
        <Tile label="Booked" value={num(stats.booked)} />
        <Tile label="Interested, not booked" value={num(stats.interestedNotBooked)} />
        <Tile label="Missed opportunities" value={num(stats.missedOpportunities)} />
        <Tile label="Score 5 or lower" value={num(stats.lowScore)} />
      </div>

      <SummarySection data={data} name={name} tz={tz} callHref={callHref} />

      {data.momentCounts.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">Where coaching points come up</h3>
          <p className="text-xs text-slate-500">Counted from the coaching notes of every coached call.</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {data.momentCounts.map((m) => (
              <li key={m.type} className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700">
                {MOMENT_TYPES[m.type as keyof typeof MOMENT_TYPES] ?? m.type} <span className="font-semibold tabular-nums">{num(m.n)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Coaching per call */}
      <section id="calls" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold text-slate-900">Coaching per call</h3>
          <nav aria-label="Filter calls" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <Link
                key={f}
                href={`${href({ show: f === "all" ? undefined : f, page: undefined })}#calls`}
                aria-current={f === filter ? "page" : undefined}
                className={clsx(
                  "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
                  f === filter ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50",
                )}
              >
                {CALL_FILTERS[f]}
              </Link>
            ))}
          </nav>
        </div>
        {data.calls.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center text-sm text-slate-500">
            {stats.coached === 0 ? "No calls coached yet. Calls are coached automatically after they are transcribed." : "No coached calls match this filter."}
          </p>
        ) : (
          <ul className="space-y-3">
            {data.calls.map((c) => {
              const n = c.notes;
              const number = c.direction === "inbound" ? c.fromNumber : c.toNumber;
              return (
                <li key={c.callId}>
                  <details className="group rounded-2xl border border-slate-200 bg-white shadow-sm open:shadow-md">
                    <summary className="flex cursor-pointer list-none flex-wrap items-start gap-x-4 gap-y-1 p-4 [&::-webkit-details-marker]:hidden">
                      <span className="flex items-center gap-1.5 whitespace-nowrap text-sm tabular-nums text-slate-700">
                        {c.direction === "inbound" ? <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" /> : <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />}
                        {formatDateTime(c.startedAt, tz)}
                      </span>
                      <span className="whitespace-nowrap text-sm text-slate-700">
                        <span className="font-medium text-slate-900">{patientName(c.patient) ?? "Name not known"}</span>
                        <span className="ml-1.5 tabular-nums text-slate-500">{number ? <PhoneNumber number={number} label={ukNumber(number)} /> : "—"}</span>
                      </span>
                      <ScoreChip score={n.score} />
                      <OutcomeChip outcome={n.outcome} />
                      {n.missedOpportunity && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                          <Target className="size-3" aria-hidden />
                          Missed opportunity
                        </span>
                      )}
                      <span className="w-full text-sm text-slate-700">{n.summary}</span>
                      <span className="text-xs font-medium text-brand-700 group-open:hidden">Show coaching ▾</span>
                    </summary>
                    <div className="space-y-4 border-t border-slate-100 p-4">
                      <CoachingNotes notes={n} patient={c.patient} />
                      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                        <Link href={callHref(c.callId)} scroll={false} className={buttonClass("secondary")}>
                          Open call &amp; transcript
                        </Link>
                        <ActionButton action={coachCallAction.bind(null, c.callId)} label="Coach again" pendingText="Coaching…" variant="secondary" />
                        <span className="text-xs text-slate-500">Coached {formatDateTime(c.coachedAt, tz)}</span>
                      </div>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between text-sm text-slate-600">
            <span>
              Page {page} of {pages} · {num(data.total)} calls
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link href={`${href({ page: page - 1 })}#calls`} className={buttonClass("secondary")}>
                  Previous
                </Link>
              )}
              {page < pages && (
                <Link href={`${href({ page: page + 1 })}#calls`} className={buttonClass("secondary")}>
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </section>

      {openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallDialog callId={openCall} user={user} timeZone={tz} closeHref={callHref(undefined)} />
        </Suspense>
      )}
    </div>
  );
}

/** Semble patient name when the number matches one patient, else the name said on the call. */
function patientName(p: StaffCoaching["calls"][number]["patient"]): string | null {
  if (p.semble?.status === "found") return p.semble.patients.map((x) => x.name).join(" / ");
  return p.saidName;
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  );
}

function Examples({ examples, data, tz, callHref }: { examples: { callId: string; quote: string | null }[]; data: StaffCoaching; tz: string; callHref: (id: string) => string }) {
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

function Points({ title, icon: Icon, tone, points, data, tz, callHref }: { title: string; icon: typeof ThumbsUp; tone: "good" | "bad"; points: SummaryPoint[]; data: StaffCoaching; tz: string; callHref: (id: string) => string }) {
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

function SummarySection({ data, name, tz, callHref }: { data: StaffCoaching; name: string; tz: string; callHref: (id: string) => string }) {
  const s = data.summary;
  const enough = data.stats.coached >= SUMMARY_MIN_CALLS;
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">Overall coaching summary</h3>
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
    </section>
  );
}
