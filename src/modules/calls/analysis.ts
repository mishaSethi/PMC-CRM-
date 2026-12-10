import "server-only";

import { sql } from "drizzle-orm";
import { cacheLife } from "next/cache";
import { getDb } from "@/db/client";
import { calls } from "@/db/schema";
import type { Scope } from "@/lib/rbac/permissions";
import { filterWhereFrom, type CallFilters } from "./service";

/**
 * Call analysis for the All Calls page, built only from real data:
 *   - calls imported from Xelion (result, line, staff member)
 *   - bookings imported from Semble
 *
 * A call counts as "booked" when it is an incoming call and Semble shows a
 * booking created for a patient with the caller's phone number within
 * BOOKING_WINDOW_DAYS after the call. Several calls from the same caller before
 * one booking all count as booked.
 */

export const BOOKING_WINDOW_DAYS = 7;

export type TimelineUnit = "hour" | "day" | "month";
/**
 * One period (hour, day or month) of calls. "missed" is incoming calls nobody
 * answered; the rest describe every call, incoming and outgoing.
 */
export type TimelinePoint = {
  key: string;
  calls: number;
  booked: number;
  missed: number;
  incoming: number;
  outgoing: number;
  /** Answered: incoming calls the clinic picked up, outgoing calls the patient picked up. */
  answered: number;
  /** Outgoing calls the patient did not pick up. */
  noPickup: number;
  voicemail: number;
  /** Calls Xelion gave no result for (most outgoing calls before it recorded one). */
  noResult: number;
};

export type CallAnalysis = {
  unit: TimelineUnit;
  kpi: {
    total: number;
    incoming: number;
    outgoing: number;
    answered: number;
    missed: number;
    voicemail: number;
    booked: number;
    /** Incoming calls by result, each call in exactly one group (for the donut). */
    bookedAnswered: number;
    answeredNotBooked: number;
    missedNotBooked: number;
    voicemailNotBooked: number;
    otherNotBooked: number;
    bookedNotAnswered: number;
    /** Every call (incoming and outgoing) by result, each call in exactly one group, booked first. */
    all: { booked: number; answered: number; notAnswered: number; voicemail: number; noResult: number };
    /** Average call-quality score (0–100) of the scored calls (AI coaching), null when none. */
    quality: number | null;
    qualityScored: number;
  };
  timeline: TimelinePoint[];
  lines: { name: string; calls: number; incoming: number; answered: number; missed: number; booked: number }[];
  staff: {
    ref: string;
    name: string | null;
    answered: number;
    outgoing: number;
    booked: number;
    /** Outgoing calls the patient did not pick up. (Missed incoming calls have no staff member in Xelion.) */
    noPickup: number;
    quality: number | null;
    qualityScored: number;
  }[];
};

/** Hours for a day or two, days up to about three months, months beyond that. */
export function timelineUnit(period: CallFilters["period"], start: Date | null = null, end: Date | null = null): TimelineUnit {
  if (period !== "custom") return period === "today" ? "hour" : period === "all" ? "month" : "day";
  if (!start) return "month";
  const days = ((end ?? new Date()).getTime() - start.getTime()) / 86400_000;
  return days <= 2 ? "hour" : days <= 92 ? "day" : "month";
}

/**
 * Everything the analysis shows, in one database round trip. Cached briefly
 * per user, scope, filters and time zone: new calls and bookings arrive only
 * every few minutes (the sync intervals).
 */
