import clsx from "clsx";
import { ChevronDown, Hourglass, MapPin } from "lucide-react";
import Link from "next/link";
import type { CurrentUser } from "@/lib/auth/dal";
import { formatWaitSeconds, type WaitBenchmarks } from "@/lib/call-wait";
import { formatDateTime } from "@/lib/format";
import type { Scope } from "@/lib/rbac/permissions";
import type { CallFilters } from "@/modules/calls/service";
import { waitingReport, type WaitStats } from "@/modules/calls/waiting";
import { PhoneNumber } from "./click-to-call";
import { WaitDetails } from "./wait-details";

const num = (v: number) => v.toLocaleString("en-GB");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");
const secs = (v: number | null) => (v === null ? "—" : formatWaitSeconds(v));

/**
 * All Calls → Waiting time: how long incoming callers waited before a staff member
 * answered, from the Xelion call timestamps (see lib/call-wait), for the same period
 * and line as the call list. Missed calls are reported separately (how long the caller
 * waited before giving up); the call duration (talk time) plays no part.
 * The headline figures are always shown; the breakdown opens on request.
 */
export async function WaitingSummary({
  user,
  scope,
  filters,
  timeZone,
  benchmarks,
  callHref,
}: {
  user: CurrentUser;
  scope: Scope;
  filters: CallFilters;
  timeZone: string;
  benchmarks: WaitBenchmarks;
  callHref: (id: string) => string;
}) {
  const r = await waitingReport(user, scope, { period: filters.period, from: filters.from, to: filters.to, line: filters.line }, timeZone);
  const s = r.summary;
  const totalAnswered = r.bands.reduce((a, b) => a + b.answered, 0);
  const totalMissed = r.bands.reduce((a, b) => a + b.missed, 0);

  return (
    <section id="waiting-time" className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white shadow-sm" aria-labelledby="waiting-time-title">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
        <Hourglass className="size-4 text-slate-500" aria-hidden />
        <h2 id="waiting-time-title" className="text-sm font-semibold text-slate-900">
          Waiting time
        </h2>
        <p className="text-xs text-slate-500">
          Incoming calls in this period{filters.line ? ` on ${filters.line}` : ""}: how long callers waited before a staff member answered.
        </p>
      </div>

      <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Average waiting time" value={secs(s.avgSec)} note={`${num(s.answered)} answered incoming calls`} />
        <Tile label="Typical (median) wait" value={secs(s.medianSec)} note={`9 in 10 answered within ${secs(s.p90Sec)}`} />
        <Tile
          label="Answered within 30 seconds"
          value={pct(s.within30, s.answered)}
          note={`${pct(s.within15, s.answered)} within 15 s · ${pct(s.within60, s.answered)} within 60 s`}
        />
        <Tile
          label="Missed calls"
          value={num(s.missed)}
          note={s.missedMedianSec === null ? "Not answered" : `Callers typically waited ${secs(s.missedMedianSec)} before giving up`}
          tone="rose"
        />
      </div>

      <details className="group border-t border-slate-200">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-3 text-sm font-medium text-brand-700 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
          <ChevronDown className="size-4 transition group-open:rotate-180" aria-hidden />
          <span className="group-open:hidden">Show waiting time breakdown</span>
          <span className="hidden group-open:inline">Hide waiting time breakdown</span>
          <span className="font-normal text-slate-500">· by wait, location, time of day and staff member, and the longest waits</span>
        </summary>

        <div className="space-y-6 p-4 pt-1">
          <div className="grid gap-6 xl:grid-cols-2">
            <Panel title="How long callers waited" note="Answered calls: time until a staff member picked up. Missed calls: time until the caller gave up.">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Waiting time</th>
                    <th className="px-4 py-2.5 text-right">Answered</th>
                    <th className="px-4 py-2.5 text-right">Share</th>
                    <th className="px-4 py-2.5 text-right">Missed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {r.bands.map((b) => (
                    <tr key={b.key}>
                      <td className="px-4 py-2.5 text-slate-700">{b.label}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-900">{num(b.answered)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{pct(b.answered, totalAnswered)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{num(b.missed)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 font-medium">
                  <tr>
                    <td className="px-4 py-2.5 text-slate-700">Total</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-900">{num(totalAnswered)}</td>
                    <td />
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{num(totalMissed)}</td>
                  </tr>
                </tfoot>
              </table>
            </Panel>

            <Panel title="By location" note="Waiting time for answered calls, and missed calls, per clinic line.">
              <StatsTable
                first="Location"
                rows={r.byLine.map((l) => ({
                  key: l.name ?? "-",
                  name: l.name ? (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5 text-slate-400" aria-hidden />
                      {l.name}
                    </span>
                  ) : (
                    <span className="text-slate-400">No line</span>
                  ),
                  stats: l,
                  missed: l.missed,
                  missedWait: l.missedMedianSec,
                }))}
              />
            </Panel>
          </div>

          <Panel title="By time of day" note={`Hour the call came in (${timeZone}).`}>
            <StatsTable
              first="Hour"
              rows={r.byHour
                .filter((h) => h.answered > 0 || h.missed > 0)
                .map((h) => ({
                  key: String(h.hour),
                  name: `${String(h.hour).padStart(2, "0")}:00–${String(h.hour).padStart(2, "0")}:59`,
                  stats: h,
                  missed: h.missed,
                  missedWait: h.missedMedianSec,
                }))}
            />
          </Panel>

          <Panel title="By staff member" note="Answered calls only: how long the caller waited before this person picked up.">
            <StatsTable
              first="Answered by"
              rows={r.byStaff.map((p) => ({ key: p.name ?? "-", name: p.name ?? <span className="text-slate-400">Unknown</span>, stats: p }))}
            />
          </Panel>

          <Panel title="Longest waits" note="The 20 answered calls with the longest wait in this period. Click a waiting time for its details, or the date to open the call.">
            {r.longest.length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-500">No answered incoming calls in this period.</p>
            ) : (
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Date &amp; time</th>
                    <th className="px-4 py-2.5">Caller</th>
                    <th className="px-4 py-2.5">Waiting time</th>
                    <th className="px-4 py-2.5">Answered by</th>
                    <th className="px-4 py-2.5">Location</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {r.longest.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <Link href={callHref(c.id)} scroll={false} className="text-brand-700 hover:underline">
                          {formatDateTime(c.startedAt, timeZone)}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {c.fromName ?? (c.fromNumber ? null : "Unknown number")}
                        {c.fromNumber &&
                          (c.fromName ? <PhoneNumber number={c.fromNumber} iconOnly className="ml-1.5 align-middle" /> : <PhoneNumber number={c.fromNumber} label={c.fromNumber} />)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <WaitDetails
                          call={{
                            id: c.id,
                            direction: c.direction,
                            outcome: c.outcome,
                            startedAt: c.startedAt,
                            answeredAt: c.answeredAt,
                            endedAt: c.endedAt,
                            durationSec: c.durationSec,
                            xelionUserName: c.xelionUserName,
                            phoneLineName: c.phoneLineName,
                          }}
                          timeZone={timeZone}
                          benchmark={c.phoneLineName ? benchmarks[c.phoneLineName] : null}
                          callHref={callHref(c.id)}
                        />
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{c.xelionUserName ?? "—"}</td>
                      <td className="px-4 py-2.5 text-slate-700">{c.phoneLineName ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>

          <p className="text-xs text-slate-500">
            Waiting time is the time between the call reaching the clinic&apos;s phone system and a staff member picking up, taken from Xelion&apos;s call
            timestamps. It includes any greeting, menu or queue the caller heard, because Xelion does not record a separate &ldquo;started ringing&rdquo;
            time. It is not the call duration, which is talk time only. Voicemails and outgoing calls have no waiting time and are not counted.
          </p>
        </div>
      </details>
    </section>
  );
}

/** Placeholder while the waiting time figures load (the call list does not wait for them). */
export function WaitingSummaryLoading() {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-busy="true">
      <p className="flex items-center gap-2 text-sm text-slate-500">
        <Hourglass className="size-4 animate-pulse" aria-hidden />
        Loading waiting time…
      </p>
    </section>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: string; note: string; tone?: "rose" }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={clsx("mt-1 text-2xl font-semibold tabular-nums", tone === "rose" ? "text-rose-700" : "text-slate-900")}>{value}</p>
      <p className="mt-1 text-xs text-slate-500">{note}</p>
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500">{note}</p>
      </div>
      <div className="overflow-x-auto">{children}</div>
    </section>
  );
}

type StatsRow = { key: string; name: React.ReactNode; stats: WaitStats; missed?: number; missedWait?: number | null };

function StatsTable({ first, rows }: { first: string; rows: StatsRow[] }) {
  const withMissed = rows.some((r) => r.missed !== undefined);
  if (rows.length === 0) return <p className="px-4 py-6 text-sm text-slate-500">No incoming calls in this period.</p>;
  return (
    <table className="min-w-full text-sm">
      <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
        <tr>
          <th className="px-4 py-2.5">{first}</th>
          <th className="px-4 py-2.5 text-right">Answered</th>
          <th className="px-4 py-2.5 text-right">Average wait</th>
          <th className="px-4 py-2.5 text-right">Median wait</th>
          <th className="px-4 py-2.5 text-right">Longest</th>
          <th className="px-4 py-2.5 text-right">Within 30 s</th>
          {withMissed && <th className="px-4 py-2.5 text-right">Missed</th>}
          {withMissed && (
            <th className="px-4 py-2.5 text-right" title="Median time missed callers waited before giving up">
              Missed: waited
            </th>
          )}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="px-4 py-2.5 text-slate-700">{r.name}</td>
            <td className="px-4 py-2.5 text-right tabular-nums text-slate-900">{num(r.stats.answered)}</td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-slate-700">{secs(r.stats.avgSec)}</td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-slate-700">{secs(r.stats.medianSec)}</td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-slate-700">{secs(r.stats.maxSec)}</td>
            <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{pct(r.stats.within30, r.stats.answered)}</td>
            {withMissed && <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{num(r.missed ?? 0)}</td>}
            {withMissed && <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-slate-700">{secs(r.missedWait ?? null)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
