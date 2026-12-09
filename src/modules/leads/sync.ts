import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { appSettings, leadActivities, leadCalls, leads } from "@/db/schema";

/**
 * Lead automation (run by the CRM worker every minute; also safe to run by
 * hand). Only reads the CRM's own tables – nothing is written to Xelion or
 * Semble.
 *
 *  1. Every missed incoming call (from the start date in settings) creates a
 *     lead, or joins the caller's open lead. One open lead per number.
 *  2. Open leads move forward automatically (never backwards, and only to
 *     Won once a member of staff has set the stage by hand):
 *       New → Attempted   the clinic rang the number back, no answer
 *       → Contacted       the clinic reached the caller (call-back answered,
 *                         or the caller rang again and was answered)
 *       → Won             a confirmed Semble booking followed (booking check)
 *  3. Name, date of birth and email come from Semble when exactly one Semble
 *     patient has the number; otherwise from the AI analysis of their calls,
 *     or the name in the phone system.
 */

/** Last 10 digits of a number column – the same expression as the calls_*_tail_idx indexes. */
const tail = (col: string) => sql.raw(`right(regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'), 10)`);
/** Calls with the lead's number (either direction), for a lead row aliased "l". */
const callOfLead = (alias: string) =>
  sql.raw(
    `((${alias}.direction = 'inbound' and right(regexp_replace(coalesce(${alias}.from_number, ''), '[^0-9]', '', 'g'), 10) = l.phone_tail)` +
      ` or (${alias}.direction = 'outbound' and right(regexp_replace(coalesce(${alias}.to_number, ''), '[^0-9]', '', 'g'), 10) = l.phone_tail))`,
  );

export type LeadSyncResult = { created: number; joined: number; won: number; contacted: number; attempted: number; detailsUpdated: number };

async function setting<T>(key: string, fallback: T): Promise<T> {
  const [row] = await getDb().select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key));
  return (row?.value as T | undefined) ?? fallback;
}

async function activity(leadId: string, kind: string, text: string, callId?: string | null) {
  await getDb().insert(leadActivities).values({ leadId, kind, text, callId: callId ?? null });
}

/** A phone-system name worth showing (not a number, not a clinic line). */
const personName = (name: string | null) => (name && !/^[+\d\s()-]+$/.test(name) && name.length <= 80 ? name : null);

const fmt = (d: Date | null, timeZone: string) =>
  d ? new Date(d).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

