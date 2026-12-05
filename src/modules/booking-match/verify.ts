import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";

/**
 * Automatic booking verification: marks a call as "Confirmed Booking" when the
 * CRM's read-only copy of Semble shows a confirmed booking that followed it.
 * Nothing is read from or written to Semble here – only local tables.
 *
 * A call (incoming or outgoing) is matched when ALL of these hold:
 *   - the customer's number (incoming: the caller; outgoing: the number we
 *     dialled) has at least 9 national digits, and is not one of the clinic's
 *     own numbers;
 *   - exactly that number is on 1–MAX_PATIENTS_PER_NUMBER Semble patients
 *     (a number shared by more patients is too ambiguous to trust);
 *   - one of those patients has a Semble booking with status "confirmed" that
 *     is not deleted/cancelled, created at or after the call started and
 *     within BOOKING_WINDOW_DAYS of it. Bookings made before the call do not
 *     count, so calls about an existing appointment are not marked.
 * Calls that no longer qualify (e.g. the booking was cancelled) lose their mark,
 * so their status goes back to blank. One row per call, never duplicated.
 */

export const BOOKING_WINDOW_DAYS = 7;
export const MAX_PATIENTS_PER_NUMBER = 3;

/** National digits without +44 / leading zeros – the same form as Semble's phone_search. */
const normalise = (col: ReturnType<typeof sql>) => sql`regexp_replace(regexp_replace(coalesce(${col}, ''), '\\D', '', 'g'), '^(44|0+)', '')`;

export type VerifyResult = { checkedCalls: number; matched: number; added: number; removed: number; durationMs: number };

/**
 * Re-checks calls started on or after `since` (all calls when null) and brings
 * their booking status up to date in one transaction.
 */
export async function verifyCallBookings(since: Date | null = null): Promise<VerifyResult> {
  const started = Date.now();
  const window = `${BOOKING_WINDOW_DAYS} days`;
  const customer = normalise(sql`case when c.direction = 'inbound' then c.from_number else c.to_number end`);
  const clinicSideRaw = sql`case when c.direction = 'inbound' then c.to_number else c.from_number end`;

  const result = await getDb().transaction(async (tx) => {
    const { rows } = await tx.execute(sql`
      with cand as materialized (
        select c.id as call_id, c.started_at, ${customer} as phone
        from calls c
        where c.direction in ('inbound', 'outbound')
          and (${since}::timestamptz is null or c.started_at >= ${since}::timestamptz)
      ),
      -- The clinic's own numbers (the number patients ring, the caller ID we show) are never a patient.
      -- (Distinct raw numbers first, so the regex runs on a handful of values, not on every call.)
      clinic as (
        select distinct ${normalise(sql`n`)} as phone
        from (select distinct ${clinicSideRaw} as n from calls c where c.direction in ('inbound', 'outbound')) s
      ),
      wanted as (
        select distinct phone from cand
        where length(phone) >= 9 and phone not in (select phone from clinic where phone <> '')
      ),
      -- Semble patients per number, keeping only numbers on a few patients.
      -- (A hash join: wanted can hold tens of thousands of numbers on a full check.)
      pm as (
        select ph as phone, array_agg(p.semble_id) as patients
        from semble_patients p, unnest(string_to_array(p.phone_search, ' ')) as ph
        where ph in (select phone from wanted)
        group by ph
        having count(*) between 1 and ${MAX_PATIENTS_PER_NUMBER}
      ),
      found as (
        select distinct on (cand.call_id)
               cand.call_id, b.semble_id as booking_id, b.patient_semble_id, cand.phone,
               b.semble_created_at, b.starts_at
        from cand
        join pm on pm.phone = cand.phone
        join semble_bookings b on b.patient_semble_id = any (pm.patients)
        where b.status = 'confirmed' and not b.deleted
          and b.semble_created_at >= cand.started_at
          and b.semble_created_at < cand.started_at + ${window}::interval
        -- The first booking made after the call.
        order by cand.call_id, b.semble_created_at, b.semble_id
      ),
      upserted as (
        insert into call_booking_matches as m (call_id, booking_semble_id, patient_semble_id, matched_phone, booking_created_at, booking_starts_at)
        select call_id, booking_id, patient_semble_id, phone, semble_created_at, starts_at from found
        on conflict (call_id) do update set
          booking_semble_id = excluded.booking_semble_id,
          patient_semble_id = excluded.patient_semble_id,
          matched_phone = excluded.matched_phone,
          booking_created_at = excluded.booking_created_at,
          booking_starts_at = excluded.booking_starts_at,
          verified_at = now()
        returning (xmax = 0) as inserted
      ),
      removed as (
        delete from call_booking_matches m
        where m.call_id in (select call_id from cand)
          and m.call_id not in (select call_id from found)
        returning 1
      )
      select
        (select count(*) from cand)::int as checked,
        (select count(*) from upserted)::int as matched,
        (select count(*) from upserted where inserted)::int as added,
        (select count(*) from removed)::int as removed
    `);
    return rows[0] as { checked: number; matched: number; added: number; removed: number };
  });

  return { checkedCalls: result.checked, matched: result.matched, added: result.added, removed: result.removed, durationMs: Date.now() - started };
}
