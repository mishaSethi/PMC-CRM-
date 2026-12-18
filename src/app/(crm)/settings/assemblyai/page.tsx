import clsx from "clsx";
import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { AccessDenied, SettingsPanel, SettingsPanelSkeleton } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { getSettings } from "@/modules/settings/service";
import { getTranscriptionDashboard, listTranscriptionLog, TRANSCRIPTION_LOG_PAGE_SIZE } from "@/modules/transcripts/service";
import { MIN_SECONDS } from "@/modules/transcripts/transcribe";
import { AutoRefresh } from "../semble/auto-refresh";
import { duration, relative } from "../semble/sync-log";
import { AssemblyAIActions } from "./assemblyai-actions";
import { LogDayPicker } from "@/components/settings/log-day-picker";
import { LOG_DAY_PARAM, parseLogDay } from "@/lib/log-day";
import { todayIn } from "@/lib/dates";

export const metadata: Metadata = { title: "AssemblyAI transcription" };

export default function AssemblyAISettingsPage({ searchParams }: PageProps<"/settings/assemblyai">) {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={8} />}>
      <AssemblyAISection searchParams={searchParams} />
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
const minutes = (sec: number) => `${n(Math.round(sec / 60))} min`;
const STORAGE = { none: "Not stored – transcription is off", "30_days": "Kept for 30 days", "90_days": "Kept for 90 days", keep: "Kept" } as Record<string, string>;
const KIND = { worker: "Worker", round: "Transcription round", manual: "Transcribe button", error: "Error", settings: "Settings" } as Record<string, string>;

