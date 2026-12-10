import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import type { CurrentUser } from "@/lib/auth/dal";

/** Only the user id is needed to limit calls to what the user may see. */
type UserRef = Pick<CurrentUser, "id">;
import type { Scope } from "@/lib/rbac/permissions";
import { missedCallbackStats } from "@/modules/calls/callbacks";
import { scopeWhere } from "@/modules/calls/service";

/**
 * Dashboard figures, all computed from the calls imported from Xelion and
 * limited to the calls the user may see. Buckets follow the clinic's time zone.
 */

export const RANGES = {
  day: { label: "Daily", unit: "day", buckets: 30, description: "Last 30 days" },
  week: { label: "Weekly", unit: "week", buckets: 12, description: "Last 12 weeks" },
  month: { label: "Monthly", unit: "month", buckets: 12, description: "Last 12 months" },
} as const;
export type Range = keyof typeof RANGES;

export function parseRange(v: string | string[] | undefined): Range {
  const s = Array.isArray(v) ? v[0] : v;
  return s === "week" || s === "month" ? s : "day";
}

/** Start of the first bucket (clinic time), as a timestamptz SQL expression. */
function rangeStart(range: Range, tz: string): SQL {
  const r = RANGES[range];
  const back = `${r.buckets - 1} ${r.unit}s`;
  return sql`((date_trunc(${r.unit}, now() at time zone ${tz}) - ${back}::interval) at time zone ${tz})`;
}

function scopeSql(user: UserRef, scope: Scope): SQL {
  return scopeWhere(user, scope) ?? sql`true`;
}

const int = (v: unknown) => Number(v ?? 0);

export async function getSummary(user: UserRef, scope: Scope, range: Range, tz: string) {
  const { rows } = await getDb().execute(sql`
    select
      count(*) as total,
      count(*) filter (where direction = 'inbound') as incoming,
      count(*) filter (where direction = 'outbound') as outgoing,
      count(*) filter (where direction = 'inbound' and outcome = 'answered') as answered,
      count(*) filter (where direction = 'inbound' and outcome = 'missed') as missed,
      count(*) filter (where direction = 'inbound' and outcome = 'voicemail') as voicemail,
      count(*) filter (where recording_available) as with_recording,
      -- Distinct callers counted by grouping in their own query (a hash, not a sort of every
      -- number as count(distinct) does): about 2x faster over a year of calls. The inner
      -- "calls" is the subquery's own table, so the period and scope apply to it.
      (select count(*) from (
        select from_number from calls
        where direction = 'inbound' and from_number is not null and started_at >= ${rangeStart(range, tz)} and ${scopeSql(user, scope)}
        group by from_number
      ) u) as unique_callers,
      -- calls followed by a confirmed Semble booking (matched by the worker, see call_booking_matches)
      -- (a join, not exists() per call: ~3x faster over a year of calls; at most one match per call)
      count(m.call_id) as booked,
      count(*) filter (where started_at >= date_trunc('day', now() at time zone ${tz}) at time zone ${tz}) as today
    from calls
    left join call_booking_matches m on m.call_id = calls.id
    where started_at >= ${rangeStart(range, tz)} and ${scopeSql(user, scope)}
  `);
  const r = rows[0] ?? {};
  return {
    total: int(r.total),
    incoming: int(r.incoming),
    outgoing: int(r.outgoing),
    answered: int(r.answered),
    missed: int(r.missed),
    voicemail: int(r.voicemail),
    withRecording: int(r.with_recording),
    uniqueCallers: int(r.unique_callers),
    booked: int(r.booked),
    today: int(r.today),
  };
}

export type ActivityPoint = { key: string; answered: number; missed: number; voicemail: number; outgoing: number };

