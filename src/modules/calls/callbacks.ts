import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { calls } from "@/db/schema";

/**
 * What happened after a missed incoming call: did the clinic ring the caller
 * back, did the caller ring again and get through, or has nobody been reached?
 *
 * Follow-up calls are the calls with the same customer number (incoming from
 * it, or outgoing to it) in the CALLBACK_WINDOW_DAYS after the miss. The thread
 * ends at the first answered one. Numbers are compared on their last 10 digits
 * (calls.customer_key, kept by the database), so
 * "+44 7700 900123" and "07700900123" are the same caller.
 */

export const CALLBACK_WINDOW_DAYS = 7;

export const CALLBACK_STATUSES = {
  called_back: "Called back",
  rang_again: "Caller got through",
  tried: "Callback not answered",
  none: "No callback",
} as const;
export type CallbackStatus = keyof typeof CALLBACK_STATUSES;

/**
 * Calls x that follow the missed call (start, caller key) with the same customer.
 * calls.customer_key is the customer's number (last 10 digits) kept by the
 * database, with an index on (customer_key, started_at).
 */
function followUps(start: SQL, key: SQL): SQL {
  return sql`x.customer_key = ${key}
    and length(${key}) >= 9
    and x.started_at > ${start}
    and x.started_at < ${start} + make_interval(days => ${CALLBACK_WINDOW_DAYS})`;
}

/**
 * For every missed incoming call from `start` on (null = all time), in one pass
 * over the calls: `reached` = direction of the first answered follow-up
 * ('outbound' = the clinic called back, 'inbound' = the caller got through),
 * or null; `tried` = the clinic rang the caller at least once. Missed calls
 * from withheld numbers are not in it (nothing can be linked to them).
 *
 * Follow-ups can only come after the miss, so calls before `start` are never
 * needed. The window runs newest-first so each frame only grows (cheap for min()).
 */
function callbackFacts(start: Date | null): SQL {
  return sql`(
    select id,
      case when next_answered < started_at + make_interval(days => ${CALLBACK_WINDOW_DAYS})
        then case when next_answered_out = next_answered then 'outbound' else 'inbound' end end as reached,
      coalesce(next_out < started_at + make_interval(days => ${CALLBACK_WINDOW_DAYS}), false) as tried
    from (
      select id, started_at, direction, outcome,
        min(started_at) filter (where outcome = 'answered') over w as next_answered,
        min(started_at) filter (where outcome = 'answered' and direction = 'outbound') over w as next_answered_out,
        min(started_at) filter (where direction = 'outbound') over w as next_out
      from (
        select id, started_at, direction, outcome, customer_key as k
        from calls
        ${start ? sql`where started_at >= ${start}` : sql``}
      ) t
      where length(k) >= 9
      window w as (partition by k order by started_at desc rows between unbounded preceding and 1 preceding)
    ) s
    where direction = 'inbound' and outcome = 'missed'
  )`;
}

/**
 * Filter for the Missed Calls list, on the outer `calls` row. Each missed call
 * is checked on its own through the (customer_key, started_at) index: a few
 * index reads per call, so the cost follows the number of missed calls in the
 * period, not the size of the calls table. Same rules as callbackFacts (a tie
 * between an answered callback and an answered incoming call counts as a callback).
 */
export function callbackWhere(status: CallbackStatus): SQL {
  const f = followUps(sql`${calls.startedAt}`, sql`${calls.customerKey}`);
  // 'outbound' sorts after 'inbound' in the enum, so desc puts the callback first on a tie.
  const firstReached = sql`(select x.direction from calls x where ${f} and x.outcome = 'answered' order by x.started_at, x.direction desc limit 1)`;
  const answered = sql`exists (select 1 from calls x where ${f} and x.outcome = 'answered')`;
  const clinicTried = sql`exists (select 1 from calls x where ${f} and x.direction = 'outbound')`;
  switch (status) {
    case "called_back":
      return sql`${firstReached} = 'outbound'`;
    case "rang_again":
      return sql`${firstReached} = 'inbound'`;
    case "tried":
      return sql`not ${answered} and ${clinicTried}`;
    case "none":
      return sql`not ${answered} and not ${clinicTried}`;
  }
}

/**
 * Missed Calls "Staff member" filter: missed calls whose follow-up was handled by
 * this staff member (Xelion user ref), the same person the "Handled by" column shows:
 * whoever took the first answered follow-up (called back, or answered when the
 * caller rang again), else whoever last tried to ring the caller back.
 */
