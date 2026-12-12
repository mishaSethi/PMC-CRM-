import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import type { SemblePhone } from "@/db/schema";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { normalisePhone } from "@/lib/dial";
import { callsScope, clinicNumberKeys, customerPhoneKey, scopeWhere } from "@/modules/calls/service";
import { leadScopeWhere, leadsScopeFor, stageLabel } from "@/modules/leads/service";
import { OPPORTUNITY_MAX_SCORE, OPPORTUNITY_MIN_SCORE } from "@/modules/analysis/contract";

/**
 * Patient profile: everything the CRM holds about one person, in one place.
 *
 * A profile is identified by the Semble Patient ID when the person is a Semble
 * patient, otherwise by their phone number. Clicking a number opens the Semble
 * profile when exactly one Semble patient has that number (see
 * profileHrefFor), so one person never gets two profiles. Calls, leads and
 * mentions are linked by the number's last 10 digits (calls.customer_key /
 * leads.phone_tail, kept by the database), the same link the rest of the CRM
 * uses. Nothing is filled in or guessed: a section with no data says so.
 *
 * Read-only. Each section follows the user's own access: Semble data needs
 * semble.read; calls (and everything found in them) follow calls.read
 * (own / team / all); leads follow leads.read; services and competitors need
 * keywords.read.
 */

export const PROFILE_PATH = "/patients/profile";

const tail = (key: string) => key.slice(-10);
const inList = (col: SQL, values: string[]) => sql`${col} in (${sql.join(values.map((v) => sql`${v}`), sql`, `)})`;
const nameSql = sql`coalesce(nullif(p.full_name, ''), nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), 'Unnamed patient')`;

// ------------------------------------------------------------------ which profile a number opens

/** Semble patients whose record has this number (national digits, as in semble_patients.phone_search). */
async function sembleIdsForKey(key: string): Promise<{ id: string; name: string }[]> {
  const { rows } = await getDb().execute(sql`
    select p.semble_id as id, ${nameSql} as name
    from semble_patients p
    where string_to_array(p.phone_search, ' ') @> array[${key}]
    order by p.archived, p.last_name, p.first_name, p.semble_id
    limit 20`);
  return rows as { id: string; name: string }[];
}

/**
 * Where clicking a phone number goes. Null for numbers that are not a person's
 * (the clinic's own lines, or not a phone number). A Semble patient's own
 * profile when exactly one Semble patient has the number (and the user may see
 * Semble data); otherwise the number's profile, through a search code so the
 * number is not in the URL.
 */
export async function profileTargetFor(user: CurrentUser, raw: string): Promise<{ sembleId: string } | { phone: string } | null> {
  const number = normalisePhone(raw);
  const key = customerPhoneKey(number ?? raw);
  if (!key) return null;
  if ((await clinicNumberKeys()).includes(key)) return null;
  if (can(user, "semble.read")) {
    const found = await sembleIdsForKey(key);
    if (found.length === 1) return { sembleId: found[0]!.id };
  }
  return { phone: number ?? raw };
}

// ------------------------------------------------------------------ the profile

export type ProfilePatient = {
  sembleId: string;
  title: string | null;
  fullName: string;
  dob: string | null;
  gender: string | null;
  email: string | null;
  phones: SemblePhone[];
  address: string | null;
  status: string | null;
  archived: boolean;
  deceased: boolean;
  sembleCreatedAt: Date | null;
  lastSyncedAt: Date;
};

export type ProfileBooking = {
  id: string;
  startsAt: Date;
  endsAt: Date | null;
  title: string | null;
  durationMin: number | null;
  price: number | null;
  doctor: string | null;
  location: string | null;
  status: string | null;
  deleted: boolean;
  cancellationReason: string | null;
  reference: string | null;
  bookedAt: Date | null;
  onlineBookingPaymentStatus: string | null;
  cancellationNoticeHours: number | null;
};

export type ProfileCall = {
  id: string;
  startedAt: Date;
  direction: "inbound" | "outbound";
  outcome: string;
  durationSec: number | null;
  number: string | null;
  handledBy: string | null;
  line: string | null;
  transcribed: boolean;
  booked: boolean;
  /** AI analysis of the transcript, when there is one. */
  ai: {
    summary: string | null;
    score: number | null;
    intent: string | null;
    service: string | null;
    reason: string | null;
    sentiment: string | null;
    nextAction: string | null;
    followUpNeeded: boolean;
    nameSaid: string | null;
    dobSaid: string | null;
    emailSaid: string | null;
  } | null;
};

