import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";
import { SettingsPanel } from "@/components/settings/panel";
import { buttonClass } from "@/components/ui/styles";
import { listSyncLog, LOG_KINDS, LOG_PAGE_SIZE, type LogKindFilter, type XelionDashboard } from "@/modules/xelion/service";
import { Countdown } from "./countdown";

const KIND_LABEL: Record<string, string> = {
  poll: "Check for new calls",
  history: "History import",
  connection_test: "Connection test",
  login: "Sign-in",
  renew: "Session renewal",
  error: "Error",
  worker: "Worker",
};

const num = (n: number) => n.toLocaleString("en-GB");

/** "4 Dec 2026, 11:21:38" in the clinic's time zone. */
function time(d: Date | null, timeZone: string): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(d);
}

/** "11:21:38" in the clinic's time zone. */
function clock(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone }).format(d);
}

function duration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)} s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} min ${Math.round(sec - m * 60)} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="text-right text-sm text-slate-900">{children}</dd>
    </div>
  );
}

function OkBadge({ ok }: { ok: boolean }) {
  return (
    <span
      className={clsx(
        "rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        ok ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200",
      )}
    >
      {ok ? "OK" : "Failed"}
    </span>
  );
}

/** Sync timing (last check, next check) and the full log of what the sync did. */
export async function XelionSyncLog({
  dashboard,
  kind,
  failedOnly,
  page,
  timeZone,
}: {
  dashboard: XelionDashboard;
  kind: LogKindFilter;
  failedOnly: boolean;
  page: number;
  timeZone: string;
}) {
  const { state, config, workerAlive } = dashboard;
  const { rows, total, last24h, lastPoll } = await listSyncLog({ kind, failedOnly, page });
  const pages = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE));
  const href = (k: LogKindFilter, f: boolean, p = 1) =>
    `/settings/xelion?${new URLSearchParams({ ...(k !== "all" ? { log: k } : {}), ...(f ? { failed: "1" } : {}), ...(p > 1 ? { logPage: String(p) } : {}) })}#sync-log`;
  const pollMinutes = config.pollSeconds % 60 === 0 ? `${config.pollSeconds / 60} minute${config.pollSeconds === 60 ? "" : "s"}` : `${config.pollSeconds} seconds`;

  return (
    <>
      <SettingsPanel title="Sync schedule" description={`The worker checks Xelion for new and changed calls every ${pollMinutes}. Times are in the clinic's time zone (${timeZone}).`}>
        <div className="grid gap-6 lg:grid-cols-2">
          <dl className="divide-y divide-slate-100">
            <Row label="Worker">
              {workerAlive ? (state.workerStatus ?? "Running") : <span className="text-rose-700">Not running</span>}
              {state.workerHeartbeatAt && (
                <span className="block text-xs text-slate-500">
                  last seen {time(state.workerHeartbeatAt, timeZone)} (<Countdown at={state.workerHeartbeatAt.toISOString()} mode="since" />)
                </span>
              )}
            </Row>
            <Row label="Last check started">
              {lastPoll ? (
                <>
                  {time(lastPoll.startedAt, timeZone)}
                  <span className="block text-xs text-slate-500">
                    <Countdown at={lastPoll.startedAt.toISOString()} mode="since" />
                  </span>
                </>
              ) : (
                "—"
              )}
            </Row>
            <Row label="Last check finished">
              {lastPoll?.finishedAt ? `${time(lastPoll.finishedAt, timeZone)} (took ${duration(lastPoll.durationMs)})` : "—"}
            </Row>
            <Row label="Last check result">
              {lastPoll ? (
                <span className="inline-flex items-center gap-2">
                  <OkBadge ok={lastPoll.ok} />
                  {lastPoll.ok ? `${num(lastPoll.inserted)} new, ${num(lastPoll.updated)} updated` : (lastPoll.detail ?? "")}
                </span>
              ) : (
                "—"
              )}
            </Row>
            <Row label="Next check">
              {state.paused ? (
                "Paused"
              ) : state.nextPollAt && workerAlive ? (
                <>
                  {time(state.nextPollAt, timeZone)}
                  <span className="block text-xs font-medium text-teal-700">
                    <Countdown at={state.nextPollAt.toISOString()} mode="until" />
                  </span>
                </>
              ) : workerAlive ? (
                "As soon as the worker is ready"
              ) : (
                "When the worker is running"
              )}
            </Row>
          </dl>

          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Last 24 hours</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {(
                [
                  ["Checks for new calls", num(last24h.polls), false],
                  ["New calls saved", num(last24h.inserted), false],
                  ["Calls updated", num(last24h.updated), false],
                  ["Errors", num(last24h.errors), last24h.errors > 0],
                  ["Average check time", duration(last24h.avgPollMs), false],
                  ["Check interval", pollMinutes, false],
                ] as const
              ).map(([label, value, bad]) => (
                <div key={label} className="rounded-xl border border-slate-200 p-3">
                  <p className="text-xs font-medium text-slate-500">{label}</p>
                  <p className={clsx("mt-1 text-lg font-semibold tabular-nums", bad ? "text-rose-700" : "text-slate-900")}>{value}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </SettingsPanel>

      <SettingsPanel
        title="Sync log"
        description="Everything the Xelion sync did, newest first: each check for new calls, history page, sign-in, connection test, error and worker change. Kept for 90 days. This page refreshes itself every 15 seconds."
      >
        <div id="sync-log" className="scroll-mt-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(Object.keys(LOG_KINDS) as LogKindFilter[]).map((k) => (
              <Link
                key={k}
                href={href(k, failedOnly)}
                className={clsx(
                  "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
                  k === kind ? "bg-teal-600 text-white ring-teal-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50",
                )}
              >
                {LOG_KINDS[k]}
              </Link>
            ))}
            <Link
              href={href(kind, !failedOnly)}
              className={clsx(
                "ml-auto rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
                failedOnly ? "bg-rose-600 text-white ring-rose-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50",
              )}
            >
              {failedOnly ? "Showing failed only" : "Failed only"}
            </Link>
          </div>

          {rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No log entries yet. They appear as soon as the worker runs its next check.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Started</th>
                    <th className="px-3 py-2.5">Finished</th>
                    <th className="px-3 py-2.5">Took</th>
                    <th className="px-3 py-2.5" title="Time since the previous entry of the same type">Since previous</th>
                    <th className="px-3 py-2.5">What</th>
                    <th className="px-3 py-2.5">Result</th>
                    <th className="px-3 py-2.5" title="Calls changed in Xelion since this time were requested">Checked from</th>
                    <th className="px-3 py-2.5 text-right">Pages</th>
                    <th className="px-3 py-2.5 text-right" title="Items Xelion returned">Received</th>
                    <th className="px-3 py-2.5 text-right">New</th>
                    <th className="px-3 py-2.5 text-right">Updated</th>
                    <th className="px-3 py-2.5 text-right">Skipped</th>
                    <th className="px-3 py-2.5">Calls dated</th>
                    <th className="px-3 py-2.5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const counts = r.kind === "poll" || r.kind === "history";
                    return (
                      <tr key={r.id} className={clsx("align-top", !r.ok && "bg-rose-50/60")}>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{time(r.startedAt, timeZone)}</td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{r.finishedAt ? clock(r.finishedAt, timeZone) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{duration(r.durationMs)}</td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500">{duration(r.sincePreviousMs)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-slate-900">{KIND_LABEL[r.kind] ?? r.kind}</td>
                        <td className="px-3 py-2">
                          <OkBadge ok={r.ok} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{r.windowFrom ? time(r.windowFrom, timeZone) : "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">{counts ? num(r.pages) : "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">{counts ? num(r.received) : "—"}</td>
                        <td className={clsx("px-3 py-2 text-right tabular-nums", r.inserted > 0 ? "font-semibold text-slate-900" : "text-slate-700")}>
                          {counts ? num(r.inserted) : "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">{counts ? num(r.updated) : "—"}</td>
                        <td className={clsx("px-3 py-2 text-right tabular-nums", r.skipped > 0 ? "text-amber-700" : "text-slate-700")}>{counts ? num(r.skipped) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-xs text-slate-600">
                          {r.oldestCallAt && r.newestCallAt ? (
                            r.oldestCallAt.getTime() === r.newestCallAt.getTime() ? (
                              time(r.newestCallAt, timeZone)
                            ) : (
                              <>
                                {time(r.oldestCallAt, timeZone)}
                                <br />→ {time(r.newestCallAt, timeZone)}
                              </>
                            )
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="min-w-72 px-3 py-2 text-slate-600">{r.detail ?? ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
              <span>
                {num((page - 1) * LOG_PAGE_SIZE + 1)}–{num(Math.min(page * LOG_PAGE_SIZE, total))} of {num(total)} entries
              </span>
              <div className="flex gap-2">
                {page > 1 && (
                  <Link href={href(kind, failedOnly, page - 1)} className={buttonClass("secondary")}>
                    Newer
                  </Link>
                )}
                {page < pages && (
                  <Link href={href(kind, failedOnly, page + 1)} className={buttonClass("secondary")}>
                    Older
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      </SettingsPanel>
    </>
  );
}
