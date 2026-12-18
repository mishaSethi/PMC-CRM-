import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { addDays, startOfDayIn, todayIn } from "@/lib/dates";
import { NOT_BOOKED_REASONS, OPPORTUNITY_LEVELS } from "@/modules/analysis/contract";
import {
  ALL,
  API_TIME_ZONE as TZ,
  bucketOf,
  CLINIC_LINES,
  CLINICS,
  clinicsFor,
  DAY_NAMES,
  fillAttribution,
  fillDaily,
  fillHourly,
  type ApiQuery,
  type AttributionRow,
  type DailyRow,
  type HourlyRow,
  type KeywordKind,
  type ReasonBucket,
} from "./contract";

/**
 * Read-only queries behind /api/analytics/*. Every figure comes from the CRM's
 * own tables, with the same rules as the CRM pages:
 *   calls daily / hourly  – calls + call_booking_matches (the Dashboard's "booked")
 *   keywords             – service_mentions / competitor_mentions (Keywords pages)
 *   opportunities        – call_analyses minus call_booking_matches (Opportunities page)
 * The organisation-wide figures (no user scope), split by clinic phone line.
 * Only counts and names of services / clinics leave here: never caller numbers,
 * names, transcripts or staff details.
 */

/** UK-midnight bounds: [start of `from`, start of the day after `to`). */
function bounds(q: ApiQuery): { start: Date; end: Date } {
  return { start: startOfDayIn(q.from, TZ), end: startOfDayIn(addDays(q.to, 1), TZ) };
}

/** The clinic a phone line reports as, or null for lines that count only in "All". */
function clinicOf(line: SQL): SQL {
  const whens = Object.entries(CLINIC_LINES).map(([name, clinic]) => sql`when ${line} = ${name} then ${clinic}::text`);
  return sql`(case ${sql.join(whens, sql` `)} else null end)`;
}

/** "All" for the grand-total row of a grouping set, else the clinic. */
const clinicLabel = sql`(case when grouping(clinic) = 1 then ${ALL}::text else clinic end)`;
const n = (v: unknown) => Number(v ?? 0);

/* ------------------------------------------------------------ calls daily */

export async function dailyCalls(q: ApiQuery): Promise<DailyRow[]> {
  const { start, end } = bounds(q);
  const { rows } = await getDb().execute(sql`
    with b as (
      select (c.started_at at time zone ${TZ})::date as day,
        ${clinicOf(sql`c.phone_line_name`)} as clinic,
        c.direction, c.outcome, (m.call_id is not null) as booked
      from calls c
      left join call_booking_matches m on m.call_id = c.id
      where c.started_at >= ${start} and c.started_at < ${end}
    )
    select to_char(day, 'YYYY-MM-DD') as day, ${clinicLabel} as clinic,
      count(*)::int as total,
      count(*) filter (where direction = 'inbound')::int as incoming,
      count(*) filter (where direction = 'outbound')::int as outgoing,
      count(*) filter (where outcome = 'answered')::int as answered,
      count(*) filter (where outcome = 'missed' and direction = 'inbound')::int as missed,
      count(*) filter (where outcome = 'missed' and direction = 'outbound')::int as no_pickup,
      count(*) filter (where outcome = 'voicemail')::int as voicemail,
      count(*) filter (where outcome in ('unknown', 'outbound'))::int as no_result,
      count(*) filter (where booked)::int as booked
    from b
    group by grouping sets ((day, clinic), (day))
    having grouping(clinic) = 1 or clinic is not null
  `);
  const found = (rows as Record<string, unknown>[]).map((r) => ({
    day: String(r.day),
    clinic: String(r.clinic),
    total: n(r.total),
    incoming: n(r.incoming),
    outgoing: n(r.outgoing),
    answered: n(r.answered),
    missed: n(r.missed),
    noPickup: n(r.no_pickup),
    voicemail: n(r.voicemail),
    noResult: n(r.no_result),
    booked: n(r.booked),
  }));
  return fillDaily(q, found);
}

/* ----------------------------------------------------------- calls hourly */

