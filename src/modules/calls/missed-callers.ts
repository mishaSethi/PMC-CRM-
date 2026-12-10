import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { calls } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/dal";
import type { Scope } from "@/lib/rbac/permissions";
import { callRowsFor, filterWhere, PAGE_SIZE, scopeWhere, type CallFilters, type CallRow } from "./service";

/**
 * Missed Calls list, one row per caller: repeated missed calls from the same
 * number (calls.customer_key, its last 10 digits) are grouped, newest first.
 * Withheld or too-short numbers cannot be told apart, so each stays a row of
 * its own. Groups are worked out when the page loads, so a new missed call from
 * a number already listed raises that row's count instead of adding a row.
 */

/** Numbers shorter than this are not grouped (same rule as the callback matching). */
const MIN_KEY = 9;

/** Groups by the caller's number; calls without a usable number each form their own group. */
const groupKey = sql`case when length(coalesce(${calls.customerKey}, '')) >= ${MIN_KEY} then ${calls.customerKey} else ${calls.id}::text end`;

export type MissedAttempt = { id: string; at: string; line: string | null; waitSec: number | null };

export type MissedGroup = {
  /** The caller's number key (last 10 digits), or null when the number is withheld or too short. */
  callerKey: string | null;
  /** Missed calls from this number in the current filters. */
  count: number;
  firstAt: Date;
  /** Every missed call from this number in the filters, newest first (the row shows the newest). */
  attempts: MissedAttempt[];
};

export async function listMissedCallers(user: CurrentUser, scope: Scope, f: CallFilters, timeZone: string) {
  const where = filterWhere(user, scope, f, timeZone) ?? sql`true`;
  const size = f.size ?? PAGE_SIZE;
  const db = getDb();
  const [page, totals] = await Promise.all([
    db.execute(sql`
      with m as (
        select ${calls.id} as id, ${calls.startedAt} as started_at, ${groupKey} as g
        from ${calls} where ${where}
      ),
      p as (
        select g, count(*)::int as n, min(started_at) as first_at, max(started_at) as last_at,
               (array_agg(id order by started_at desc, id desc))[1] as latest_id
        from m group by g
        order by last_at desc, latest_id desc
        limit ${size} offset ${(f.page - 1) * size}
      )
      select p.g, p.n, p.first_at, p.latest_id,
        (select json_agg(json_build_object(
                  'id', c.id, 'at', c.started_at, 'line', c.phone_line_name,
                  'waitSec', round(extract(epoch from c.ended_at - c.started_at))
                ) order by c.started_at desc, c.id desc)
           from m join ${calls} c on c.id = m.id where m.g = p.g) as attempts
      from p order by p.last_at desc, p.latest_id desc
    `),
    db.execute(sql`select count(distinct ${groupKey})::int as callers, count(*)::int as calls from ${calls} where ${where}`),
  ]);

  const groups = new Map<string, MissedGroup>();
  for (const r of page.rows) {
    const key = String(r.g);
    groups.set(String(r.latest_id), {
      callerKey: key === String(r.latest_id) ? null : key,
      count: Number(r.n),
      firstAt: new Date(String(r.first_at)),
      attempts: (r.attempts as MissedAttempt[] | null) ?? [],
    });
  }
  const rows: CallRow[] = await callRowsFor([...groups.keys()]);
  const t = totals.rows[0] ?? {};
  return { rows, total: Number(t.callers ?? 0), missedCalls: Number(t.calls ?? 0), groups };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The caller history popup is opened with one of the caller's calls (?caller=<call id>),
 * so the phone number never appears in the URL. Returns that call's number key,
 * only if the user may see the call.
 */
export async function callerKeyForCall(user: CurrentUser, scope: Scope, v: string | string[] | undefined): Promise<string | undefined> {
  const id = Array.isArray(v) ? v[0] : v;
  if (!id || !UUID.test(id)) return undefined;
  const [row] = await getDb()
    .select({ key: calls.customerKey })
    .from(calls)
    .where(and(eq(calls.id, id), scopeWhere(user, scope)))
    .limit(1);
  return row?.key && row.key.length >= MIN_KEY ? row.key : undefined;
}

/** Every call with this number the user may see (newest first, at most `limit`), for the caller history popup. */
export async function callerHistory(user: CurrentUser, scope: Scope, callerKey: string, limit = 200) {
  const db = getDb();
  const mine = and(eq(calls.customerKey, callerKey), scopeWhere(user, scope));
  const [list, [stats]] = await Promise.all([
    db
      .select({
        id: calls.id,
        startedAt: calls.startedAt,
        endedAt: calls.endedAt,
        direction: calls.direction,
        outcome: calls.outcome,
        fromNumber: calls.fromNumber,
        fromName: calls.fromName,
        toNumber: calls.toNumber,
        durationSec: calls.durationSec,
        xelionUserName: calls.xelionUserName,
        phoneLineName: calls.phoneLineName,
      })
      .from(calls)
      .where(mine)
      .orderBy(desc(calls.startedAt), desc(calls.id))
      .limit(limit),
    db
      .select({
        total: sql<number>`count(*)`.mapWith(Number),
        missed: sql<number>`count(*) filter (where ${calls.direction} = 'inbound' and ${calls.outcome} = 'missed')`.mapWith(Number),
        answered: sql<number>`count(*) filter (where ${calls.direction} = 'inbound' and ${calls.outcome} = 'answered')`.mapWith(Number),
        outgoing: sql<number>`count(*) filter (where ${calls.direction} = 'outbound')`.mapWith(Number),
      })
      .from(calls)
      .where(mine),
  ]);
  return { calls: list, stats: stats! };
}
