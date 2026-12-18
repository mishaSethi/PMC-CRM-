import clsx from "clsx";
import { CircleCheck, CircleDot, CirclePause, History, KeyRound, type LucideIcon, Plug, Power, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SettingsPanel } from "@/components/settings/panel";
import { buttonClass } from "@/components/ui/styles";
import { buildItems, dayHeading, dayKey, friendlyError, hm, type IconKey, type Item, num, plural, type Tone } from "@/modules/xelion/log-text";
import { listSyncLog, LOG_KINDS, LOG_PAGE_SIZE, type LogKindFilter, type XelionDashboard } from "@/modules/xelion/service";
import { Countdown } from "./countdown";
import { LogDayPicker } from "@/components/settings/log-day-picker";
import { LOG_DAY_PARAM, parseLogDay } from "@/lib/log-day";
import { todayIn } from "@/lib/dates";
import { io } from "next/cache";

/** The Xelion sync log screen. The wording comes from @/modules/xelion/log-text. */

const ICONS: Record<IconKey, LucideIcon> = { CircleCheck, CircleDot, CirclePause, History, KeyRound, Plug, Power, TriangleAlert };

const TONE: Record<Tone, string> = {
  good: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  quiet: "bg-slate-50 text-slate-400 ring-slate-200",
  bad: "bg-rose-50 text-rose-700 ring-rose-200",
  info: "bg-sky-50 text-sky-700 ring-sky-200",
  neutral: "bg-slate-50 text-slate-600 ring-slate-200",
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <div className="mt-1 text-base font-semibold text-slate-900">{children}</div>
    </div>
  );
}

