import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import type { CurrentUser } from "@/lib/auth/dal";
import type { Scope } from "@/lib/rbac/permissions";
import { OPPORTUNITY_LEVELS } from "@/modules/analysis/contract";
import { missedCallbackStats } from "@/modules/calls/callbacks";
import { filterWhereFrom, type CallFilters } from "@/modules/calls/service";

/**
 * Dashboard figures that the call analysis (modules/calls/analysis) does not
 * already give. Everything follows the same filters as the rest of the
 * dashboard (date range, direction, line, result, recording, booking source,
 * search) and is limited to the calls the user may see, so every figure on the
 * page describes the same calls. Buckets follow the clinic's time zone.
 */

/** Only the user id is needed to limit calls to what the user may see. */
type UserRef = Pick<CurrentUser, "id">;
type Filters = Omit<CallFilters, "page">;

/** Bar chart grouping: days for up to about two months, weeks up to a year, months beyond that. */
export type ChartUnit = "day" | "week" | "month";
export function chartUnit(start: Date | null, end: Date | null, now = new Date()): ChartUnit {
  if (!start) return "month";
  const days = ((end ?? now).getTime() - start.getTime()) / 86400_000;
  return days <= 62 ? "day" : days <= 366 ? "week" : "month";
}

const int = (v: unknown) => Number(v ?? 0);

/** Figures the call analysis does not have: calls today, distinct callers, recordings and confirmed bookings. */
async function getSummary(where: SQL, tz: string) {
  const { rows } = await getDb().execute(sql`
    select
      count(*) filter (where recording_available) as with_recording,
      -- Distinct callers counted by grouping in their own query (a hash, not a sort of every
      -- number as count(distinct) does): about 2x faster over a year of calls. The inner
      -- "calls" is the subquery's own table, so the filters apply to it.
      (select count(*) from (
        select from_number from calls
        where direction = 'inbound' and from_number is not null and ${where}
        group by from_number
      ) u) as unique_callers,
      -- calls followed by a confirmed Semble booking (matched by the worker, see call_booking_matches)
      -- (a join, not exists() per call: ~3x faster over a year of calls; at most one match per call)
      count(m.call_id) as confirmed,
      count(*) filter (where started_at >= date_trunc('day', now() at time zone ${tz}) at time zone ${tz}) as today
    from calls
    left join call_booking_matches m on m.call_id = calls.id
    where ${where}
  `);
  const r = rows[0] ?? {};
  return {
    withRecording: int(r.with_recording),
    uniqueCallers: int(r.unique_callers),
    confirmed: int(r.confirmed),
    today: int(r.today),
  };
}

export type ActivityPoint = { key: string; answered: number; missed: number; voicemail: number; outgoing: number };

/** Incoming calls per bucket split by result, plus outgoing; empty buckets are included as zero. */
async function getActivity(where: SQL, start: Date | null, end: Date | null, unit: ChartUnit, tz: string): Promise<ActivityPoint[]> {
  // Buckets from the start of the period (all time: the first call) to its end or now, whichever is earlier.
  const { rows } = await getDb().execute(sql`
    with b as (
      select generate_series(
        date_trunc(${unit}, coalesce(${start}::timestamptz, (select min(started_at) from calls where ${where}), now()) at time zone ${tz}),
        date_trunc(${unit}, least(coalesce(${end}::timestamptz - interval '1 millisecond', now()), now()) at time zone ${tz}),
        ${`1 ${unit}`}::interval
      ) as bucket
    ), c as (
      select
        date_trunc(${unit}, started_at at time zone ${tz}) as bucket,
        count(*) filter (where direction = 'inbound' and outcome = 'answered') as answered,
        count(*) filter (where direction = 'inbound' and outcome = 'missed') as missed,
        count(*) filter (where direction = 'inbound' and outcome = 'voicemail') as voicemail,
        count(*) filter (where direction = 'outbound') as outgoing
      from calls
      where ${where}
      group by 1
    )
    select to_char(b.bucket, 'YYYY-MM-DD') as key,
           coalesce(c.answered, 0) as answered, coalesce(c.missed, 0) as missed,
           coalesce(c.voicemail, 0) as voicemail, coalesce(c.outgoing, 0) as outgoing
    from b left join c on c.bucket = b.bucket
    order by b.bucket
  `);
  return rows.map((row) => ({
    key: String(row.key),
    answered: int(row.answered),
    missed: int(row.missed),
    voicemail: int(row.voicemail),
    outgoing: int(row.outgoing),
  }));
}

/** The newest missed incoming calls matching the filters. */
async function getRecentMissed(where: SQL) {
  const { rows } = await getDb().execute(sql`
    select id, started_at, from_number, phone_line_name
    from calls
    where direction = 'inbound' and outcome = 'missed' and ${where}
    order by started_at desc limit 6
  `);
  return rows.map((row) => ({
    id: String(row.id),
    startedAt: new Date(row.started_at as string | Date),
    fromNumber: row.from_number ? String(row.from_number) : null,
    line: row.phone_line_name ? String(row.phone_line_name) : null,
  }));
}

/**
 * AI call analysis (Grok): how many calls matching the filters were analysed,
 * and the missed opportunities among them – answered calls with no confirmed
 * Semble booking that the AI scores 1+, by priority level (OPPORTUNITY_LEVELS:
 * Priority 70+, Medium 40–69, Low 1–39). Same rules as the Missed Opportunities
 * page, so for the same dates the figures match its filters.
 */
async function getAiFigures(where: SQL) {
  const L = OPPORTUNITY_LEVELS;
  const opp = sql`calls.outcome = 'answered' and m.call_id is null`;
  const { rows } = await getDb().execute(sql`
    select count(*)::int as analysed,
           count(*) filter (where ${opp} and a.opportunity_score between ${L.priority.min} and ${L.priority.max})::int as priority,
           count(*) filter (where ${opp} and a.opportunity_score between ${L.medium.min} and ${L.medium.max})::int as medium,
           count(*) filter (where ${opp} and a.opportunity_score between ${L.low.min} and ${L.low.max})::int as low
    from call_analyses a
    join calls on calls.id = a.call_id
    left join call_booking_matches m on m.call_id = calls.id
    where a.status = 'completed' and ${where}`);
  const priority = int(rows[0]?.priority);
  const medium = int(rows[0]?.medium);
  const low = int(rows[0]?.low);
  return { analysed: int(rows[0]?.analysed), opportunities: { total: priority + medium + low, priority, medium, low } };
}

/**
 * Everything the dashboard adds to the call analysis, read fresh from the
 * database on every visit (not cached), for the calls matching the filters.
 */
export async function getDashboardFigures(user: UserRef, scope: Scope, f: Filters, start: Date | null, end: Date | null, tz: string) {
  const where = filterWhereFrom(user, scope, f, start, true, end) ?? sql`true`;
  // What happened after the missed calls: the Missed Calls page's figures for the same filters.
  const missedWhere = filterWhereFrom(user, scope, { ...f, outcome: "missed", direction: "inbound", callback: undefined, tile: undefined }, start, true, end);
  const unit = chartUnit(start, end);
  const [summary, activity, missed, ai, callbacks] = await Promise.all([
    getSummary(where, tz),
    getActivity(where, start, end, unit, tz),
    getRecentMissed(where),
    getAiFigures(where),
    missedCallbackStats(missedWhere, start),
  ]);
  return { summary, activity, unit, missed, ai, callbacks };
}