export async function syncLeads(): Promise<LeadSyncResult> {
  const db = getDb();
  const from = await setting<string>("leads.auto_create_from", "2026-12-01");
  const timeZone = await setting<string>("general.timezone", "Europe/London");
  const r: LeadSyncResult = { created: 0, joined: 0, won: 0, contacted: 0, attempted: 0, detailsUpdated: 0 };

  // Won first, so a missed call after a booking starts a new lead.
  r.won += await markWon(timeZone);

  // ---------------------------------------------------------------- 1. missed calls → leads
  const { rows: missed } = await db.execute(sql`
    with clinic as (
      select distinct ${tail("n")} as tail
      from (select distinct to_number as n from calls where direction = 'inbound'
            union select distinct from_number from calls where direction = 'outbound') s
    )
    select c.id, c.started_at, c.from_number, c.from_name, c.phone_line_name, ${tail("c.from_number")} as tail
    from calls c
    left join lead_calls lc on lc.call_id = c.id
    where c.direction = 'inbound' and c.outcome in ('missed', 'voicemail')
      and c.started_at >= ${from}::date and lc.call_id is null
      and length(${tail("c.from_number")}) = 10
      and ${tail("c.from_number")} not in (select tail from clinic where tail <> '')
    order by c.started_at
    limit 2000
  `);

  for (const c of missed as { id: string; started_at: Date; from_number: string; from_name: string | null; phone_line_name: string | null; tail: string }[]) {
    const startedAt = new Date(c.started_at);
    const [open] = await db
      .select({ id: leads.id, lastCallAt: leads.lastCallAt })
      .from(leads)
      .where(and(eq(leads.phoneTail, c.tail), sql`${leads.stage} not in ('won', 'lost')`));
    if (open) {
      // A booking between the lead's calls and this one means the earlier lead is won: close it first.
      const closed = await markWon(timeZone, open.id, startedAt);
      if (!closed) {
        await db.insert(leadCalls).values({ callId: c.id, leadId: open.id }).onConflictDoNothing();
        await db
          .update(leads)
          .set({
            lastCallAt: sql`greatest(${leads.lastCallAt}, ${startedAt})`,
            lastMissedAt: sql`greatest(coalesce(${leads.lastMissedAt}, ${startedAt}), ${startedAt})`,
            missedCount: sql`${leads.missedCount} + 1`,
          })
          .where(eq(leads.id, open.id));
        await activity(open.id, "call", `Missed call again (${fmt(startedAt, timeZone)}${c.phone_line_name ? `, ${c.phone_line_name}` : ""})`, c.id);
        r.joined++;
        continue;
      }
      r.won++;
    }
    const [lead] = await db
      .insert(leads)
      .values({
        phone: c.from_number,
        phoneTail: c.tail,
        name: personName(c.from_name),
        detailsSource: personName(c.from_name) ? "xelion" : null,
        source: "missed_call",
        locationInterest: c.phone_line_name,
        firstCallAt: startedAt,
        lastCallAt: startedAt,
        lastMissedAt: startedAt,
        missedCount: 1,
      })
      .returning({ id: leads.id });
    await db.insert(leadCalls).values({ callId: c.id, leadId: lead!.id }).onConflictDoNothing();
    await activity(lead!.id, "created", `Lead created from a missed call (${fmt(startedAt, timeZone)}${c.phone_line_name ? `, ${c.phone_line_name}` : ""})`, c.id);
    r.created++;
  }

  // ---------------------------------------------------------------- 2. stages
  r.won += await markWon(timeZone);

  // Contacted: an answered call with the number after the lead started (call-back or the caller rang again).
  const { rows: reached } = await db.execute(sql`
    select distinct on (l.id) l.id, c.id as call_id, c.started_at, c.direction, c.xelion_user_name
    from leads l
    join calls c on ${callOfLead("c")} and c.started_at > l.first_call_at and c.outcome = 'answered'
    where l.stage in ('new', 'attempted') and not l.stage_set_manually
    order by l.id, c.started_at
  `);
  for (const x of reached as { id: string; call_id: string; started_at: Date; direction: string; xelion_user_name: string | null }[]) {
    await db.update(leads).set({ stage: "contacted", contactedAt: new Date(x.started_at), stageChangedAt: new Date() }).where(eq(leads.id, x.id));
    await activity(
      x.id,
      "stage",
      x.direction === "outbound"
        ? `Called back and reached${x.xelion_user_name ? ` by ${x.xelion_user_name}` : ""} (${fmt(x.started_at, timeZone)}) → Contacted`
        : `Caller rang again and was answered${x.xelion_user_name ? ` by ${x.xelion_user_name}` : ""} (${fmt(x.started_at, timeZone)}) → Contacted`,
      x.call_id,
    );
    r.contacted++;
  }

  // Attempted: the clinic rang back but did not get through.
  const { rows: tried } = await db.execute(sql`
    select distinct on (l.id) l.id, c.id as call_id, c.started_at, c.xelion_user_name
    from leads l
    join calls c on ${callOfLead("c")} and c.direction = 'outbound' and c.started_at > l.first_call_at
    where l.stage = 'new' and not l.stage_set_manually
    order by l.id, c.started_at
  `);
  for (const x of tried as { id: string; call_id: string; started_at: Date; xelion_user_name: string | null }[]) {
    await db.update(leads).set({ stage: "attempted", stageChangedAt: new Date() }).where(eq(leads.id, x.id));
    await activity(x.id, "stage", `Call-back attempted${x.xelion_user_name ? ` by ${x.xelion_user_name}` : ""}, no answer (${fmt(x.started_at, timeZone)}) → Attempted`, x.call_id);
    r.attempted++;
  }

  // ---------------------------------------------------------------- 3. details
  r.detailsUpdated += await fillFromSemble();
  r.detailsUpdated += await fillFromAnalysis();
  return r;
}

/**
 * Marks open leads as Won when a confirmed Semble booking followed one of their
 * calls (from the booking check). With `leadId`/`before`, only that lead and
 * only bookings made before `before`. Returns how many leads were won.
 */