/** Incoming calls by UK weekday and hour, summed over the range. */
export async function hourlyCalls(q: ApiQuery): Promise<HourlyRow[]> {
  const { start, end } = bounds(q);
  const { rows } = await getDb().execute(sql`
    with b as (
      select extract(dow from c.started_at at time zone ${TZ})::int as dow,
        extract(hour from c.started_at at time zone ${TZ})::int as hour,
        ${clinicOf(sql`c.phone_line_name`)} as clinic,
        c.outcome, (m.call_id is not null) as booked
      from calls c
      left join call_booking_matches m on m.call_id = c.id
      where c.direction = 'inbound' and c.started_at >= ${start} and c.started_at < ${end}
    )
    select dow, hour, ${clinicLabel} as clinic,
      count(*)::int as incoming,
      count(*) filter (where outcome = 'answered')::int as answered,
      count(*) filter (where outcome = 'missed')::int as missed,
      count(*) filter (where outcome = 'voicemail')::int as voicemail,
      count(*) filter (where booked)::int as booked
    from b
    group by grouping sets ((clinic, dow, hour), (dow, hour))
    having grouping(clinic) = 1 or clinic is not null
  `);
  const found = (rows as Record<string, unknown>[]).map((r) => ({
    clinic: String(r.clinic),
    dayOfWeek: n(r.dow),
    dayName: DAY_NAMES[n(r.dow)]!,
    hour: n(r.hour),
    incoming: n(r.incoming),
    answered: n(r.answered),
    missed: n(r.missed),
    voicemail: n(r.voicemail),
    booked: n(r.booked),
  }));
  return fillHourly(q, found);
}

/* --------------------------------------------------------------- keywords */

export type KeywordRow = { kind: KeywordKind; term: string; category: string | null; mentions: number; clinic: string };

const clinicRank = (c: string) => (c === ALL ? -1 : CLINICS.indexOf(c));

/**
 * Calls that mentioned each service (offered / not offered) or competitor clinic,
 * by call date. A term counts once per call, as on the Keywords pages; other
 * organisations named (GP, workplace, other) are left out as on the CRM page.
 */
export async function keywordCounts(q: ApiQuery, kind: KeywordKind | null): Promise<{ rows: KeywordRow[]; callsChecked: number; callsWaiting: number }> {
  const { start, end } = bounds(q);
  const db = getDb();
  const wantServices = kind !== "competitor";
  const wantCompetitors = kind === null || kind === "competitor";
  const inRange = sql`c.started_at >= ${start} and c.started_at < ${end}`;

  const [services, competitors, coverage] = await Promise.all([
    wantServices
      ? db.execute(sql`
          with m as (
            select sm.kind, sm.name_key, sm.service_id, sm.name, ${clinicOf(sql`c.phone_line_name`)} as clinic
            from service_mentions sm
            join calls c on c.id = sm.call_id
            where sm.call_started_at >= ${start} and sm.call_started_at < ${end}
              ${kind ? sql`and sm.kind = ${kind === "unoffered" ? "not_offered" : "offered"}` : sql``}
          )
          select m.kind, coalesce(s.name, max(m.name)) as term, p.name as category, ${clinicLabel} as clinic, count(*)::int as mentions
          from m
          left join services s on s.id = m.service_id
          left join services p on p.id = s.parent_id
          group by grouping sets ((m.kind, m.name_key, m.service_id, s.name, p.name, clinic), (m.kind, m.name_key, m.service_id, s.name, p.name))
          having grouping(clinic) = 1 or clinic is not null
        `)
      : Promise.resolve({ rows: [] }),
    wantCompetitors
      ? db.execute(sql`
          with m as (
            select co.id, co.name, ${clinicOf(sql`c.phone_line_name`)} as clinic
            from competitor_mentions cm
            join competitors co on co.id = cm.competitor_id
            join calls c on c.id = cm.call_id
            where cm.kind = 'competitor' and cm.call_started_at >= ${start} and cm.call_started_at < ${end}
          )
          select m.name as term, ${clinicLabel} as clinic, count(*)::int as mentions
          from m
          group by grouping sets ((m.id, m.name, clinic), (m.id, m.name))
          having grouping(clinic) = 1 or clinic is not null
        `)
      : Promise.resolve({ rows: [] }),
    db.execute(sql`
      select
        (select count(*)::int from service_scans sc join calls c on c.id = sc.call_id where sc.status = 'completed' and ${inRange}) as checked,
        (select count(*)::int from call_transcripts t join calls c on c.id = t.call_id left join service_scans sc on sc.call_id = t.call_id
          where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0 and sc.call_id is null and ${inRange}) as waiting
    `),
  ]);

  const wanted = new Set(clinicsFor(q));
  const rows: KeywordRow[] = [
    ...(services.rows as Record<string, unknown>[]).map((r) => ({
      kind: (r.kind === "not_offered" ? "unoffered" : "offered") as KeywordKind,
      term: String(r.term),
      category: r.category === null || r.category === undefined ? null : String(r.category),
      mentions: n(r.mentions),
      clinic: String(r.clinic),
    })),
    ...(competitors.rows as Record<string, unknown>[]).map((r) => ({
      kind: "competitor" as KeywordKind,
      term: String(r.term),
      category: null,
      mentions: n(r.mentions),
      clinic: String(r.clinic),
    })),
  ]
    .filter((r) => wanted.has(r.clinic))
    .sort((a, b) => clinicRank(a.clinic) - clinicRank(b.clinic) || b.mentions - a.mentions || a.term.localeCompare(b.term));

  const cov = coverage.rows[0] as Record<string, unknown>;
  return { rows, callsChecked: n(cov.checked), callsWaiting: n(cov.waiting) };
}