export type ProfileLead = {
  id: string;
  stage: string;
  stageLabel: string;
  source: string;
  name: string | null;
  serviceInterest: string | null;
  score: number | null;
  summary: string | null;
  nextAction: string | null;
  firstCallAt: Date;
  lastCallAt: Date;
  missedCount: number;
  owner: string | null;
};

export type ProfileMention = { name: string; kind: string; calls: number; lastAt: Date; context: string | null };

export type PatientProfile = {
  /** When the profile was read (the figures are as of this time). */
  asOf: Date;
  /** "semble": a Semble patient; "number": a phone number with no single Semble patient. */
  kind: "semble" | "number";
  patient: ProfilePatient | null;
  /** The phone numbers the profile covers, as dialable numbers. */
  numbers: string[];
  /** Other Semble patients with one of these numbers (e.g. a family number): calls on it may be theirs. */
  sharedWith: { id: string; name: string }[];
  /** What the user may see. */
  access: { semble: boolean; calls: boolean; leads: boolean; keywords: boolean };
  bookings: ProfileBooking[];
  calls: ProfileCall[];
  callsTotal: number;
  leads: ProfileLead[];
  services: ProfileMention[];
  competitors: ProfileMention[];
};

const CALL_LIMIT = 300;
const BOOKING_LIMIT = 300;