async function markWon(timeZone: string, leadId?: string, before?: Date): Promise<number> {
  const db = getDb();
  // A booking counts when it matches one of the lead's calls by phone number (call_booking_matches), or –
  // once the lead is linked to a Semble patient – when that Patient ID has a booking made within 7 days
  // after the lead's calls (the caller may have booked from another number or online).
  const { rows } = await db.execute(sql`
    select distinct on (x.id) x.* from (
      select l.id, m.call_id, m.booking_semble_id, m.patient_semble_id, m.booking_created_at, m.booking_starts_at,
        b.appointment_title, b.location_name
      from leads l
      join calls c on ${callOfLead("c")} and c.started_at >= l.first_call_at - interval '1 minute'
      join call_booking_matches m on m.call_id = c.id
      left join semble_bookings b on b.semble_id = m.booking_semble_id
      where l.stage not in ('won', 'lost')
        ${leadId ? sql`and l.id = ${leadId}` : sql``}
        ${before ? sql`and m.booking_created_at <= ${before}` : sql``}
      union all
      select l.id, null::uuid, b.semble_id, b.patient_semble_id, b.semble_created_at, b.starts_at, b.appointment_title, b.location_name
      from leads l
      join semble_bookings b on b.patient_semble_id = l.patient_semble_id
      where l.stage not in ('won', 'lost') and l.patient_semble_id is not null
        and not b.deleted and coalesce(b.status, 'confirmed') = 'confirmed'
        and b.semble_created_at >= l.first_call_at - interval '1 minute'
        and b.semble_created_at <= l.last_call_at + interval '7 days'
        ${leadId ? sql`and l.id = ${leadId}` : sql``}
        ${before ? sql`and b.semble_created_at <= ${before}` : sql``}
    ) x
    order by x.id, x.booking_created_at
  `);
  for (const w of rows as {
    id: string;
    call_id: string;
    booking_semble_id: string;
    patient_semble_id: string | null;
    booking_created_at: Date | null;
    booking_starts_at: Date | null;
    appointment_title: string | null;
    location_name: string | null;
  }[]) {
    await db
      .update(leads)
      .set({
        stage: "won",
        bookedService: w.appointment_title,
        bookedLocation: w.location_name,
        bookedFor: w.booking_starts_at ? new Date(w.booking_starts_at) : null,
        bookingSembleId: w.booking_semble_id,
        patientSembleId: w.patient_semble_id,
        closedAt: w.booking_created_at ? new Date(w.booking_created_at) : new Date(),
        stageChangedAt: new Date(),
      })
      .where(eq(leads.id, w.id));
    await activity(
      w.id,
      "booking",
      `Booked in Semble${w.appointment_title ? `: ${w.appointment_title}` : ""}${w.location_name ? ` at ${w.location_name}` : ""}${w.booking_starts_at ? ` on ${fmt(w.booking_starts_at, timeZone)}` : ""} → Won`,
      w.call_id,
    );
  }
  return rows.length;
}

/** Name, date of birth and email from Semble when exactly one Semble patient has the lead's number. */
async function fillFromSemble(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    with wanted as (
      select id, phone_tail from leads
      where coalesce(details_source, '') not in ('semble', 'manual') and stage <> 'lost'
    ),
    pm as (
      select w.id, array_agg(p.semble_id) as ids
      from wanted w
      join semble_patients p on w.phone_tail = any (string_to_array(p.phone_search, ' ')) and not p.archived
      group by w.id
      having count(*) = 1
    )
    update leads l set
      name = coalesce(p.full_name, l.name), dob = coalesce(p.dob, l.dob), email = coalesce(p.email, l.email),
      patient_semble_id = p.semble_id, details_source = 'semble', updated_at = now()
    from pm join semble_patients p on p.semble_id = pm.ids[1]
    where l.id = pm.id
    returning l.id
  `);
  for (const x of rows as { id: string }[]) await activity(x.id, "details", "Name and date of birth confirmed from Semble (matched on phone number)");
  return rows.length;
}

/** Latest AI analysis of the lead's calls: interest, score, summary – and name/DOB when Semble has none. */
async function fillFromAnalysis(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    with latest as (
      select distinct on (l.id) l.id, a.result, a.opportunity_score, a.summary, a.service_requested, a.location_requested, a.completed_at
      from leads l
      join calls c on ${callOfLead("c")} and c.started_at >= l.first_call_at - interval '30 days'
      join call_analyses a on a.call_id = c.id and a.status = 'completed'
      where l.stage not in ('lost')
      order by l.id, c.started_at desc
    )
    update leads l set
      service_interest = coalesce(x.service_requested, l.service_interest),
      location_interest = coalesce(x.location_requested, l.location_interest),
      opportunity_score = x.opportunity_score,
      ai_summary = coalesce(x.result->'opportunity'->>'summary', x.summary),
      next_action = x.result->'opportunity'->>'recommendedAction',
      name = case when coalesce(l.details_source, '') in ('', 'xelion', 'ai') then coalesce(x.result->'patient'->>'name', l.name) else l.name end,
      dob = case when coalesce(l.details_source, '') in ('', 'xelion', 'ai') then coalesce((x.result->'patient'->>'dateOfBirth')::date, l.dob) else l.dob end,
      email = case when coalesce(l.details_source, '') in ('', 'xelion', 'ai') then coalesce(x.result->'patient'->>'email', l.email) else l.email end,
      details_source = case when coalesce(l.details_source, '') in ('', 'xelion') and x.result->'patient'->>'name' is not null then 'ai' else l.details_source end,
      updated_at = now()
    from latest x
    where l.id = x.id
      and (l.ai_summary is distinct from coalesce(x.result->'opportunity'->>'summary', x.summary) or l.opportunity_score is distinct from x.opportunity_score)
    returning l.id
  `);
  return rows.length;
}