/* ------------------------------------------------------------ attribution */

/**
 * Incoming calls, bookings and Semble list price per UK day and clinic line. The
 * booking link is call_booking_matches (as on Semble → Booking check). A booking
 * matched to several calls counts once, on its first call, so prices are never
 * added twice. Lead source is "unknown" for every call: the CRM stores none yet.
 */
export async function attribution(q: ApiQuery): Promise<AttributionRow[]> {
  const { start, end } = bounds(q);
  const { rows } = await getDb().execute(sql`
    with matched as (
      select m.call_id, b.appointment_price as price, coalesce(b.billed, false) as billed,
        row_number() over (partition by m.booking_semble_id order by c.started_at, c.id) = 1 as first_call
      from call_booking_matches m
      join calls c on c.id = m.call_id and c.direction = 'inbound'
      left join semble_bookings b on b.semble_id = m.booking_semble_id
    ), x as (
      select (c.started_at at time zone ${TZ})::date as day,
        ${clinicOf(sql`c.phone_line_name`)} as clinic,
        c.outcome, (f.call_id is not null) as booked, coalesce(f.first_call, false) as first_call, f.price, f.billed
      from calls c
      left join matched f on f.call_id = c.id
      where c.direction = 'inbound' and c.started_at >= ${start} and c.started_at < ${end}
    )
    select to_char(day, 'YYYY-MM-DD') as day, ${clinicLabel} as clinic,
      count(*)::int as incoming,
      count(*) filter (where outcome = 'answered')::int as answered,
      count(*) filter (where outcome = 'missed')::int as missed,
      count(*) filter (where outcome = 'voicemail')::int as voicemail,
      count(*) filter (where booked)::int as booked,
      count(*) filter (where first_call)::int as bookings,
      count(*) filter (where first_call and billed)::int as billed_bookings,
      coalesce(sum(price) filter (where first_call), 0)::float8 as list_price
    from x
    group by grouping sets ((day, clinic), (day))
    having grouping(clinic) = 1 or clinic is not null
  `);
  const found = (rows as Record<string, unknown>[]).map((r) => ({
    day: String(r.day),
    clinic: String(r.clinic),
    leadSource: "unknown" as const,
    incoming: n(r.incoming),
    answered: n(r.answered),
    missed: n(r.missed),
    voicemail: n(r.voicemail),
    booked: n(r.booked),
    bookings: n(r.bookings),
    billedBookings: n(r.billed_bookings),
    bookedListPriceGbp: Math.round(n(r.list_price) * 100) / 100,
    invoicedRevenueGbp: null,
  }));
  return fillAttribution(q, found);
}

