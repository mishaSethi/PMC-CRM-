import "server-only";

import { and, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { calls } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/dal";
import { WAIT_BANDS, type WaitBenchmarks } from "@/lib/call-wait";
import type { Scope } from "@/lib/rbac/permissions";
import { filterWhereFrom, periodRange, type CallFilters } from "./service";

/**
 * Caller waiting time report (All Calls → Waiting time). Same rules as lib/call-wait:
 *   answered incoming calls: waiting time = answered_at - started_at
 *   missed incoming calls:   time the caller waited before the call ended unanswered = ended_at - started_at
 * Voicemail and outgoing calls have no waiting time. The call duration (talk time)
 * is never used. Every figure is read from the calls table: nothing is estimated.
 */

/** Waiting time in whole seconds, for answered incoming calls only (NULL otherwise). */
export const WAIT_SEC = sql<number | null>`case when ${calls.direction} = 'inbound' and ${calls.outcome} = 'answered' and ${calls.answeredAt} >= ${calls.startedAt}
  then round(extract(epoch from ${calls.answeredAt} - ${calls.startedAt}))::int end`;

/** Seconds a missed caller waited before the call ended unanswered (NULL otherwise). */
export const ABANDON_SEC = sql<number | null>`case when ${calls.direction} = 'inbound' and ${calls.outcome} = 'missed' and ${calls.endedAt} >= ${calls.startedAt}
  then round(extract(epoch from ${calls.endedAt} - ${calls.startedAt}))::int end`;

export type WaitingFilters = Pick<CallFilters, "period" | "from" | "to" | "line">;

export type WaitStats = {
  answered: number;
  avgSec: number | null;
  medianSec: number | null;
  p90Sec: number | null;
  maxSec: number | null;
  within15: number;
  within30: number;
  within60: number;
};

function where(user: CurrentUser, scope: Scope, f: WaitingFilters, timeZone: string): SQL | undefined {
  const { start, end } = periodRange(f, timeZone);
  return and(filterWhereFrom(user, scope, { period: f.period, from: f.from, to: f.to, line: f.line, direction: "inbound" }, start, false, end));
}

const statsCols = (w: SQL) => ({
  answered: sql<number>`count(${w})`.mapWith(Number),
  avgSec: sql<number | null>`round(avg(${w}))`.mapWith((v) => (v === null ? null : Number(v))),
  medianSec: sql<number | null>`percentile_disc(0.5) within group (order by ${w})`.mapWith((v) => (v === null ? null : Number(v))),
  p90Sec: sql<number | null>`percentile_disc(0.9) within group (order by ${w})`.mapWith((v) => (v === null ? null : Number(v))),
  maxSec: sql<number | null>`max(${w})`.mapWith((v) => (v === null ? null : Number(v))),
  within15: sql<number>`count(*) filter (where ${w} <= 15)`.mapWith(Number),
  within30: sql<number>`count(*) filter (where ${w} <= 30)`.mapWith(Number),
  within60: sql<number>`count(*) filter (where ${w} <= 60)`.mapWith(Number),
});

const missedCols = {
  missed: sql<number>`count(*) filter (where ${calls.outcome} = 'missed')`.mapWith(Number),
  missedAvgSec: sql<number | null>`round(avg(${ABANDON_SEC}))`.mapWith((v) => (v === null ? null : Number(v))),
  missedMedianSec: sql<number | null>`percentile_disc(0.5) within group (order by ${ABANDON_SEC})`.mapWith((v) => (v === null ? null : Number(v))),
  voicemail: sql<number>`count(*) filter (where ${calls.outcome} = 'voicemail')`.mapWith(Number),
};

export async function waitingReport(user: CurrentUser, scope: Scope, f: WaitingFilters, timeZone: string) {
  const db = getDb();
  const w = where(user, scope, f, timeZone);
  const bandCase = sql.raw(
    `case ${WAIT_BANDS.filter((b) => b.max !== null)
      .map((b) => `when s <= ${b.max} then '${b.key}'`)
      .join(" ")} else '${WAIT_BANDS[WAIT_BANDS.length - 1].key}' end`,
  );

  const [[summary], bandRows, byLine, byStaff, byHour, longest] = await Promise.all([
    db.select({ ...statsCols(WAIT_SEC), ...missedCols }).from(calls).where(w),
    db.execute<{ band: string; answered: string; missed: string }>(sql`
      select ${bandCase} as band,
        count(*) filter (where kind = 'a') as answered,
        count(*) filter (where kind = 'm') as missed
      from (
        select ${WAIT_SEC} as s, 'a' as kind from ${calls} where ${w ?? sql`true`} and ${WAIT_SEC} is not null
        union all
        select ${ABANDON_SEC}, 'm' from ${calls} where ${w ?? sql`true`} and ${ABANDON_SEC} is not null
      ) x group by 1`),
    db
      .select({ name: calls.phoneLineName, ...statsCols(WAIT_SEC), ...missedCols })
      .from(calls)
      .where(w)
      .groupBy(calls.phoneLineName)
      .orderBy(sql`count(${WAIT_SEC}) desc`),
    db
      .select({ name: calls.xelionUserName, ...statsCols(WAIT_SEC) })
      .from(calls)
      .where(and(w, sql`${WAIT_SEC} is not null`))
      .groupBy(calls.xelionUserName)
      .orderBy(sql`count(${WAIT_SEC}) desc`),
    db
      .select({
        hour: sql<number>`extract(hour from ${calls.startedAt} at time zone ${timeZone})::int`.mapWith(Number),
        ...statsCols(WAIT_SEC),
        ...missedCols,
      })
      .from(calls)
      .where(w)
      .groupBy(sql`1`)
      .orderBy(sql`1`),
    db
      .select({
        id: calls.id,
        startedAt: calls.startedAt,
        fromNumber: calls.fromNumber,
        fromName: calls.fromName,
        waitSec: WAIT_SEC,
        direction: calls.direction,
        outcome: calls.outcome,
        answeredAt: calls.answeredAt,
        endedAt: calls.endedAt,
        durationSec: calls.durationSec,
        xelionUserName: calls.xelionUserName,
        phoneLineName: calls.phoneLineName,
      })
      .from(calls)
      .where(and(w, sql`${WAIT_SEC} is not null`))
      .orderBy(sql`${WAIT_SEC} desc`, sql`${calls.startedAt} desc`)
      .limit(20),
  ]);

  const bandMap = new Map(bandRows.rows.map((r) => [r.band, r]));
  const bands = WAIT_BANDS.map((b) => ({
    ...b,
    answered: Number(bandMap.get(b.key)?.answered ?? 0),
    missed: Number(bandMap.get(b.key)?.missed ?? 0),
  }));

  return { summary, bands, byLine, byStaff, byHour, longest: longest.map((r) => ({ ...r, waitSec: Number(r.waitSec) })) };
}

export type WaitingReport = Awaited<ReturnType<typeof waitingReport>>;

/**
 * The usual wait per location over the last 30 days, to compare one call with
 * (waiting time details). Limited to the calls the user may see.
 */
export async function waitBenchmarks(user: CurrentUser, scope: Scope, timeZone: string): Promise<WaitBenchmarks> {
  const { start } = periodRange({ period: "30d" }, timeZone);
  const w = filterWhereFrom(user, scope, { period: "30d", direction: "inbound" }, start, false);
  const rows = await getDb()
    .select({
      name: calls.phoneLineName,
      answered: sql<number>`count(${WAIT_SEC})`.mapWith(Number),
      medianSec: sql<number | null>`percentile_disc(0.5) within group (order by ${WAIT_SEC})`.mapWith((v) => (v === null ? null : Number(v))),
      avgSec: sql<number | null>`round(avg(${WAIT_SEC}))`.mapWith((v) => (v === null ? null : Number(v))),
      missedMedianSec: sql<number | null>`percentile_disc(0.5) within group (order by ${ABANDON_SEC})`.mapWith((v) => (v === null ? null : Number(v))),
    })
    .from(calls)
    .where(w)
    .groupBy(calls.phoneLineName);
  const out: WaitBenchmarks = {};
  for (const r of rows) if (r.name) out[r.name] = { answered: r.answered, medianSec: r.medianSec, avgSec: r.avgSec, missedMedianSec: r.missedMedianSec };
  return out;
}