/** The profile for a Semble patient (by Semble Patient ID) or a phone number. Null when there is nothing to show (unknown patient, clinic line, bad number). */
export async function getPatientProfile(user: CurrentUser, by: { sembleId: string } | { phone: string }): Promise<PatientProfile | null> {
  const db = getDb();
  const access = {
    semble: can(user, "semble.read"),
    calls: callsScope(user) !== null,
    leads: leadsScopeFor(user) !== null,
    keywords: can(user, "keywords.read") && callsScope(user) !== null,
  };

  // Who, and which numbers.
  let patient: ProfilePatient | null = null;
  let keys: string[];
  let numbers: string[];
  if ("sembleId" in by) {
    if (!access.semble || !/^[A-Za-z0-9_-]{1,64}$/.test(by.sembleId)) return null;
    const { rows } = await db.execute(sql`select * from semble_patients where semble_id = ${by.sembleId}`);
    const p = rows[0] as Record<string, unknown> | undefined;
    if (!p) return null;
    const phones = (p.phones as SemblePhone[]) ?? [];
    patient = {
      sembleId: String(p.semble_id),
      title: (p.title as string) ?? null,
      fullName: [p.full_name, [p.first_name, p.last_name].filter(Boolean).join(" ")].map((v) => (typeof v === "string" ? v.trim() : "")).find(Boolean) || "Unnamed patient",
      dob: (p.dob as string) ?? null,
      gender: (p.gender as string) ?? null,
      email: (p.email as string) ?? null,
      phones,
      address: [p.address_line, p.city, p.postcode, p.country].filter((v) => typeof v === "string" && v.trim()).join(", ") || null,
      status: (p.status as string) ?? null,
      archived: Boolean(p.archived),
      deceased: Boolean(p.deceased),
      sembleCreatedAt: p.semble_created_at ? new Date(p.semble_created_at as string) : null,
      lastSyncedAt: new Date(p.last_synced_at as string),
    };
    const clinic = new Set(await clinicNumberKeys());
    keys = [...new Set(String(p.phone_search ?? "").split(" ").filter((d) => d.length >= 9 && !clinic.has(d)))];
    numbers = [...new Set(phones.map((ph) => normalisePhone(ph.number) ?? ph.number))];
  } else {
    const key = customerPhoneKey(normalisePhone(by.phone) ?? by.phone);
    if (!key || (await clinicNumberKeys()).includes(key)) return null;
    keys = [key];
    numbers = [normalisePhone(by.phone) ?? by.phone];
  }
  const tails = [...new Set(keys.map(tail))];

  // Other Semble patients on the same numbers.
  let sharedWith: { id: string; name: string }[] = [];
  if (access.semble && keys.length) {
    const lists = await Promise.all(keys.map(sembleIdsForKey));
    const seen = new Map<string, string>();
    for (const l of lists) for (const p of l) if (p.id !== patient?.sembleId) seen.set(p.id, p.name);
    sharedWith = [...seen].map(([id, name]) => ({ id, name }));
  }

  const scope = callsScope(user);
  const callWhere = scope && tails.length ? sql`${inList(sql`calls.customer_key`, tails)} ${scopeWhere(user, scope) ? sql`and ${scopeWhere(user, scope)}` : sql``}` : null;
  const leadScope = leadsScopeFor(user);

  const [bookings, callRows, callCount, leadRows, serviceRows, competitorRows] = await Promise.all([
    patient
      ? db.execute(sql`
          select semble_id as id, starts_at, ends_at, appointment_title as title, appointment_duration_min as duration_min, appointment_price as price,
            doctor_name as doctor, location_name as location, status, deleted, cancellation_reason, reference, semble_created_at as booked_at,
            online_booking_payment_status, cancellation_notice_hours
          from semble_bookings
          where patient_semble_id = ${patient.sembleId}
          order by starts_at desc
          limit ${BOOKING_LIMIT}`)
      : null,
    callWhere
      ? db.execute(sql`
          select calls.id, calls.started_at, calls.direction, calls.outcome, calls.duration_sec, calls.xelion_user_name as handled_by, calls.phone_line_name as line,
            case when calls.direction = 'inbound' then calls.from_number else calls.to_number end as number,
            (t.status = 'completed') as transcribed,
            exists (select 1 from call_booking_matches m where m.call_id = calls.id) as booked,
            a.status = 'completed' as analysed, a.summary, a.opportunity_score as score, a.result->>'intent' as intent, a.service_requested as service,
            a.primary_reason as reason, a.caller_sentiment as sentiment, a.result->'opportunity'->>'recommendedAction' as next_action,
            coalesce((a.result->'followUp'->>'needed')::boolean, false) as follow_up,
            nullif(a.result->'patient'->>'name', '') as name_said, nullif(a.result->'patient'->>'dateOfBirth', '') as dob_said, nullif(a.result->'patient'->>'email', '') as email_said
          from calls
          left join call_transcripts t on t.call_id = calls.id
          left join call_analyses a on a.call_id = calls.id and a.status = 'completed'
          where ${callWhere}
          order by calls.started_at desc
          limit ${CALL_LIMIT}`)
      : null,
    callWhere ? db.execute(sql`select count(*)::int as n from calls where ${callWhere}`) : null,
    leadScope && tails.length
      ? db.execute(sql`
          select leads.id, leads.stage, leads.source, leads.name, leads.service_interest, leads.opportunity_score as score, leads.ai_summary as summary, leads.next_action,
            leads.first_call_at, leads.last_call_at, leads.missed_count, u.name as owner
          from leads left join users u on u.id = leads.owner_id
          where ${inList(sql`leads.phone_tail`, tails)} ${leadScopeWhere(user, leadScope) ? sql`and ${leadScopeWhere(user, leadScope)}` : sql``}
          order by leads.last_call_at desc
          limit 50`)
      : null,
    access.keywords && callWhere
      ? db.execute(sql`
          select coalesce(s.name, max(m.name)) as name, m.kind, count(distinct m.call_id)::int as calls, max(m.call_started_at) as last_at,
            (array_agg(m.mentioned_as order by m.call_started_at desc))[1] as context
          from service_mentions m
          join calls on calls.id = m.call_id
          left join services s on s.id = m.service_id
          where ${callWhere}
          group by m.name_key, m.kind, s.name
          order by calls desc, last_at desc
          limit 30`)
      : null,
    access.keywords && callWhere
      ? db.execute(sql`
          select co.name, mode() within group (order by m.kind) as kind, count(distinct m.call_id)::int as calls, max(m.call_started_at) as last_at,
            (array_agg(m.context order by m.call_started_at desc))[1] as context
          from competitor_mentions m
          join competitors co on co.id = m.competitor_id
          join calls on calls.id = m.call_id
          where ${callWhere}
          group by co.id, co.name
          order by calls desc, last_at desc
          limit 30`)
      : null,
  ]);

  const date = (v: unknown) => (v ? new Date(v as string) : null);
  type Row = Record<string, unknown>;
  return {
    asOf: new Date(),
    kind: patient ? "semble" : "number",
    patient,
    numbers,
    sharedWith,
    access,
    bookings: ((bookings?.rows ?? []) as Row[]).map((b) => ({
      id: String(b.id),
      startsAt: new Date(b.starts_at as string),
      endsAt: date(b.ends_at),
      title: (b.title as string) ?? null,
      durationMin: (b.duration_min as number) ?? null,
      price: b.price === null || b.price === undefined ? null : Number(b.price),
      doctor: (b.doctor as string) ?? null,
      location: (b.location as string) ?? null,
      status: (b.status as string) ?? null,
      deleted: Boolean(b.deleted),
      cancellationReason: (b.cancellation_reason as string) ?? null,
      reference: (b.reference as string) ?? null,
      bookedAt: date(b.booked_at),
      onlineBookingPaymentStatus: (b.online_booking_payment_status as string) ?? null,
      cancellationNoticeHours: b.cancellation_notice_hours === null || b.cancellation_notice_hours === undefined ? null : Number(b.cancellation_notice_hours),
    })),
    calls: ((callRows?.rows ?? []) as Row[]).map((c) => ({
      id: String(c.id),
      startedAt: new Date(c.started_at as string),
      direction: c.direction as "inbound" | "outbound",
      outcome: String(c.outcome),
      durationSec: (c.duration_sec as number) ?? null,
      number: (c.number as string) ?? null,
      handledBy: (c.handled_by as string) ?? null,
      line: (c.line as string) ?? null,
      transcribed: Boolean(c.transcribed),
      booked: Boolean(c.booked),
      ai: c.analysed
        ? {
            summary: (c.summary as string) ?? null,
            score: c.score === null || c.score === undefined ? null : Number(c.score),
            intent: (c.intent as string) ?? null,
            service: (c.service as string) ?? null,
            reason: (c.reason as string) ?? null,
            sentiment: (c.sentiment as string) ?? null,
            nextAction: (c.next_action as string) ?? null,
            followUpNeeded: Boolean(c.follow_up),
            nameSaid: (c.name_said as string) ?? null,
            dobSaid: (c.dob_said as string) ?? null,
            emailSaid: (c.email_said as string) ?? null,
          }
        : null,
    })),
    callsTotal: Number((callCount?.rows[0] as { n?: number } | undefined)?.n ?? 0),
    leads: ((leadRows?.rows ?? []) as Row[]).map((l) => ({
      id: String(l.id),
      stage: String(l.stage),
      stageLabel: stageLabel(String(l.stage)),
      source: String(l.source),
      name: (l.name as string) ?? null,
      serviceInterest: (l.service_interest as string) ?? null,
      score: l.score === null || l.score === undefined ? null : Number(l.score),
      summary: (l.summary as string) ?? null,
      nextAction: (l.next_action as string) ?? null,
      firstCallAt: new Date(l.first_call_at as string),
      lastCallAt: new Date(l.last_call_at as string),
      missedCount: Number(l.missed_count ?? 0),
      owner: (l.owner as string) ?? null,
    })),
    services: ((serviceRows?.rows ?? []) as Row[]).map(mention),
    competitors: ((competitorRows?.rows ?? []) as Row[]).map(mention),
  };
}

