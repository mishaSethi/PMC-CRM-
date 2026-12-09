import "server-only";

import { and, count, desc, eq, isNotNull, max, min, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { calls, externalProcessors, xelionSyncLog } from "@/db/schema";
import { xelionAuthMode } from "@/integrations/xelion/client";
import { getSyncState } from "@/integrations/xelion/sync";
import { getEnv } from "@/lib/env";

/** A worker heartbeat older than this means the worker is not running. */
const WORKER_STALE_MS = 2 * 60_000;

/** Everything the Settings → Xelion screen shows. All figures come from the database. */
export async function getXelionDashboard() {
  const env = getEnv();
  const db = getDb();
  const n = (cond: ReturnType<typeof sql>) => sql<number>`count(*) filter (where ${cond})`.mapWith(Number);

  const [state, [processor], [totals]] = await Promise.all([
    getSyncState(),
    db
      .select({ status: externalProcessors.status, approvedAt: externalProcessors.approvedAt })
      .from(externalProcessors)
      .where(eq(externalProcessors.key, "xelion")),
    db
      .select({
        total: count(),
        withRecording: n(sql`${calls.recordingAvailable}`),
        withoutRecording: n(sql`not ${calls.recordingAvailable}`),
        answered: n(sql`${calls.outcome} = 'answered'`),
        missed: n(sql`${calls.outcome} = 'missed'`),
        voicemail: n(sql`${calls.outcome} = 'voicemail'`),
        outbound: n(sql`${calls.outcome} = 'outbound'`),
        unmapped: n(sql`${calls.assignedUserId} is null and ${calls.xelionUserRef} is not null`),
        oldest: min(calls.startedAt),
        newest: max(calls.startedAt),
        lastSynced: max(calls.lastSyncedAt),
      })
      .from(calls),
  ]);

  const [xelionUsers] = await db
    .select({ users: sql<number>`count(distinct ${calls.xelionUserRef})`.mapWith(Number) })
    .from(calls)
    .where(isNotNull(calls.xelionUserRef));

  // Progress of the historical import, measured by the date range already covered.
  let progress: number | null = null;
  if (state.historicalStatus === "completed") progress = 100;
  else if (state.historicalStatus === "running" && state.oldestAvailableAt && state.newestAvailableAt && totals?.oldest) {
    const span = state.newestAvailableAt.getTime() - state.oldestAvailableAt.getTime();
    const covered = state.newestAvailableAt.getTime() - totals.oldest.getTime();
    progress = span > 0 ? Math.max(0, Math.min(99, Math.floor((covered / span) * 100))) : null;
  }

  const workerAlive = state.workerHeartbeatAt !== null && Date.now() - state.workerHeartbeatAt.getTime() < WORKER_STALE_MS;

  return {
    config: {
      enabled: env.XELION_ENABLED,
      baseUrlSet: Boolean(env.XELION_BASE_URL),
      host: env.XELION_BASE_URL ? new URL(env.XELION_BASE_URL).host : null,
      authMode: xelionAuthMode(),
      tokenFallback: Boolean(env.XELION_SESSION_TOKEN),
      pollSeconds: env.XELION_POLL_INTERVAL_SECONDS,
    },
    approved: processor?.status === "approved",
    processorStatus: processor?.status ?? "not_reviewed",
    state,
    totals: { ...totals!, xelionUsers: xelionUsers?.users ?? 0 },
    progress,
    workerAlive,
  };
}

export type XelionDashboard = Awaited<ReturnType<typeof getXelionDashboard>>;

/* ---------------------------------------------------------------- sync log */

export const LOG_KINDS = {
  all: "Everything",
  new_calls: "New calls found",
  problems: "Problems",
  history: "Older calls imported",
  access: "Sign-ins & connection tests",
  worker: "Sync service",
} as const;
export type LogKindFilter = keyof typeof LOG_KINDS;
export const LOG_PAGE_SIZE = 100;

export function parseLogKind(v: string | string[] | undefined): LogKindFilter {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s in LOG_KINDS ? (s as LogKindFilter) : "all";
}

/**
 * One page of the sync log, newest first. "Errors" shows every failed line;
 * "Sign-ins" includes session renewals. sincePrevious is the time since the
 * previous line of the same kind (e.g. minutes between two checks for new calls).
 */
export async function listSyncLog({ kind, page, todayIn }: { kind: LogKindFilter; page: number; /** Only entries since midnight today in this time zone. */ todayIn?: string }) {
  const db = getDb();
  const conds: SQL[] = [];
  if (todayIn) conds.push(sql`${xelionSyncLog.startedAt} >= (date_trunc('day', now() at time zone ${todayIn}) at time zone ${todayIn})`);
  if (kind === "problems") conds.push(eq(xelionSyncLog.ok, false));
  else if (kind === "new_calls") conds.push(sql`${xelionSyncLog.kind} = 'poll' and ${xelionSyncLog.inserted} > 0`);
  else if (kind === "access") conds.push(sql`${xelionSyncLog.kind} in ('login', 'renew', 'connection_test')`);
  else if (kind === "history") conds.push(eq(xelionSyncLog.kind, "history"));
  else if (kind === "worker") conds.push(sql`${xelionSyncLog.kind} in ('worker', 'error')`);
  const where = conds.length ? and(...conds) : undefined;

  const sincePrevious = sql<number | null>`extract(epoch from ${xelionSyncLog.startedAt} - lag(${xelionSyncLog.startedAt}) over (partition by ${xelionSyncLog.kind} order by ${xelionSyncLog.startedAt}, ${xelionSyncLog.id})) * 1000`;

  // lag() must see the neighbouring lines of the same kind, so it is computed before filtering/paging.
  const withLag = db
    .select({ id: xelionSyncLog.id, sincePreviousMs: sincePrevious.as("since_previous_ms") })
    .from(xelionSyncLog)
    .as("with_lag");

  const [rows, [totalRow], [last24h], [lastPoll]] = await Promise.all([
    db
      .select({
        id: xelionSyncLog.id,
        kind: xelionSyncLog.kind,
        ok: xelionSyncLog.ok,
        startedAt: xelionSyncLog.startedAt,
        finishedAt: xelionSyncLog.finishedAt,
        durationMs: xelionSyncLog.durationMs,
        windowFrom: xelionSyncLog.windowFrom,
        pages: xelionSyncLog.pages,
        received: xelionSyncLog.received,
        inserted: xelionSyncLog.inserted,
        updated: xelionSyncLog.updated,
        skipped: xelionSyncLog.skipped,
        ignored: xelionSyncLog.ignored,
        oldestCallAt: xelionSyncLog.oldestCallAt,
        newestCallAt: xelionSyncLog.newestCallAt,
        detail: xelionSyncLog.detail,
        sincePreviousMs: sql<number | null>`${withLag.sincePreviousMs}`.mapWith((v) => (v === null ? null : Math.round(Number(v)))),
      })
      .from(xelionSyncLog)
      .innerJoin(withLag, eq(withLag.id, xelionSyncLog.id))
      .where(where)
      .orderBy(desc(xelionSyncLog.startedAt), desc(xelionSyncLog.id))
      .limit(LOG_PAGE_SIZE)
      .offset((page - 1) * LOG_PAGE_SIZE),
    db.select({ n: count() }).from(xelionSyncLog).where(where),
    db
      .select({
        polls: sql<number>`count(*) filter (where ${xelionSyncLog.kind} = 'poll')`.mapWith(Number),
        inserted: sql<number>`coalesce(sum(${xelionSyncLog.inserted}), 0)`.mapWith(Number),
        updated: sql<number>`coalesce(sum(${xelionSyncLog.updated}), 0)`.mapWith(Number),
        errors: sql<number>`count(*) filter (where not ${xelionSyncLog.ok})`.mapWith(Number),
        avgPollMs: sql<number | null>`avg(${xelionSyncLog.durationMs}) filter (where ${xelionSyncLog.kind} = 'poll')`.mapWith((v) => (v === null ? null : Math.round(Number(v)))),
      })
      .from(xelionSyncLog)
      .where(sql`${xelionSyncLog.startedAt} >= now() - interval '24 hours'`),
    db
      .select({
        startedAt: xelionSyncLog.startedAt,
        finishedAt: xelionSyncLog.finishedAt,
        durationMs: xelionSyncLog.durationMs,
        ok: xelionSyncLog.ok,
        inserted: xelionSyncLog.inserted,
        updated: xelionSyncLog.updated,
        detail: xelionSyncLog.detail,
      })
      .from(xelionSyncLog)
      .where(eq(xelionSyncLog.kind, "poll"))
      .orderBy(desc(xelionSyncLog.startedAt))
      .limit(1),
  ]);

  return { rows, total: totalRow?.n ?? 0, last24h: last24h!, lastPoll: lastPoll ?? null };
}

export type SyncLogPage = Awaited<ReturnType<typeof listSyncLog>>;
