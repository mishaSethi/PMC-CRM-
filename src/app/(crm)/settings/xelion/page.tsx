import clsx from "clsx";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { AccessDenied, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { getSettings } from "@/modules/settings/service";
import { getXelionDashboard, parseLogKind } from "@/modules/xelion/service";
import { AutoRefresh } from "./auto-refresh";
import { XelionSyncLog } from "./sync-log";
import { XelionActions } from "./xelion-actions";

export const metadata: Metadata = { title: "Xelion integration" };

export default function XelionSettingsPage({ searchParams }: PageProps<"/settings/xelion">) {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={8} />}>
      <XelionSection searchParams={searchParams} />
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

function Stat({ label, value, href }: { label: string; value: number; href?: string }) {
  const body = (
    <>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value.toLocaleString("en-GB")}</p>
    </>
  );
  return href ? (
    <Link href={href} className="rounded-xl border border-slate-200 p-4 transition hover:border-brand-300 hover:bg-brand-50/40">
      {body}
    </Link>
  ) : (
    <div className="rounded-xl border border-slate-200 p-4">{body}</div>
  );
}

const AUTH_LABEL = {
  password: "Username and password",
  session_token: "Session token (expires)",
  none: "Not configured",
} as const;

async function XelionSection({ searchParams }: { searchParams: PageProps<"/settings/xelion">["searchParams"] }) {
  const user = await requireUser();
  if (!can(user, "settings.manage")) return <AccessDenied />;
  const [d, settings, sp] = await Promise.all([getXelionDashboard(), getSettings(), searchParams]);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const logPage = Math.max(1, Math.min(10_000, Number.parseInt(one(sp.logPage) ?? "1", 10) || 1));
  const tz = settings["general.timezone"];
  const at = (v: Date | null) => formatDateTime(v, tz);
  const { state, totals, config } = d;
  const connected = state.lastConnectionOkAt !== null && (!state.lastErrorAt || state.lastConnectionOkAt > state.lastErrorAt);

  return (
    <>
      <AutoRefresh seconds={15} />
      <SettingsPanel
        title="Xelion connection"
        description="The CRM reads call history and plays recordings from Xelion. It never changes anything in Xelion and never stores recordings."
      >
        <dl className="divide-y divide-slate-100">
          <Row label="Status">
            <Badge ok={connected ? true : state.lastError ? false : null}>{connected ? "Connected" : state.lastError ? "Error" : "Not tested yet"}</Badge>
          </Row>
          <Row label="Switched on in server configuration">
            <Badge ok={config.enabled}>{config.enabled ? "Yes" : "No – set XELION_ENABLED=true"}</Badge>
          </Row>
          <Row label="Approved for use">
            <Badge ok={d.approved}>{d.approved ? "Approved" : d.processorStatus === "suspended" ? "Suspended" : "Not approved"}</Badge>
          </Row>
          <Row label="Xelion server">{config.host ?? <Badge ok={false}>XELION_BASE_URL not set</Badge>}</Row>
          <Row label="Sign-in method">
            {AUTH_LABEL[config.authMode]}
            {config.authMode === "password" && config.tokenFallback && <span className="text-slate-500"> (token as fallback)</span>}
            {connected && state.lastLoginError && (
              <span className="block text-xs text-slate-500" title={state.lastLoginError}>
                Password rejected by Xelion – currently connected with the session token
              </span>
            )}
          </Row>
          <Row label="Last successful connection">{at(state.lastConnectionOkAt)}</Row>
          <Row label="Background worker">
            <Badge ok={d.workerAlive}>{d.workerAlive ? (state.workerStatus ?? "Running") : "Not running"}</Badge>
          </Row>
        </dl>
        {state.lastLoginError && !connected && (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
            Xelion rejected the username/password: {state.lastLoginError}
            {state.loginBlockedUntil && state.loginBlockedUntil > new Date() && <> Password logins are paused until {at(state.loginBlockedUntil)} to avoid locking the account.</>}
          </p>
        )}
        {state.lastError && (
          <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
            Last error ({at(state.lastErrorAt)}, {state.consecutiveErrors} in a row): {state.lastError}
          </p>
        )}
      </SettingsPanel>

      <SettingsPanel title="Synchronisation" description={`New calls are checked every ${Math.round(config.pollSeconds / 60) || 1} minute(s). All figures below are read from the CRM database.`}>
        <div className="space-y-5">
          <div>
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-800">
                Historical import:{" "}
                {state.paused ? "paused" : state.historicalStatus === "running" ? "running" : state.historicalStatus === "completed" ? "completed" : "not started"}
              </span>
              <span className="tabular-nums text-slate-600">{d.progress !== null ? `${d.progress}%` : "—"}</span>
            </div>
            <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={d.progress ?? 0}>
              <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${d.progress ?? 0}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              {state.oldestAvailableAt
                ? `Xelion holds calls from ${at(state.oldestAvailableAt)}. Progress is the share of that period already imported.`
                : "Run “Test connection” to read how far back your Xelion history goes."}
              {state.historicalCompletedAt && ` Finished ${at(state.historicalCompletedAt)}.`}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Calls in CRM" value={totals.total} href="/leads?period=all" />
            <Stat label="With recording" value={totals.withRecording} href="/leads?period=all&recording=yes" />
            <Stat label="No recording" value={totals.withoutRecording} href="/leads?period=all&recording=no" />
            <Stat label="Missed" value={totals.missed} href="/calls/missed?period=all" />
            <Stat label="Answered" value={totals.answered} href="/leads?period=all&outcome=answered" />
            <Stat label="Voicemail" value={totals.voicemail} href="/leads?period=all&outcome=voicemail" />
            <Stat label="Outgoing" value={totals.outbound} href="/leads?period=all&direction=outbound" />
            <Stat label="Xelion users seen" value={totals.xelionUsers} />
          </div>

          <dl className="divide-y divide-slate-100">
            <Row label="Oldest call imported">{at(totals.oldest)}</Row>
            <Row label="Newest call imported">{at(totals.newest)}</Row>
            <Row label="Last check for new calls">{at(state.lastPollAt)}</Row>
            <Row label="Next check for new calls">
              {state.paused ? "Paused" : at(state.nextPollAt)}{" "}
              <a href="#sync-log" className="text-brand-700 hover:underline">
                Sync log
              </a>
            </Row>
            <Row label="Historical pages imported">{state.historicalPages.toLocaleString("en-GB")}</Row>
            <Row label="Calls not linked to a CRM user">
              {totals.unmapped.toLocaleString("en-GB")}
              <span className="text-slate-500"> (map Xelion users in User Management)</span>
            </Row>
            <Row label="Records skipped (unreadable)">
              {state.skippedRecords.toLocaleString("en-GB")}
              {state.lastSkippedReason && <span className="block text-xs text-slate-500">{state.lastSkippedReason}</span>}
            </Row>
          </dl>
        </div>
      </SettingsPanel>

      <XelionSyncLog dashboard={d} kind={parseLogKind(sp.log)} page={logPage} timeZone={tz} dayParam={sp.logDay} />

      <SettingsPanel title="Actions">
        <XelionActions
          canApprove={can(user, "processors.approve")}
          approved={d.approved}
          paused={state.paused}
          historicalStatus={state.historicalStatus}
          hasError={Boolean(state.lastError || state.lastLoginError)}
        />
        <p className="mt-4 text-xs text-slate-500">
          The import and the checks for new calls are done by the background worker (<code>npm run worker</code>, or the <code>worker</code> service in Docker).
          Recordings are streamed from Xelion when played and are never saved in the CRM.
        </p>
      </SettingsPanel>
    </>
  );
}