async function AssemblyAISection({ searchParams }: { searchParams: PageProps<"/settings/assemblyai">["searchParams"] }) {
  const user = await requireUser();
  // Reads the current time (worker heartbeat, "in 3 minutes"), so render per request.
  await io();
  if (!can(user, "settings.manage")) return <AccessDenied />;
  const settings = await getSettings();
  const tz = settings["general.timezone"];
  const sp = await searchParams;
  const page = Math.min(100_000, Math.max(1, Number.parseInt(String(sp.page ?? "1"), 10) || 1));
  // The log shows one day at a time (clinic time), today unless another day is picked.
  const today = todayIn(tz);
  const logDay = parseLogDay(sp[LOG_DAY_PARAM], today);
  const logHref = (p: number) => `/settings/assemblyai?${new URLSearchParams({ ...(logDay !== today ? { [LOG_DAY_PARAM]: logDay } : {}), ...(p > 1 ? { page: String(p) } : {}) })}#log`;
  const [d, log] = await Promise.all([getTranscriptionDashboard(tz), listTranscriptionLog(page, logDay, tz)]);
  const { state, config, counts, totals } = d;
  const at = (v: Date | null) => formatDateTime(v, tz);
  const progress = counts.eligible ? Math.round((counts.transcribed / Math.max(1, counts.transcribed + counts.waiting)) * 100) : 0;
  const ready = d.approved && config.enabled && config.keySet && config.xelionEnabled && config.storageMode !== "none";
  const maxDay = Math.max(1, ...d.usage.map((u) => u.seconds));

  return (
    <>
      <AutoRefresh seconds={30} />

      <SettingsPanel
        title="Call transcription (AssemblyAI)"
        description="Answered calls are transcribed automatically. The recording is read from Xelion into memory, sent to AssemblyAI's EU service, and discarded; only the transcript is kept in the CRM. AssemblyAI's copy is deleted as soon as the transcript has been read."
      >
        <div
          className={clsx(
            "rounded-lg px-4 py-3 text-sm ring-1 ring-inset",
            !ready || !d.workerAlive ? "bg-amber-50 text-amber-900 ring-amber-200" : state.lastError ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200",
          )}
        >
          <p className="font-medium">
            {!d.workerAlive
              ? "The transcription worker is not running."
              : state.workerStatus ?? "Running"}
          </p>
          <p className="mt-0.5">
            {counts.waiting ? `${n(counts.waiting)} call${counts.waiting === 1 ? "" : "s"} waiting to be transcribed.` : "Every answered call with a recording is transcribed."}{" "}
            {state.lastRunAt && `Last round ${relative(state.lastRunAt)}.`} {state.nextRunAt && `Next check ${relative(state.nextRunAt)}.`}
          </p>
        </div>

        <dl className="mt-5 divide-y divide-slate-100">
          <Row label="Switched on in server configuration">
            <Badge ok={config.enabled}>{config.enabled ? "Yes" : "No – set TRANSCRIPTION_ENABLED=true"}</Badge>
          </Row>
          <Row label="API key">
            <Badge ok={config.keySet}>{config.keySet ? "Set" : "Missing – set ASSEMBLYAI_API_KEY"}</Badge>
          </Row>
          <Row label="Approved for use">
            <Badge ok={d.approved}>{d.approved ? "Approved" : d.processorStatus === "suspended" ? "Suspended" : "Not approved"}</Badge>
          </Row>
          <Row label="Recordings from Xelion">
            <Badge ok={config.xelionEnabled}>{config.xelionEnabled ? "Available" : "Xelion is switched off"}</Badge>
          </Row>
          <Row label="Transcripts">
            <Badge ok={config.storageMode !== "none"}>{STORAGE[config.storageMode] ?? config.storageMode}</Badge>{" "}
            <Link href="/settings/system" className="ml-1 text-xs font-semibold text-brand-700 hover:text-brand-800">
              Change
            </Link>
          </Row>
          <Row label="Where audio is processed">{config.region}</Row>
          <Row label="Speech model">Universal (assemblyai-stt-3-7), British English, with clinic service and location names</Row>
          <Row label="Calls transcribed">Answered calls of {MIN_SECONDS} seconds or more, from {state.fromDate}</Row>
          <Row label="Checks for new calls">Every {Math.round(config.pollSeconds / 60) || 1} minute(s), continuously while there is a backlog</Row>
          <Row label="Background worker">
            <Badge ok={d.workerAlive}>{d.workerAlive ? "Running" : "Not running"}</Badge>
            {state.workerHeartbeatAt && <span className="ml-2 text-xs text-slate-500">last seen {relative(state.workerHeartbeatAt)}</span>}
          </Row>
          <Row label="Paused">{state.paused ? "Yes" : "No"}</Row>
        </dl>
        {state.lastError && (
          <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
            Last error ({at(state.lastErrorAt)}, {state.consecutiveErrors} in a row): {state.lastError}
          </p>
        )}
      </SettingsPanel>

      <SettingsPanel title="Progress" description={`Answered calls with a recording since ${state.fromDate}.`}>
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-slate-800">
            {n(counts.transcribed)} of {n(counts.transcribed + counts.waiting)} transcribed
          </span>
          <span className="tabular-nums text-slate-600">{progress}%</span>
        </div>
        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${progress}%` }} />
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Transcribed" value={n(counts.transcribed)} />
          <Stat label="Waiting" value={n(counts.waiting)} />
          <Stat label="Failed (gave up after 5 tries)" value={n(counts.gaveUp)} />
          <Stat label="No recording in Xelion" value={n(counts.noRecording)} />
        </div>
      </SettingsPanel>

      <SettingsPanel
        title="Usage"
        description="Audio sent to AssemblyAI, from the CRM's own records. Your bill is on the AssemblyAI dashboard; stereo calls (each person on their own channel) may be charged per channel."
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="This month" value={minutes(totals.month_seconds)} note={`${n(totals.month_calls)} calls`} />
          <Stat label="All time" value={minutes(totals.seconds)} note={`${n(totals.calls)} calls`} />
          <Stat label="Average accuracy (AssemblyAI confidence)" value={totals.confidence ? `${(totals.confidence * 100).toFixed(1)}%` : "—"} />
          <Stat label="Stereo calls (exact Staff / Caller)" value={totals.calls ? `${Math.round((totals.stereo / totals.calls) * 100)}%` : "—"} note={`${n(totals.stereo)} calls`} />
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <caption className="sr-only">Transcription usage per day, last 30 days</caption>
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                <th className="py-2 pr-3 font-medium">Day</th>
                <th className="py-2 pr-3 text-right font-medium">Calls</th>
                <th className="py-2 pr-3 text-right font-medium">By button</th>
                <th className="py-2 pr-3 text-right font-medium">Audio</th>
                <th className="w-1/3 py-2 pr-3 font-medium" aria-hidden />
                <th className="py-2 text-right font-medium">Failed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.usage.map((u) => (
                <tr key={u.day} className={clsx(!u.calls && !u.failed && "text-slate-400")}>
                  <td className="py-1.5 pr-3 tabular-nums">{new Date(`${u.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(u.calls)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(u.manual)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{minutes(u.seconds)}</td>
                  <td className="py-1.5 pr-3" aria-hidden>
                    {u.seconds > 0 && <div className="h-2 rounded-r bg-brand-500" style={{ width: `${Math.max(2, (u.seconds / maxDay) * 100)}%` }} />}
                  </td>
                  <td className={clsx("py-1.5 text-right tabular-nums", u.failed > 0 && "text-rose-700")}>{n(u.failed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Billing and invoices:{" "}
          <a href="https://www.assemblyai.com/dashboard" target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:text-brand-800">
            AssemblyAI dashboard
          </a>
          .
        </p>
      </SettingsPanel>

      <SettingsPanel title="Log" description="What the transcription worker and the Transcribe button did, one day at a time. Times are clinic time. Kept for a year.">
        <div id="log" className="mb-3 scroll-mt-6">
          <LogDayPicker day={logDay} today={today} path="/settings/assemblyai" anchor="log" />
        </div>
        {log.rows.length === 0 ? (
          <p className="text-sm text-slate-500">{logDay === today ? "Nothing recorded yet today." : "Nothing recorded on this day."}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {log.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-sm">
                <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", r.ok ? "bg-emerald-500" : "bg-rose-500")} aria-label={r.ok ? "OK" : "Problem"} />
                <span className="w-36 shrink-0 tabular-nums text-slate-500">{at(r.startedAt)}</span>
                <span className="w-36 shrink-0 font-medium text-slate-700">{KIND[r.kind] ?? r.kind}</span>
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
              Page {page} · {TRANSCRIPTION_LOG_PAGE_SIZE} per page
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
        <AssemblyAIActions canApprove={can(user, "processors.approve")} approved={d.approved} paused={state.paused} hasFailures={counts.gaveUp > 0 || Boolean(state.lastError)} />
        <p className="mt-4 text-xs text-slate-500">
          Transcription is done by the background worker (<code>npm run worker:transcription</code>, or the <code>transcription-worker</code> service in Docker).
          A single call can also be transcribed straight away with the “Transcribe call” button in its details.
        </p>
      </SettingsPanel>
    </>
  );
}