/** Incoming calls per bucket split by result, plus outgoing; empty buckets are included as zero. */
export async function getActivity(user: UserRef, scope: Scope, range: Range, tz: string): Promise<ActivityPoint[]> {
  const r = RANGES[range];
  const { rows } = await getDb().execute(sql`
    with b as (
      select generate_series(
        date_trunc(${r.unit}, now() at time zone ${tz}) - ${`${r.buckets - 1} ${r.unit}s`}::interval,
        date_trunc(${r.unit}, now() at time zone ${tz}),
        ${`1 ${r.unit}`}::interval
      ) as bucket
    ), c as (
      select
        date_trunc(${r.unit}, started_at at time zone ${tz}) as bucket,
        count(*) filter (where direction = 'inbound' and outcome = 'answered') as answered,
        count(*) filter (where direction = 'inbound' and outcome = 'missed') as missed,
        count(*) filter (where direction = 'inbound' and outcome = 'voicemail') as voicemail,
        count(*) filter (where direction = 'outbound') as outgoing
      from calls
      where started_at >= ${rangeStart(range, tz)} and ${scopeSql(user, scope)}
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

export async function getByLocation(user: UserRef, scope: Scope, range: Range, tz: string) {
  const { rows } = await getDb().execute(sql`
    select phone_line_name as name,
           count(*) filter (where direction = 'inbound') as incoming,
           count(*) filter (where direction = 'inbound' and outcome = 'missed') as missed
    from calls
    where started_at >= ${rangeStart(range, tz)} and ${scopeSql(user, scope)} and phone_line_name is not null
    group by 1 order by 2 desc
  `);
  return rows.map((row) => ({ name: String(row.name), incoming: int(row.incoming), missed: int(row.missed) }));
}

export async function getTopStaff(user: UserRef, scope: Scope, range: Range, tz: string) {
  const { rows } = await getDb().execute(sql`
    select max(xelion_user_name) as name, xelion_user_ref as ref,
           count(*) filter (where direction = 'inbound' and outcome = 'answered') as answered,
           count(*) filter (where direction = 'outbound') as outgoing
    from calls
    where started_at >= ${rangeStart(range, tz)} and ${scopeSql(user, scope)} and xelion_user_ref is not null
    group by xelion_user_ref order by count(*) desc limit 8
  `);
  return rows.map((row) => ({
    ref: String(row.ref),
    name: row.name ? String(row.name) : null,
    answered: int(row.answered),
    outgoing: int(row.outgoing),
  }));
}

export async function getRecentMissed(user: UserRef, scope: Scope) {
  const { rows } = await getDb().execute(sql`
    select id, started_at, from_number, phone_line_name
    from calls
    where direction = 'inbound' and outcome = 'missed' and ${scopeSql(user, scope)}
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
 * Priority opportunities: missed incoming calls in the period whose caller has not
 * been reached yet (no answered callback and the caller has not got through since).
 * Same rules as the Missed Calls tiles ("Callback not answered" + "No callback").
 */
export async function getMissedOpportunities(user: UserRef, scope: Scope, range: Range, tz: string) {
  const { rows } = await getDb().execute(sql`select ${rangeStart(range, tz)} as start`);
  const start = new Date(rows[0]!.start as string | Date);
  const where = sql`direction = 'inbound' and outcome = 'missed' and started_at >= ${start} and ${scopeSql(user, scope)}`;
  const s = await missedCallbackStats(where, start);
  return { notReached: s.tried + s.none, tried: s.tried, missed: s.missed };
}

/** The Priority Missed Opportunities page's window (its default "Last 30 days"). */
export const PRIORITY_OPPORTUNITY_DAYS = 30;

/**
 * Priority missed opportunities: answered calls with no confirmed Semble booking
 * that the AI scores 70+. Same rules and window as the Priority Missed
 * Opportunities page, so the dashboard card and that page show the same number.
 */
export async function getPriorityOpportunities(user: UserRef, scope: Scope) {
  const { rows } = await getDb().execute(sql`
    select count(*)::int as n
    from call_analyses a
    join calls on calls.id = a.call_id
    left join call_booking_matches m on m.call_id = calls.id
    where a.status = 'completed' and calls.outcome = 'answered' and m.call_id is null
      and a.opportunity_score between 70 and 100
      and calls.started_at >= now() - make_interval(days => ${PRIORITY_OPPORTUNITY_DAYS})
      and ${scopeSql(user, scope)}`);
  return int(rows[0]?.n);
}

/**
 * Everything the dashboard shows, read fresh from the database on every visit
 * (not cached), so it always matches the Leads and All Calls pages.
 */
export async function getDashboardFigures(userId: string, scope: Scope, range: Range, tz: string) {
  const user = { id: userId };
  const [summary, activity, locations, staff, missed, priority] = await Promise.all([
    getSummary(user, scope, range, tz),
    getActivity(user, scope, range, tz),
    getByLocation(user, scope, range, tz),
    getTopStaff(user, scope, range, tz),
    getRecentMissed(user, scope),
    getPriorityOpportunities(user, scope),
  ]);
  return { summary, activity, locations, staff, missed, priority };
}
