import clsx from "clsx";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { AccessDenied, PanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { getSembleDashboard, parseLogFilters } from "@/modules/semble/service";
import { getSettings } from "@/modules/settings/service";
import { AutoRefresh } from "./auto-refresh";
import { SembleActions } from "./semble-actions";
import { duration, relative, SyncLog } from "./sync-log";

export const metadata: Metadata = { title: "Semble integration" };

export default function SembleSettingsPage({ searchParams }: PageProps<"/settings/semble">) {
  return (
    <Suspense fallback={<PanelSkeleton rows={8} />}>
      <SembleSection searchParams={searchParams} />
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

function Stat({ label, value, href }: { label: string; value: number; href: string }) {
  return (
    <Link href={href} className="rounded-xl border border-slate-200 p-4 transition hover:border-teal-300 hover:bg-teal-50/40">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value.toLocaleString("en-GB")}</p>
    </Link>
  );
}

const STATUS = { not_started: "not started", running: "running", completed: "completed" } as const;

async function SembleSection({ searchParams }: { searchParams: PageProps<"/settings/semble">["searchParams"] }) {
  const user = await requireUser();
  if (!can(user, "settings.manage")) return <AccessDenied />;
  const [d, settings, sp] = await Promise.all([getSembleDashboard(), getSettings(), searchParams]);
  const tz = settings["general.timezone"];
  const logFilters = parseLogFilters(sp);
  const at = (v: Date | null) => formatDateTime(v, tz);
  const atRel = (v: Date | null) => (v ? `${at(v)} (${relative(v)})` : "—");
  const { state, totals, config } = d;
  const connected = state.lastConnectionOkAt !== null && (!state.lastErrorAt || state.lastConnectionOkAt > state.lastErrorAt);
  const importing = state.patientsStatus === "running" || state.bookingsStatus === "running";

  const nextPollAt = state.paused ? null : state.nextPollAt;
  return (
    <>
      <AutoRefresh seconds={30} />
      <SettingsPanel
        title="Sync schedule"
        description={`The worker checks Semble for new and changed patients and bookings every ${Math.round(config.pollSeconds / 60) || 1} minute(s). This page refreshes itself every 30 seconds.`}
      >
        <dl className="divide-y divide-slate-100">
          <Row label="Last check for changes">{atRel(state.lastPollAt)}</Row>
          <Row label="Next check for changes">
            {state.paused ? <Badge ok={null}>Paused</Badge> : !d.workerAlive ? <Badge ok={false}>Worker not running</Badge> : atRel(nextPollAt)}
          </Row>
          <Row label="Check interval">{duration(config.pollSeconds * 1000)}</Row>
          <Row label="Last successful sync">{atRel(state.lastSuccessAt)}</Row>
          <Row label="Worker doing now">{d.workerAlive ? (state.workerStatus ?? "—") : "Not running"}</Row>
          <Row label="Worker last reported">{atRel(state.workerHeartbeatAt)}</Row>
        </dl>
      </SettingsPanel>

      <SettingsPanel
        title="Semble connection"
        description="The CRM reads patients and bookings from Semble. It is read-only: it only sends queries and never creates, changes or deletes anything in Semble."
      >
        <dl className="divide-y divide-slate-100">
          <Row label="Status">
            <Badge ok={connected ? true : state.lastError ? false : null}>{connected ? "Connected" : state.lastError ? "Error" : "Not tested yet"}</Badge>
          </Row>
          <Row label="Switched on in server configuration">
            <Badge ok={config.enabled}>{config.enabled ? "Yes" : "No – set SEMBLE_ENABLED=true"}</Badge>
          </Row>
          <Row label="API token">
            <Badge ok={config.tokenSet}>{config.tokenSet ? "Set" : "Missing – set SEMBLE_API_TOKEN"}</Badge>
          </Row>
          <Row label="Approved for use">
            <Badge ok={d.approved}>{d.approved ? "Approved" : d.processorStatus === "suspended" ? "Suspended" : "Not approved"}</Badge>
          </Row>
          <Row label="Semble server">{config.host}</Row>
          <Row label="Last successful connection">{at(state.lastConnectionOkAt)}</Row>
          <Row label="Background worker">
            <Badge ok={d.workerAlive}>{d.workerAlive ? (state.workerStatus ?? "Running") : "Not running"}</Badge>
          </Row>
        </dl>
        {state.lastError && (
          <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
            Last error ({at(state.lastErrorAt)}, {state.consecutiveErrors} in a row): {state.lastError}
          </p>
        )}
      </SettingsPanel>

      <SettingsPanel
        title="Synchronisation"
        description={`Changes are checked every ${Math.round(config.pollSeconds / 60) || 1} minute(s). The full import reads bookings from ${config.bookingsFrom} to ${config.daysAhead} days ahead.`}
      >
        <div className="space-y-5">
          <div>
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-800">
                Patients import: {state.paused ? "paused" : STATUS[state.patientsStatus]} · Bookings import: {state.paused ? "paused" : STATUS[state.bookingsStatus]}
              </span>
              <span className="tabular-nums text-slate-600">{d.bookingsProgress !== null ? `${d.bookingsProgress}%` : "—"}</span>
            </div>
            <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={d.bookingsProgress ?? 0}>
              <div className="h-full rounded-full bg-teal-600 transition-all" style={{ width: `${d.bookingsProgress ?? 0}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-slate-500">Progress is the share of the booking date range already imported (patients are imported first).</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Patients in CRM" value={totals.patients} href="/semble/patients" />
            <Stat label="Bookings in CRM" value={totals.bookings} href="/semble/bookings?period=all&state=all" />
            <Stat label="Upcoming bookings" value={totals.upcoming} href="/semble/bookings" />
            <Stat label="Cancelled bookings" value={totals.cancelled} href="/semble/bookings?period=all&state=cancelled" />
          </div>

          <dl className="divide-y divide-slate-100">
            <Row label="Patient pages imported">{state.patientsPages.toLocaleString("en-GB")}</Row>
            <Row label="Booking pages imported">{state.bookingsPages.toLocaleString("en-GB")}</Row>
            <Row label="Patients import finished">{at(state.patientsCompletedAt)}</Row>
            <Row label="Bookings import finished">{at(state.bookingsCompletedAt)}</Row>
            <Row label="Last check for changes">{at(state.lastPollAt)}</Row>
            <Row label="Records skipped (unreadable)">
              {state.skippedRecords.toLocaleString("en-GB")}
              {state.lastSkippedReason && <span className="block text-xs text-slate-500">{state.lastSkippedReason}</span>}
            </Row>
          </dl>
        </div>
      </SettingsPanel>

      <SettingsPanel title="Actions">
        <SembleActions
          canApprove={can(user, "processors.approve")}
          approved={d.approved}
          paused={state.paused}
          importing={importing}
          imported={state.patientsStatus === "completed" && state.bookingsStatus === "completed"}
          hasError={Boolean(state.lastError)}
        />
        <p className="mt-4 text-xs text-slate-500">
          The import and the checks for changes are done by the Semble background worker (<code>npm run worker:semble</code>, or the{" "}
          <code>semble-worker</code> service in Docker).
        </p>
      </SettingsPanel>

      <SyncLog kind={logFilters.kind} page={logFilters.page} timeZone={tz} />
    </>
  );
}