export async function XelionSyncLog({ dashboard, kind, page, timeZone: tz, dayParam }: { dashboard: XelionDashboard; kind: LogKindFilter; page: number; timeZone: string; dayParam?: string | string[] }) {
  await io(); // "today" depends on the current time
  const { state, config, workerAlive } = dashboard;
  // One day at a time (clinic time), today unless another day is picked.
  const today = todayIn(tz);
  const day = parseLogDay(dayParam, today);
  const { rows, total, last24h, lastPoll } = await listSyncLog({ kind, page, day, timeZone: tz });
  const pages = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE));
  const dayQuery: Record<string, string> = day !== today ? { [LOG_DAY_PARAM]: day } : {};
  const href = (k: LogKindFilter, p = 1) => `/settings/xelion?${new URLSearchParams({ ...dayQuery, ...(k !== "all" ? { log: k } : {}), ...(p > 1 ? { logPage: String(p) } : {}) })}#sync-log`;
  const every = config.pollSeconds % 60 === 0 ? (config.pollSeconds === 60 ? "minute" : `${config.pollSeconds / 60} minutes`) : `${config.pollSeconds} seconds`;

  // One headline anyone can read.
  const headline: { tone: "good" | "warn" | "bad"; text: string } = !workerAlive
    ? { tone: "bad", text: "The sync service is not running, so new calls are not coming in. Ask an administrator to start the worker." }
    : state.paused
      ? { tone: "warn", text: "Sync is paused, so new calls are not coming in. Resume it under Actions below." }
      : state.consecutiveErrors > 0
        ? { tone: "bad", text: `The last attempt failed: ${friendlyError(state.lastError)} It keeps trying by itself.` }
        : { tone: "good", text: `Everything is working. New calls appear in the CRM within about ${every}.` };

  const items = buildItems(rows, tz);
  const days: { key: string; items: Item[] }[] = [];
  for (const it of items) {
    const k = dayKey(it.at, tz);
    if (days.at(-1)?.key !== k) days.push({ key: k, items: [] });
    days.at(-1)!.items.push(it);
  }

  return (
    <SettingsPanel title="Sync log" description={`What the Xelion sync did, one day at a time, newest first. Pick a date to see an earlier day. Times are UK clinic time (${tz}). The page updates itself every 15 seconds.`}>
      <div id="sync-log" className="scroll-mt-6 space-y-6">
        <p
          className={clsx(
            "flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm font-medium ring-1 ring-inset",
            headline.tone === "good" && "bg-emerald-50 text-emerald-900 ring-emerald-200",
            headline.tone === "warn" && "bg-amber-50 text-amber-900 ring-amber-200",
            headline.tone === "bad" && "bg-rose-50 text-rose-900 ring-rose-200",
          )}
          role="status"
        >
          {headline.tone === "good" ? <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
          {headline.text}
        </p>

        <div className="grid gap-3 sm:grid-cols-3">
          <Fact label="Last checked for new calls">
            {lastPoll ? (
              <>
                {hm(lastPoll.startedAt, tz)}{" "}
                <span className="text-sm font-normal text-slate-500">
                  (<Countdown at={lastPoll.startedAt.toISOString()} mode="since" />)
                </span>
              </>
            ) : (
              "Not yet"
            )}
          </Fact>
          <Fact label="Next check">
            {state.paused ? (
              "Paused"
            ) : state.nextPollAt && workerAlive ? (
              <>
                {hm(state.nextPollAt, tz)}{" "}
                <span className="text-sm font-normal text-teal-700">
                  (<Countdown at={state.nextPollAt.toISOString()} mode="until" />)
                </span>
              </>
            ) : (
              "When the sync service is running"
            )}
          </Fact>
          <Fact label="In the last 24 hours">
            {plural(last24h.inserted, "new call")}
            <span className="block text-sm font-normal text-slate-500">
              from {plural(last24h.polls, "check")} ·{" "}
              <span className={last24h.errors > 0 ? "font-medium text-rose-700" : undefined}>{plural(last24h.errors, "problem")}</span>
            </span>
          </Fact>
        </div>

        <LogDayPicker day={day} today={today} path="/settings/xelion" params={kind !== "all" ? { log: kind } : {}} anchor="sync-log" />

        <nav className="flex flex-wrap gap-2" aria-label="Show">
          {(Object.keys(LOG_KINDS) as LogKindFilter[]).map((k) => (
            <Link
              key={k}
              href={href(k)}
              aria-current={k === kind ? "true" : undefined}
              className={clsx(
                "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
                k === kind ? "bg-teal-600 text-white ring-teal-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50",
              )}
            >
              {LOG_KINDS[k]}
            </Link>
          ))}
        </nav>

        {days.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            {day !== today ? (kind === "problems" ? "No problems recorded on this day." : "Nothing recorded on this day.") : kind === "problems" ? "No problems recorded today." : "Nothing recorded yet today. Entries appear as soon as the sync service runs."}
          </p>
        ) : (
          days.map((day) => (
            <section key={day.key} aria-label={dayHeading(day.key, tz)}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{dayHeading(day.key, tz)}</h3>
              <ol className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {day.items.map((it) => {
                  const Icon = ICONS[it.icon];
                  return (
                    <li key={it.key} className={clsx("flex gap-3 px-4 py-3", it.tone === "bad" && "bg-rose-50/50")}>
                      <span className="w-24 shrink-0 pt-0.5 text-sm tabular-nums text-slate-500">
                        {it.from ? `${hm(it.from, tz)}–${hm(it.at, tz)}` : hm(it.at, tz)}
                      </span>
                      <span className={clsx("flex size-6 shrink-0 items-center justify-center rounded-full ring-1 ring-inset", TONE[it.tone])}>
                        <Icon className="size-3.5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={clsx("text-sm", it.tone === "quiet" ? "text-slate-600" : "font-medium text-slate-900", it.tone === "bad" && "text-rose-800")}>{it.title}</p>
                        {it.note && <p className="mt-0.5 text-sm text-slate-600">{it.note}</p>}
                        <details className="mt-1 text-xs">
                          <summary className="cursor-pointer select-none text-slate-400 hover:text-teal-700">Technical details</summary>
                          <dl className="mt-2 grid gap-x-6 gap-y-1 rounded-lg bg-slate-50 p-3 sm:grid-cols-[max-content_1fr]">
                            {it.tech.map(([label, value]) => (
                              <div key={label} className="contents">
                                <dt className="text-slate-500">{label}</dt>
                                <dd className="break-words tabular-nums text-slate-800">{value}</dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))
        )}

        {total > LOG_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
            <span>
              Page {num(page)} of {num(pages)}
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link href={href(kind, page - 1)} className={buttonClass("secondary")}>
                  Newer
                </Link>
              )}
              {page < pages && (
                <Link href={href(kind, page + 1)} className={buttonClass("secondary")}>
                  Older
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </SettingsPanel>
  );
}