/* ---------------------------------------------------------- opportunities */

export type OpportunityTotals = { clinic: string; total: number; priority: number; medium: number; low: number };
export type OpportunityReason = { reason: string; label: string; count: number; bucket: ReasonBucket; clinic: string };

/**
 * The Opportunities page's figures for the range: answered calls the AI analysed
 * that were not followed by a confirmed booking. Totals count those scored 1–100
 * by priority band; reasons count every not-booked reason the AI gave on those
 * calls (all scores, as the page's "why calls don't book" breakdown).
 */
export async function opportunities(q: ApiQuery): Promise<{ totals: OpportunityTotals[]; reasons: OpportunityReason[]; analysedFrom: string | null }> {
  const { start, end } = bounds(q);
  const L = OPPORTUNITY_LEVELS;
  const db = getDb();
  const base = sql`
    from call_analyses a
    join calls c on c.id = a.call_id
    left join call_booking_matches m on m.call_id = c.id
    where a.status = 'completed' and c.outcome = 'answered' and m.call_id is null
      and c.started_at >= ${start} and c.started_at < ${end}`;

  const [totals, reasons, first] = await Promise.all([
    db.execute(sql`
      with b as (select a.opportunity_score as score, ${clinicOf(sql`c.phone_line_name`)} as clinic ${base})
      select ${clinicLabel} as clinic,
        count(*) filter (where score between ${L.priority.min} and ${L.priority.max})::int as priority,
        count(*) filter (where score between ${L.medium.min} and ${L.medium.max})::int as medium,
        count(*) filter (where score between ${L.low.min} and ${L.low.max})::int as low
      from b
      group by grouping sets ((clinic), ())
      having grouping(clinic) = 1 or clinic is not null
    `),
    db.execute(sql`
      with b as (
        select r->>'category' as reason, ${clinicOf(sql`c.phone_line_name`)} as clinic
        from call_analyses a
        join calls c on c.id = a.call_id
        left join call_booking_matches m on m.call_id = c.id,
        jsonb_array_elements(coalesce(a.result->'notBookedReasons', '[]'::jsonb)) r
        where a.status = 'completed' and c.outcome = 'answered' and m.call_id is null
          and c.started_at >= ${start} and c.started_at < ${end}
      )
      select reason, ${clinicLabel} as clinic, count(*)::int as n
      from b
      where reason is not null
      group by grouping sets ((reason, clinic), (reason))
      having grouping(clinic) = 1 or clinic is not null
    `),
    db.execute(sql`select min(c.started_at) as first from call_analyses a join calls c on c.id = a.call_id where a.status = 'completed'`),
  ]);

  const wanted = new Set(clinicsFor(q));
  const byClinic = new Map(
    (totals.rows as Record<string, unknown>[]).map((r) => {
      const priority = n(r.priority);
      const medium = n(r.medium);
      const low = n(r.low);
      return [String(r.clinic), { clinic: String(r.clinic), total: priority + medium + low, priority, medium, low }];
    }),
  );
  const labels = NOT_BOOKED_REASONS as Record<string, string>;
  const firstAt = (first.rows[0] as Record<string, unknown> | undefined)?.first;
  return {
    totals: clinicsFor(q).map((clinic) => byClinic.get(clinic) ?? { clinic, total: 0, priority: 0, medium: 0, low: 0 }),
    reasons: (reasons.rows as Record<string, unknown>[])
      .map((r) => ({ reason: String(r.reason), label: labels[String(r.reason)] ?? String(r.reason), count: n(r.n), bucket: bucketOf(String(r.reason)), clinic: String(r.clinic) }))
      .filter((r) => wanted.has(r.clinic))
      .sort((a, b) => clinicRank(a.clinic) - clinicRank(b.clinic) || b.count - a.count),
    analysedFrom: firstAt ? todayIn(TZ, new Date(String(firstAt))) : null,
  };
}