export function followedUpByWhere(staffRef: string): SQL {
  const f = followUps(sql`${calls.startedAt}`, sql`${calls.customerKey}`);
  const answered = sql`exists (select 1 from calls x where ${f} and x.outcome = 'answered')`;
  const reachedBy = sql`(select x.xelion_user_ref from calls x where ${f} and x.outcome = 'answered' order by x.started_at, x.direction desc limit 1)`;
  const triedBy = sql`(select x.xelion_user_ref from calls x where ${f} and x.direction = 'outbound' and x.xelion_user_ref is not null order by x.started_at desc limit 1)`;
  return sql`(case when ${answered} then ${reachedBy} else ${triedBy} end) = ${staffRef}`;
}

/** Figures for the Missed Calls tiles, for the missed calls matching `where` (period starting at `start`). */
export async function missedCallbackStats(where: SQL | undefined, start: Date | null) {
  const callerKey = sql`${calls.customerKey}`;
  const { rows } = await getDb().execute(sql`
    select count(*)::int as missed,
      (count(distinct ${callerKey}) filter (where length(${callerKey}) >= 9))::int as callers,
      (count(*) filter (where f.reached = 'outbound'))::int as called_back,
      (count(*) filter (where f.reached = 'inbound'))::int as rang_again,
      (count(*) filter (where f.reached is null and f.tried))::int as tried,
      (count(*) filter (where f.id is null or (f.reached is null and not f.tried)))::int as none
    from ${calls}
    left join ${callbackFacts(start)} f on f.id = ${calls.id}
    ${where ? sql`where ${where}` : sql``}
  `);
  const r = rows[0] as Record<string, number>;
  return { missed: r.missed, callers: r.callers, calledBack: r.called_back, rangAgain: r.rang_again, tried: r.tried, none: r.none };
}

export type CallbackEntry = {
  id: string;
  startedAt: Date;
  direction: "inbound" | "outbound";
  outcome: "answered" | "missed" | "voicemail" | "outbound" | "unknown";
  durationSec: number | null;
  handledBy: string | null;
  line: string | null;
};

export type CallbackThread = {
  status: CallbackStatus;
  /** True when the caller's number was withheld, so no follow-up can be linked. */
  withheld: boolean;
  /** The missed call first, then the follow-ups up to and including the first answered one. */
  entries: CallbackEntry[];
};

const MAX_FOLLOW_UPS = 20;

/**
 * The follow-up calls for each missed call (by id). Reads at most
 * MAX_FOLLOW_UPS per missed call; the thread stops at the first answered call.
 */
export async function callbackThreads(missedIds: string[]): Promise<Map<string, CallbackThread>> {
  const out = new Map<string, CallbackThread>();
  if (missedIds.length === 0) return out;
  const key = sql`m.customer_key`;
  const { rows } = await getDb().execute(sql`
    select m.id as missed_id, m.started_at as m_started_at, m.direction as m_direction, m.outcome as m_outcome,
      m.duration_sec as m_duration_sec, m.xelion_user_name as m_handled_by, m.phone_line_name as m_line,
      length(${key}) < 9 as withheld,
      f.id, f.started_at, f.direction, f.outcome, f.duration_sec, f.xelion_user_name, f.phone_line_name
    from calls m
    left join lateral (
      select x.id, x.started_at, x.direction, x.outcome, x.duration_sec, x.xelion_user_name, x.phone_line_name
      from calls x
      where ${followUps(sql`m.started_at`, key)}
      order by x.started_at, x.direction desc
      limit ${MAX_FOLLOW_UPS}
    ) f on true
    where m.id in (${sql.join(missedIds.map((id) => sql`${id}`), sql`, `)})
    order by m.id, f.started_at, f.direction desc
  `);

  const date = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

  for (const r of rows as Record<string, unknown>[]) {
    const id = String(r.missed_id);
    let thread = out.get(id);
    if (!thread) {
      thread = {
        status: "none",
        withheld: Boolean(r.withheld),
        entries: [
          {
            id,
            startedAt: date(r.m_started_at),
            direction: r.m_direction as CallbackEntry["direction"],
            outcome: r.m_outcome as CallbackEntry["outcome"],
            durationSec: num(r.m_duration_sec),
            handledBy: str(r.m_handled_by),
            line: str(r.m_line),
          },
        ],
      };
      out.set(id, thread);
    }
    // Nothing more once someone was reached (rows come in time order).
    if (r.id === null || thread.status === "called_back" || thread.status === "rang_again") continue;
    const entry: CallbackEntry = {
      id: String(r.id),
      startedAt: date(r.started_at),
      direction: r.direction as CallbackEntry["direction"],
      outcome: r.outcome as CallbackEntry["outcome"],
      durationSec: num(r.duration_sec),
      handledBy: str(r.xelion_user_name),
      line: str(r.phone_line_name),
    };
    thread.entries.push(entry);
    if (entry.outcome === "answered") thread.status = entry.direction === "outbound" ? "called_back" : "rang_again";
    else if (entry.direction === "outbound") thread.status = "tried";
  }
  return out;
}