function mention(r: Record<string, unknown>): ProfileMention {
  return { name: String(r.name), kind: String(r.kind), calls: Number(r.calls), lastAt: new Date(r.last_at as string), context: (r.context as string) ?? null };
}

// ------------------------------------------------------------------ figures (from the profile, no extra queries)

/** An answered call the AI scored as a chance to book (1–100) with no booking found after it: as on the Opportunities page. */
export const isMissedOpportunity = (c: ProfileCall) =>
  c.outcome === "answered" && !c.booked && c.ai?.score !== null && c.ai?.score !== undefined && c.ai.score >= OPPORTUNITY_MIN_SCORE && c.ai.score <= OPPORTUNITY_MAX_SCORE;

export type ProfileStats = ReturnType<typeof profileStats>;

export function profileStats(p: PatientProfile, now: Date) {
  const calls = p.calls;
  const incoming = calls.filter((c) => c.direction === "inbound");
  const missed = incoming.filter((c) => c.outcome === "missed" || c.outcome === "voicemail");
  // Answered: incoming calls the clinic picked up, outgoing calls the patient picked up (as on All Calls).
  const answered = calls.filter((c) => c.outcome === "answered");
  const bookings = p.bookings;
  const active = bookings.filter((b) => !b.deleted);
  const upcoming = active.filter((b) => b.startsAt >= now);
  const completed = active.filter((b) => b.startsAt < now);
  const cancelled = bookings.filter((b) => b.deleted);
  const value = completed.reduce((n, b) => n + (b.price ?? 0), 0);

  // Last interaction: the latest call, or the latest booking made or attended.
  const times = [
    ...calls.map((c) => c.startedAt.getTime()),
    ...bookings.map((b) => b.bookedAt?.getTime() ?? 0),
    ...completed.map((b) => b.startsAt.getTime()),
  ].filter((t) => t > 0 && t <= now.getTime());
  const last = times.length ? new Date(Math.max(...times)) : null;
  const first = times.length ? new Date(Math.min(...times)) : null;
  const since = (days: number) => now.getTime() - days * 86_400_000;
  const recent90 = calls.filter((c) => c.startedAt.getTime() >= since(90)).length + bookings.filter((b) => (b.bookedAt?.getTime() ?? 0) >= since(90)).length;
  const daysSince = last ? Math.floor((now.getTime() - last.getTime()) / 86_400_000) : null;

  // Engagement, from plain facts so it can be explained: how recently and how often they were in touch.
  const engagement: { level: "active" | "recent" | "lapsed" | "none"; label: string; reason: string } =
    daysSince === null
      ? { level: "none", label: "No interactions", reason: "No calls or bookings on file." }
      : upcoming.length > 0 || daysSince <= 30
        ? { level: "active", label: "Active", reason: upcoming.length > 0 ? `Has ${upcoming.length} upcoming appointment${upcoming.length === 1 ? "" : "s"}.` : `In touch in the last 30 days.` }
        : daysSince <= 90
          ? { level: "recent", label: "Recent", reason: "Last in touch 1–3 months ago." }
          : { level: "lapsed", label: "Lapsed", reason: "No calls or bookings in the last 3 months." };

  // Most discussed services: services found on calls, else the services the AI noted callers asking about.
  const discussed = p.services.length
    ? p.services.map((s) => ({ name: s.name, count: s.calls, offered: s.kind === "offered" }))
    : [...calls.reduce((m, c) => (c.ai?.service ? m.set(c.ai.service, (m.get(c.ai.service) ?? 0) + 1) : m), new Map<string, number>())].map(([name, count]) => ({ name, count, offered: null as boolean | null })).sort((a, b) => b.count - a.count);

  // Missed calls nobody rang back afterwards (an answered call either way after the missed one).
  const unanswered = missed.filter((m) => !calls.some((c) => c.startedAt > m.startedAt && c.outcome === "answered"));

  return {
    calls: { total: p.callsTotal, shown: calls.length, incoming: incoming.length, outgoing: calls.length - incoming.length, answered: answered.length, missed: missed.length, missedNotReturned: unanswered.length },
    bookings: { total: active.length, upcoming: upcoming.length, completed: completed.length, cancelled: cancelled.length, value, next: upcoming.length ? upcoming[upcoming.length - 1]! : null, lastVisit: completed[0] ?? null },
    opportunities: calls.filter(isMissedOpportunity),
    enquiries: p.leads.length,
    last,
    first,
    daysSince,
    recent90,
    engagement,
    discussed: discussed.slice(0, 8),
  };
}

/** Calls and bookings per month for the last 12 months (clinic time zone), for the activity chart. */
export function monthlyActivity(p: PatientProfile, timeZone: string, now: Date): { month: string; label: string; calls: number; bookings: number }[] {
  const ym = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).format(d).slice(0, 7);
  const months: { month: string; label: string; calls: number; bookings: number }[] = [];
  const [y, m] = ym(now).split("-").map(Number);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(y!, m! - 1 - i, 15));
    months.push({ month: d.toISOString().slice(0, 7), label: new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(d), calls: 0, bookings: 0 });
  }
  const at = new Map(months.map((x) => [x.month, x]));
  for (const c of p.calls) {
    const x = at.get(ym(c.startedAt));
    if (x) x.calls++;
  }
  for (const b of p.bookings) {
    if (b.deleted) continue;
    const x = at.get(ym(b.startsAt));
    if (x) x.bookings++;
  }
  return months;
}