export async function getCallAnalysis(
  userId: string,
  scope: Scope,
  filters: Omit<CallFilters, "page">,
  start: Date | null,
  timeZone: string,
  /** End of a custom range (exclusive); null = up to now. */
  end: Date | null = null,
): Promise<CallAnalysis> {
  "use cache";
  // Short-lived so the pages' 30-second auto-refresh shows newly imported calls.
  cacheLife({ stale: 30, revalidate: 15, expire: 60 });

  const unit = timelineUnit(filters.period, start, end);
  const where = filterWhereFrom({ id: userId }, scope, filters, start, true, end) ?? sql`true`;
  const window = `${BOOKING_WINDOW_DAYS} days`;
  const step = `1 ${unit}`;

  const { rows } = await getDb().execute(sql`
    with f as materialized (
      select ${calls.id} as id, ${calls.startedAt} as started_at, ${calls.direction} as direction, ${calls.outcome} as outcome,
             ${calls.phoneLineName} as line, ${calls.xelionUserRef} as user_ref, ${calls.xelionUserName} as user_name,
             -- caller number in the same form as Semble's phone_search: national digits without the leading 0
             regexp_replace(regexp_replace(coalesce(${calls.fromNumber}, ''), '\\D', '', 'g'), '^(44|0+)', '') as phone,
             -- call-quality score from AI coaching (null when not scored)
             (select k.quality_score from call_coaching k where k.call_id = ${calls.id} and k.status = 'completed') as quality
      from ${calls}
      where ${where}
    ),
    -- Only bookings created from the start of the period can follow a call in it.
    bw as (
      select patient_semble_id, semble_created_at
      from semble_bookings
      where semble_created_at >= coalesce(${start}::timestamptz, (select min(started_at) from f), now())
    ),
    pp as (
      select unnest(string_to_array(p.phone_search, ' ')) as phone, bw.semble_created_at
      from bw join semble_patients p on p.semble_id = bw.patient_semble_id
    ),
    booked as (
      select distinct f.id
      from f join pp on pp.phone = f.phone
      where f.direction = 'inbound' and length(f.phone) >= 9
        and pp.semble_created_at >= f.started_at and pp.semble_created_at < f.started_at + ${window}::interval
    ),
    x as materialized (
      select f.*, (b.id is not null) as booked from f left join booked b on b.id = f.id
    ),
    buckets as (
      select generate_series(
        date_trunc(${unit}, coalesce(${start}::timestamptz, (select min(started_at) from x)) at time zone ${timeZone}),
        date_trunc(${unit}, coalesce(${end}::timestamptz - interval '1 millisecond', now()) at time zone ${timeZone}),
        ${step}::interval
      ) as bucket
    ),
    per_bucket as (
      select date_trunc(${unit}, started_at at time zone ${timeZone}) as bucket,
             count(*) as calls,
             count(*) filter (where booked) as booked,
             count(*) filter (where direction = 'inbound' and outcome = 'missed') as missed,
             count(*) filter (where direction = 'inbound') as incoming,
             count(*) filter (where direction = 'outbound') as outgoing,
             count(*) filter (where outcome = 'answered') as answered,
             count(*) filter (where direction = 'outbound' and outcome = 'missed') as no_pickup,
             count(*) filter (where outcome = 'voicemail') as voicemail,
             count(*) filter (where outcome not in ('answered', 'missed', 'voicemail')) as no_result
      from x group by 1
    )
    select json_build_object(
      'kpi', (
        select json_build_object(
          'total', count(*),
          'incoming', count(*) filter (where direction = 'inbound'),
          'outgoing', count(*) filter (where direction = 'outbound'),
          'answered', count(*) filter (where direction = 'inbound' and outcome = 'answered'),
          'missed', count(*) filter (where direction = 'inbound' and outcome = 'missed'),
          'voicemail', count(*) filter (where direction = 'inbound' and outcome = 'voicemail'),
          'booked', count(*) filter (where booked),
          'bookedAnswered', count(*) filter (where booked and outcome = 'answered'),
          'bookedNotAnswered', count(*) filter (where booked and outcome <> 'answered'),
          'answeredNotBooked', count(*) filter (where direction = 'inbound' and not booked and outcome = 'answered'),
          'missedNotBooked', count(*) filter (where direction = 'inbound' and not booked and outcome = 'missed'),
          'voicemailNotBooked', count(*) filter (where direction = 'inbound' and not booked and outcome = 'voicemail'),
          'otherNotBooked', count(*) filter (where direction = 'inbound' and not booked and outcome not in ('answered', 'missed', 'voicemail')),
          'all', json_build_object(
            'booked', count(*) filter (where booked),
            'answered', count(*) filter (where not booked and outcome = 'answered'),
            'notAnswered', count(*) filter (where not booked and outcome = 'missed'),
            'voicemail', count(*) filter (where not booked and outcome = 'voicemail'),
            'noResult', count(*) filter (where not booked and outcome not in ('answered', 'missed', 'voicemail'))
          ),
          'quality', round(avg(quality)),
          'qualityScored', count(quality)
        ) from x
      ),
      'timeline', (
        select coalesce(json_agg(json_build_object(
          'key', to_char(b.bucket, 'YYYY-MM-DD"T"HH24:MI'),
          'calls', coalesce(p.calls, 0), 'booked', coalesce(p.booked, 0), 'missed', coalesce(p.missed, 0),
          'incoming', coalesce(p.incoming, 0), 'outgoing', coalesce(p.outgoing, 0), 'answered', coalesce(p.answered, 0),
          'noPickup', coalesce(p.no_pickup, 0), 'voicemail', coalesce(p.voicemail, 0), 'noResult', coalesce(p.no_result, 0)
        ) order by b.bucket), '[]'::json)
        from buckets b left join per_bucket p on p.bucket = b.bucket
      ),
      'lines', (
        select coalesce(json_agg(t order by t.calls desc, t.name), '[]'::json) from (
          select line as name, count(*) as calls,
                 count(*) filter (where direction = 'inbound') as incoming,
                 count(*) filter (where direction = 'inbound' and outcome = 'answered') as answered,
                 count(*) filter (where direction = 'inbound' and outcome = 'missed') as missed,
                 count(*) filter (where booked) as booked
          from x where line is not null group by line
        ) t
      ),
      'staff', (
        select coalesce(json_agg(t order by t.answered + t.outgoing desc, t.name), '[]'::json) from (
          select user_ref as ref, max(user_name) as name,
                 count(*) filter (where direction = 'inbound' and outcome = 'answered') as answered,
                 count(*) filter (where direction = 'outbound') as outgoing,
                 count(*) filter (where booked and outcome = 'answered') as booked,
                 count(*) filter (where direction = 'outbound' and outcome = 'missed') as "noPickup",
                 round(avg(quality)) as quality,
                 count(quality) as "qualityScored"
          from x where user_ref is not null group by user_ref
        ) t
      )
    ) as data
  `);

  const data = rows[0]?.data as Omit<CallAnalysis, "unit">;
  return { unit, ...data };
}
