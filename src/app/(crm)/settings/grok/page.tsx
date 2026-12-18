import clsx from "clsx";
import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { AccessDenied, SettingsPanel, SettingsPanelSkeleton } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { ANALYSIS_LOG_PAGE_SIZE, getAnalysisDashboard, listAnalysisLog } from "@/modules/analysis/service";
import { getSettings } from "@/modules/settings/service";
import { AutoRefresh } from "../semble/auto-refresh";
import { duration, relative } from "../semble/sync-log";
import { GrokActions } from "./grok-actions";
import { LogDayPicker } from "@/components/settings/log-day-picker";
import { LOG_DAY_PARAM, parseLogDay } from "@/lib/log-day";
import { todayIn } from "@/lib/dates";

export const metadata: Metadata = { title: "Grok AI analysis" };

export default function GrokSettingsPage({ searchParams }: PageProps<"/settings/grok">) {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={8} />}>
      <GrokSection searchParams={searchParams} />
    </Suspense>
  );
}

function Badge({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  return (
    <span
      className={clsx(
        "rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
        ok === true && "bg-emerald-50 text-emerald-700 ring-emerald-200",
        ok === false && "bg-rose-50 text-rose-700 ring-rose-200",
        ok === null && "bg-slate-50 text-slate-600 ring-slate-200",
      )}
    >
      {children}
    </span>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="text-right text-sm text-slate-900">{children}</dd>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      {note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}
    </div>
  );
}

const n = (v: number) => v.toLocaleString("en-GB");
const usd = (v: number) => `$${v.toFixed(v < 1 ? 3 : 2)}`;
const KIND: Record<string, string> = { worker: "Worker", round: "Analysis round", manual: "Analyse button", error: "Error", settings: "Settings", leads: "Leads", competitors: "Competitors", services: "Services", appointments: "Booking details", coaching: "Staff coaching" };

async function GrokSection({ searchParams }: { searchParams: PageProps<"/settings/grok">["searchParams"] }) {
  const user = await requireUser();
  await io();
  if (!can(user, "settings.manage")) return <AccessDenied />;
  const settings = await getSettings();
  const tz = settings["general.timezone"];
  const sp = await searchParams;
  const page = Math.min(100_000, Math.max(1, Number.parseInt(String(sp.page ?? "1"), 10) || 1));
  // The log shows one day at a time (clinic time), today unless another day is picked.
  const today = todayIn(tz);
  const logDay = parseLogDay(sp[LOG_DAY_PARAM], today);
  const logHref = (p: number) => `/settings/grok?${new URLSearchParams({ ...(logDay !== today ? { [LOG_DAY_PARAM]: logDay } : {}), ...(p > 1 ? { page: String(p) } : {}) })}#log`;
  const [d, log] = await Promise.all([getAnalysisDashboard(tz), listAnalysisLog(page, logDay, tz)]);
  const { state, config, counts, totals } = d;
  const at = (v: Date | null) => formatDateTime(v, tz);
  const ready = d.approved && config.enabled && config.keySet && !state.paused;
  const usEndpoint = config.baseUrl.includes("us.api.x.ai");
  const progress = counts.analysed + counts.waiting ? Math.round((counts.analysed / (counts.analysed + counts.waiting)) * 100) : 0;

  return (
    <>
      <AutoRefresh seconds={30} />

      <SettingsPanel
        title="AI call analysis (Grok)"
        description="Each transcribed call is sent to Grok (xAI) for a summary, the booking outcome, why it did not book, an opportunity score, sentiment and the next step. Card numbers, security codes and passwords are blanked out before sending. Results update Leads and the Opportunities pages."
      >
        <div
          className={clsx(
            "rounded-lg px-4 py-3 text-sm ring-1 ring-inset",
            !ready ? "bg-amber-50 text-amber-900 ring-amber-200" : state.lastError ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200",
          )}
        >
          <p className="font-medium">{!d.workerAlive ? "The CRM worker is not running." : (state.workerStatus ?? "Running")}</p>
          <p className="mt-0.5">
            {ready ? `${n(counts.waiting)} transcribed call${counts.waiting === 1 ? "" : "s"} waiting for analysis.` : "No call data is sent to Grok until everything below is green."}{" "}
            {state.lastRunAt && `Last round ${relative(state.lastRunAt)}.`}
          </p>
        </div>

        <dl className="mt-5 divide-y divide-slate-100">
          <Row label="Switched on in server configuration">
            <Badge ok={config.enabled}>{config.enabled ? "Yes" : "No – set AI_ANALYSIS_ENABLED=true"}</Badge>
          </Row>
          <Row label="API key">
            <Badge ok={config.keySet}>{config.keySet ? "Set" : "Missing – set XAI_API_KEY"}</Badge>
          </Row>
          <Row label="Approved for use (privacy review done)">
            <Badge ok={d.approved}>{d.approved ? "Approved" : d.processorStatus === "suspended" ? "Suspended" : "Not approved"}</Badge>
          </Row>
          <Row label="Endpoint">
            {config.baseUrl}{" "}
            <Badge ok={usEndpoint ? true : null}>{usEndpoint ? "US only (guaranteed)" : "Global (location not guaranteed)"}</Badge>
          </Row>
          <Row label="Model">{config.model}</Row>
          <Row label="CRM worker">
            <Badge ok={d.workerAlive}>{d.workerAlive ? "Running" : "Not running"}</Badge>
            {state.workerHeartbeatAt && <span className="ml-2 text-xs text-slate-500">last seen {relative(state.workerHeartbeatAt)}</span>}
          </Row>
          <Row label="Leads last updated">{at(state.leadsSyncedAt)}</Row>
          <Row label="Paused">{state.paused ? "Yes" : "No"}</Row>
        </dl>
        {state.lastError && (
          <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
            Last error ({at(state.lastErrorAt)}, {state.consecutiveErrors} in a row): {state.lastError}
          </p>
        )}
        {!d.approved && (
          <div className="mt-5 rounded-lg bg-slate-50 p-4 text-sm text-slate-700 ring-1 ring-inset ring-slate-200">
            <p className="font-medium text-slate-900">Before approving, confirm with xAI:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>A signed data processing agreement covering UK GDPR, and the safeguard for sending data to the US.</li>
              <li>Zero Data Retention is switched on for your xAI team (console.x.ai), so prompts and answers are not kept.</li>
              <li>xAI does not train on your API data.</li>
              <li>The US endpoint (https://us.api.x.ai/v1) is used – xAI has no EU endpoint; the global one may process anywhere.</li>
            </ul>
          </div>
        )}
      </SettingsPanel>

      <SettingsPanel title="Progress" description="Transcribed calls with a conversation.">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-slate-800">
            {n(counts.analysed)} of {n(counts.analysed + counts.waiting)} analysed
          </span>
          <span className="tabular-nums text-slate-600">{progress}%</span>
        </div>
        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${progress}%` }} />
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <Stat label="Analysed" value={n(counts.analysed)} />
          <Stat label="Waiting" value={n(counts.waiting)} />
          <Stat label="Failed (gave up)" value={n(counts.gaveUp)} />
        </div>
      </SettingsPanel>

      <SettingsPanel title="Usage" description="Cost as reported by xAI for each request. Your invoice is in the xAI console.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="This month" value={usd(totals.month_cost)} note={`${n(totals.month_calls)} calls`} />
          <Stat label="All time" value={usd(totals.cost)} note={`${n(totals.calls)} calls`} />
          <Stat label="Average per call" value={totals.calls ? usd(totals.cost / totals.calls) : "—"} />
        </div>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            <caption className="sr-only">AI analysis usage per day, last 30 days</caption>
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                <th className="py-2 pr-3 font-medium">Day</th>
                <th className="py-2 pr-3 text-right font-medium">Calls</th>
                <th className="py-2 pr-3 text-right font-medium">By button</th>
                <th className="py-2 pr-3 text-right font-medium">Tokens</th>
                <th className="py-2 text-right font-medium">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.usage.map((u) => (
                <tr key={u.day} className={clsx(!u.calls && "text-slate-400")}>
                  <td className="py-1.5 pr-3 tabular-nums">{new Date(`${u.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(u.calls)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(u.manual)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(u.tokens)}</td>
                  <td className="py-1.5 text-right tabular-nums">{usd(u.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Billing:{" "}
          <a href="https://console.x.ai" target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:text-brand-800">
            xAI console
          </a>
          .
        </p>
      </SettingsPanel>

      <SettingsPanel title="Log" description="What the CRM worker (leads and AI analysis) and the Analyse button did, one day at a time. Times are clinic time. Kept for a year.">
        <div id="log" className="mb-3 scroll-mt-6">
          <LogDayPicker day={logDay} today={today} path="/settings/grok" anchor="log" />
        </div>
        {log.rows.length === 0 ? (
          <p className="text-sm text-slate-500">{logDay === today ? "Nothing recorded yet today." : "Nothing recorded on this day."}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {log.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-sm">
                <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", r.ok ? "bg-emerald-500" : "bg-rose-500")} aria-label={r.ok ? "OK" : "Problem"} />
                <span className="w-36 shrink-0 tabular-nums text-slate-500">{at(r.startedAt)}</span>
                <span className="w-32 shrink-0 font-medium text-slate-700">{KIND[r.kind] ?? r.kind}</span>
                <span className="min-w-0 flex-1 text-slate-800">
                  {r.detail}
                  {r.durationMs !== null && r.durationMs >= 1000 && <span className="text-slate-500"> · took {duration(r.durationMs)}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {(page > 1 || log.hasMore) && (
          <div className="mt-3 flex justify-between text-sm">
            {page > 1 ? (
              <Link href={logHref(page - 1)} className="font-semibold text-brand-700 hover:text-brand-800">
                ← Newer
              </Link>
            ) : (
              <span />
            )}
            <span className="text-slate-500">
              Page {page} · {ANALYSIS_LOG_PAGE_SIZE} per page
            </span>
            {log.hasMore ? (
              <Link href={logHref(page + 1)} className="font-semibold text-brand-700 hover:text-brand-800">
                Older →
              </Link>
            ) : (
              <span />
            )}
          </div>
        )}
      </SettingsPanel>

      <SettingsPanel title="Actions">
        <GrokActions canApprove={can(user, "processors.approve")} approved={d.approved} paused={state.paused} hasFailures={counts.gaveUp > 0 || Boolean(state.lastError)} />
        <p className="mt-4 text-xs text-slate-500">
          Done by the CRM worker (<code>npm run worker:crm</code>, or the <code>crm-worker</code> service in Docker). A single call can be analysed straight away with “Analyse call” in its details.
        </p>
      </SettingsPanel>
    </>
  );
}
