import clsx from "clsx";
import { ArrowRight, UserRound } from "lucide-react";
import Link from "next/link";
import { QUALITY_HELP, QualityChip, qualityTone } from "@/components/coaching/quality";
import { DialogShell } from "@/components/semble/dialog-shell";
import type { CurrentUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import type { CallAnalysis } from "@/modules/calls/analysis";
import { QUALITY_CHECKS } from "@/modules/coaching/contract";
import { staffQuality } from "@/modules/coaching/service";

type StaffRow = CallAnalysis["staff"][number];

const fmt = (n: number) => n.toLocaleString("en-GB");
const rate = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");

/**
 * Staff member details on the Dashboard (?member=<Xelion user>): answered,
 * booked, conversion, missed and call quality for the page's period and
 * filters, with each quality check's rate and the calls that scored lowest.
 */
export async function StaffMemberDialog({
  user,
  row,
  staffRef,
  periodLabel,
  start,
  end,
  showQuality,
  closeHref,
  callHref,
  timeZone,
}: {
  user: CurrentUser;
  row: StaffRow | undefined;
  staffRef: string;
  periodLabel: string;
  start: Date | null;
  end: Date | null;
  showQuality: boolean;
  closeHref: string;
  callHref: (id: string) => string;
  timeZone: string;
}) {
  const q = showQuality ? await staffQuality(user, staffRef, start, end) : null;
  const name = row?.name ?? `Xelion user ${staffRef}`;

  return (
    <DialogShell title={name} closeHref={closeHref}>
      <div className="space-y-5 p-5 sm:p-6">
        <header className="flex items-start gap-3 pr-10">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
            <UserRound className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-slate-900">{name}</h2>
            <p className="text-sm text-slate-500">{periodLabel}</p>
          </div>
        </header>

        {!row ? (
          <p className="text-sm text-slate-500">This staff member handled no calls in this period.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Figure label="Answered" value={fmt(row.answered)} note="Incoming calls they answered" />
              <Figure label="Booked" value={fmt(row.booked)} note="Answered calls followed by a Semble booking" />
              <Figure label="Conversion rate" value={rate(row.booked, row.answered)} note="Booked ÷ answered" />
              <Figure
                label="Missed"
                value={fmt(row.noPickup)}
                note={`Of ${fmt(row.outgoing)} outgoing calls, the patient did not pick up. Missed incoming calls have no staff member in Xelion.`}
              />
              {q && <Figure label="Missed opportunities" value={fmt(q.missedOpportunities)} note="Caller showed interest that was not taken up (AI coaching)" />}
              {showQuality && (
                <Figure
                  label="Quality score"
                  value={row.quality !== null ? `${row.quality}%` : "—"}
                  note={row.qualityScored ? `Average of ${fmt(row.qualityScored)} scored call${row.qualityScored === 1 ? "" : "s"}` : "No calls scored yet"}
                  tone={row.quality !== null ? qualityTone(row.quality) : undefined}
                />
              )}
            </dl>

            {q && (
              <section>
                <h3 className="text-sm font-semibold text-slate-900">Quality checks</h3>
                <p className="text-xs text-slate-500">{QUALITY_HELP} Each bar: calls where it was done ÷ calls where it applied.</p>
                <ul className="mt-3 space-y-2.5">
                  {q.checks.map((c) => {
                    const applied = c.yes + c.no;
                    const pct = applied ? Math.round((c.yes / applied) * 100) : null;
                    const check = QUALITY_CHECKS[c.key];
                    return (
                      <li key={c.key} title={check.question}>
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="font-medium text-slate-800">{check.label}</span>
                          <span className="shrink-0 tabular-nums text-slate-600">
                            {pct === null ? (
                              <span className="text-slate-400">Did not come up</span>
                            ) : (
                              <>
                                <span className="font-semibold text-slate-900">{pct}%</span> · {fmt(c.yes)} of {fmt(applied)} call{applied === 1 ? "" : "s"}
                              </>
                            )}
                          </span>
                        </div>
                        <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                          {pct !== null && <div className={clsx("h-full rounded-full", pct >= 80 ? "bg-emerald-500" : pct >= 60 ? "bg-amber-500" : "bg-rose-500")} style={{ width: `${Math.max(2, pct)}%` }} />}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {q.pending > 0 && (
                  <p className="mt-3 text-xs text-slate-500">
                    {fmt(q.pending)} more call{q.pending === 1 ? " is" : "s are"} waiting to be scored by the AI; the figures fill in over the next few minutes.
                  </p>
                )}
              </section>
            )}

            {q && q.lowest.length > 0 && (
              <section>
                <h3 className="text-sm font-semibold text-slate-900">Lowest-scoring calls</h3>
                <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {q.lowest.map((c) => (
                    <li key={c.id}>
                      <Link href={`${callHref(c.id)}#coaching`} scroll={false} className="flex items-start gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                        <QualityChip score={c.score} className="mt-0.5" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs tabular-nums text-slate-500">{formatDateTime(c.startedAt, timeZone)}</span>
                          <span className="line-clamp-2 text-slate-800">{c.summary}</span>
                        </span>
                        <ArrowRight className="mt-1 size-4 shrink-0 text-slate-400" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {showQuality && (
              <Link href={`/staff/coaching?staff=${encodeURIComponent(staffRef)}`} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:text-brand-800">
                View all coaching notes <ArrowRight className="size-4" aria-hidden />
              </Link>
            )}
          </>
        )}
      </div>
    </DialogShell>
  );
}

function Figure({ label, value, note, tone }: { label: string; value: string; note: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1">
        <span className={clsx("text-2xl font-semibold tabular-nums text-slate-900", tone && clsx("rounded-lg px-1.5 ring-1 ring-inset", tone))}>{value}</span>
        <span className="mt-1 block text-xs text-slate-500">{note}</span>
      </dd>
    </div>
  );
}
