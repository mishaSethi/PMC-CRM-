import "server-only";

import { and, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { cacheLife } from "next/cache";
import { getDb } from "@/db/client";
import { callAnalyses, callBookingMatches, calls, sembleBookings, teamMembers, teams } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/dal";
import { BOOKING_SOURCES, type BookingSource } from "@/lib/booking-source";
import { addDays, formatDayRange, parseDay, startOfDayIn, todayIn } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { MAX_PATIENTS_PER_NUMBER } from "@/modules/booking-match/verify";
import { resolveScope, type Scope } from "@/lib/rbac/permissions";
import { CALLBACK_STATUSES, callbackWhere, followedUpByWhere, missedCallbackStats, type CallbackStatus } from "./callbacks";

/**
 * Reading calls imported from Xelion, limited to what the user may see:
 *   calls.read.all  - every call
 *   calls.read.team - calls handled by members of teams the user manages, and their own
 *   calls.read.own  - calls handled by the user (needs their Xelion user mapped)
 */

export const PERIODS = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", all: "All time" } as const;
/** "custom" = the from/to days chosen in the date range picker. */
export type Period = keyof typeof PERIODS | "custom";
export const OUTCOMES = { answered: "Answered", missed: "Missed", voicemail: "Voicemail", outbound: "Outgoing", unknown: "Unknown" } as const;
export type Outcome = keyof typeof OUTCOMES;

export type CallFilters = {
  period: Period;
  /** Custom range (period "custom"): first and last day, "YYYY-MM-DD" in the clinic's time zone. */
  from?: string;
  to?: string;
  direction?: "inbound" | "outbound";
  outcome?: Outcome;
  recording?: boolean;
  /** Phone line (location) name, e.g. "London". */
  line?: string;
  /** Booking Source of the Semble booking linked to the call (Online / Calendar). */
  source?: BookingSource;
  /** Matches caller/receiver number or name, or the Xelion user. */
  q?: string;
  /** Staff member who handled the call (Xelion user ref). */
  staff?: string;
  /** AI coaching (All Calls, users allowed to see coaching): calls with notes, a missed opportunity, or a low score. */
  coach?: CoachFilter;
  /** Missed calls only: what happened after the miss (see modules/calls/callbacks). */
  callback?: CallbackStatus;
  /** The summary tile pressed above the list (?show=): narrows the list only, never the tiles. */
  tile?: Tile;
  page: number;
  /** Calls per page (one of PAGE_SIZES; PAGE_SIZE when left out). */
  size?: number;
};

export const COACH_FILTERS = {
  coached: "With coaching notes",
  improve: "Something to improve",
  missed: "Missed opportunity",
  low: "Score 5 or lower",
} as const;
export type CoachFilter = keyof typeof COACH_FILTERS;

const coachWhere = (c: CoachFilter): SQL => {
  const base = sql`exists (select 1 from call_coaching k where k.call_id = ${calls.id} and k.status = 'completed' and k.coachable`;
  switch (c) {
    case "coached":
      return sql`${base})`;
    case "improve":
      return sql`${base} and (nullif(k.notes->>'improve', '') is not null or jsonb_array_length(coalesce(k.notes->'moments', '[]'::jsonb)) > 0 or jsonb_typeof(k.notes->'missedOpportunity') = 'object'))`;
    case "missed":
      return sql`${base} and jsonb_typeof(k.notes->'missedOpportunity') = 'object')`;
    case "low":
      return sql`${base} and k.score <= 5)`;
  }
};

/** Summary tiles that filter the call list. Each matches exactly what its tile counts (see callStats). */
export const TILES = {
  incoming: "Incoming calls",
  outgoing: "Outgoing calls",
  answered: "Answered calls",
  missed: "Missed calls",
  recording: "Calls with a recording",
  booked: "Calls followed by a confirmed booking",
} as const;
export type Tile = keyof typeof TILES;

function tileWhere(tile: Tile): SQL {
  switch (tile) {
    case "incoming":
      return sql`${calls.direction} = 'inbound'`;
    case "outgoing":
      return sql`${calls.direction} = 'outbound'`;
    case "answered":
      return sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'answered'`;
    case "missed":
      return sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'missed'`;
    case "recording":
      return sql`${calls.recordingAvailable}`;
    case "booked":
      return sql`exists (select 1 from ${callBookingMatches} m where m.call_id = ${calls.id})`;
  }
}

/**
 * Calls whose linked Semble booking has this Booking Source: the same rule as
 * bookingSource() in src/lib/booking-source.ts (and the Semble Bookings filter).
 */
function bookingSourceWhere(source: BookingSource): SQL {
  const portal = getEnv().SEMBLE_PORTAL_CANCEL_NOTICE_HOURS;
  return sql`exists (select 1 from call_booking_matches m join semble_bookings b on b.semble_id = m.booking_semble_id
    where m.call_id = ${calls.id} and (case when b.online_booking_payment_status is not null then 'online'
      when b.cancellation_notice_hours is null then null
      when b.cancellation_notice_hours = ${portal} then 'calendar' else 'online' end) = ${source})`;
}

export const PAGE_SIZE = 50;
/** Page sizes offered under the call list (?size=). */
export const PAGE_SIZES = [50, 100, 250, 500, 1000] as const;

export function callsScope(user: CurrentUser): Scope | null {
  return resolveScope(user.permissions, "calls.read");
}

/** The Leads screen shows the same Xelion call data, governed by the leads.read permission. */
export function leadsScope(user: CurrentUser): Scope | null {
  return resolveScope(user.permissions, "leads.read");
}

export function scopeWhere(user: Pick<CurrentUser, "id">, scope: Scope): SQL | undefined {
  if (scope === "all") return undefined;
  if (scope === "own") return eq(calls.assignedUserId, user.id);
  const managedTeams = getDb()
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    // A deactivated team no longer gives its managers access.
    .innerJoin(teams, and(eq(teams.id, teamMembers.teamId), eq(teams.isActive, true)))
    .where(and(eq(teamMembers.userId, user.id), eq(teamMembers.memberRole, "manager")));
  const teamUsers = getDb().select({ userId: teamMembers.userId }).from(teamMembers).where(inArray(teamMembers.teamId, managedTeams));
  return or(eq(calls.assignedUserId, user.id), inArray(calls.assignedUserId, teamUsers));
}

/** Start (inclusive) and end (exclusive) of the filter's period. Null = open-ended. */
export function periodRange(f: Pick<CallFilters, "period" | "from" | "to">, timeZone: string): { start: Date | null; end: Date | null } {
  if (f.period === "custom") {
    return {
      start: f.from ? startOfDayIn(f.from, timeZone) : null,
      end: f.to ? startOfDayIn(addDays(f.to, 1), timeZone) : null,
    };
  }
  return { start: periodStart(f.period, timeZone), end: null };
}

/** Human label for the filter's period, e.g. "Last 30 days" or "1 – 30 Nov 2026". */
export function periodLabel(f: Pick<CallFilters, "period" | "from" | "to">): string {
  if (f.period !== "custom") return PERIODS[f.period];
  if (f.from && f.to) return formatDayRange(f.from, f.to);
  if (f.from) return `From ${formatDayRange(f.from, f.from)}`;
  if (f.to) return `Up to ${formatDayRange(f.to, f.to)}`;
  return PERIODS.all;
}

/** The period as URL parameters (period=…, or from=…&to=… for a custom range). */
export function periodParams(f: Pick<CallFilters, "period" | "from" | "to">): Record<string, string | undefined> {
  return f.period === "custom" ? { from: f.from, to: f.to } : { period: f.period };
}

/**
 * Start of a preset period in the clinic's time zone. "Last 7/30 days" are whole
 * days: today plus the 6/29 days before it, from midnight (the same as the
 * Dashboard and the date range picker).
 */
export function periodStart(period: Period, timeZone: string, now = new Date()): Date | null {
  if (period === "all" || period === "custom") return null;
  const back = period === "7d" ? 6 : period === "30d" ? 29 : 0; // "today": from midnight
  return startOfDayIn(addDays(todayIn(timeZone, now), -back), timeZone);
}

function escapeLike(v: string): string {
  return v.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function filterWhere(user: CurrentUser, scope: Scope, f: Omit<CallFilters, "page">, timeZone: string, withOutcome = true): SQL | undefined {
  const { start, end } = periodRange(f, timeZone);
  return filterWhereFrom(user, scope, f, start, withOutcome, end);
}

/** The call filters as SQL, with the period already worked out (so cached callers need not read the clock). */
export function filterWhereFrom(
  user: Pick<CurrentUser, "id">,
  scope: Scope,
  f: Omit<CallFilters, "page">,
  start: Date | null,
  withOutcome = true,
  end: Date | null = null,
): SQL | undefined {
  const conditions: (SQL | undefined)[] = [scopeWhere(user, scope)];
  if (start) conditions.push(gte(calls.startedAt, start));
  if (end) conditions.push(lt(calls.startedAt, end));
  if (f.direction) conditions.push(eq(calls.direction, f.direction));
  if (withOutcome && f.outcome) conditions.push(eq(calls.outcome, f.outcome));
  // Like the outcome, left out of the summary figures so every tile stays meaningful.
  if (withOutcome && f.outcome === "missed" && f.callback) conditions.push(callbackWhere(f.callback));
  if (f.recording !== undefined) conditions.push(eq(calls.recordingAvailable, f.recording));
  // A pressed summary tile narrows the list only, so the tiles keep showing every figure.
  if (withOutcome && f.tile) conditions.push(tileWhere(f.tile));
  if (f.line) conditions.push(eq(calls.phoneLineName, f.line));
  // Missed calls have no staff member of their own: there the filter is who followed the call up.
  if (f.staff) conditions.push(f.outcome === "missed" && f.direction === "inbound" ? followedUpByWhere(f.staff) : eq(calls.xelionUserRef, f.staff));
  if (f.coach) conditions.push(coachWhere(f.coach));
  if (f.source) conditions.push(bookingSourceWhere(f.source));
  const q = f.q?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    // Phone numbers: also match ignoring spaces, e.g. "07700 900123" vs "+447700900123".
    const digits = q.replace(/\D/g, "").replace(/^0/, "");
    conditions.push(
      or(
        ilike(calls.fromNumber, like),
        ilike(calls.toNumber, like),
        ilike(calls.fromName, like),
        ilike(calls.toName, like),
        ilike(calls.xelionUserName, like),
        ...(digits.length >= 4 ? [ilike(calls.fromNumber, `%${digits}%`), ilike(calls.toNumber, `%${digits}%`)] : []),
      ),
    );
  }
  return and(...conditions.filter((c): c is SQL => c !== undefined));
}

export async function listCalls(user: CurrentUser, scope: Scope, f: CallFilters, timeZone: string) {
  const where = filterWhere(user, scope, f, timeZone);
  const db = getDb();
  const [rows, [{ total }]] = await Promise.all([
    // The page's calls are picked first from the calls table alone (read in order from
    // calls_started_at_idx), and the booking/analysis details joined to those calls only.
    // Joining first and then skipping to a deep page joined every call: ~0.9 s at page 500, now ~70 ms.
    callRowsFor(
      db
        .select({ id: calls.id })
        .from(calls)
        .where(where)
        .orderBy(desc(calls.startedAt), desc(calls.id))
        .limit(f.size ?? PAGE_SIZE)
        .offset((f.page - 1) * (f.size ?? PAGE_SIZE)),
    ),
    db.select({ total: count() }).from(calls).where(where),
  ]);
  return { rows, total };
}

/** The call list's columns (booking, transcript, AI analysis) for the given calls, newest first. */
export function callRowsFor(ids: SQLWrapper | string[]) {
  return getDb()
      .select({
        id: calls.id,
        startedAt: calls.startedAt,
        direction: calls.direction,
        outcome: calls.outcome,
        fromNumber: calls.fromNumber,
        fromName: calls.fromName,
        toNumber: calls.toNumber,
        toName: calls.toName,
        durationSec: calls.durationSec,
        /** With startedAt, gives the caller's waiting time (lib/call-wait). */
        answeredAt: calls.answeredAt,
        endedAt: calls.endedAt,
        xelionUserName: calls.xelionUserName,
        phoneLineName: calls.phoneLineName,
        recordingAvailable: calls.recordingAvailable,
        /** Set when the call led to a confirmed Semble booking (see modules/booking-match). */
        booking: {
          patientId: callBookingMatches.patientSembleId,
          startsAt: callBookingMatches.bookingStartsAt,
          appointment: sembleBookings.appointmentTitle,
          location: sembleBookings.locationName,
          price: sembleBookings.appointmentPrice,
          onlineBookingPaymentStatus: sembleBookings.onlineBookingPaymentStatus,
          cancellationNoticeHours: sembleBookings.cancellationNoticeHours,
        },
        bookingConfirmed: sql<boolean>`${callBookingMatches.callId} is not null`,
        /** "completed" when the call has a transcript (see modules/transcripts). */
        transcriptStatus: sql<"completed" | "failed" | "no_recording" | null>`(select t.status from call_transcripts t where t.call_id = ${calls.id})`,
        /** AI (Grok) analysis, when there is one (see modules/analysis). */
        ai: {
          score: callAnalyses.opportunityScore,
          reason: callAnalyses.primaryReason,
          summary: callAnalyses.summary,
          opportunity: sql<string | null>`${callAnalyses.result}->'opportunity'->>'summary'`,
          nextAction: sql<string | null>`${callAnalyses.result}->'opportunity'->>'recommendedAction'`,
          intent: sql<string | null>`${callAnalyses.result}->>'intent'`,
          bookingOutcome: callAnalyses.bookingOutcome,
          bookingStatus: sql<string | null>`${callAnalyses.result}->>'bookingStatus'`,
          // Patient details as said on the call (null when not said).
          patientName: sql<string | null>`${callAnalyses.result}->'patient'->>'name'`,
          patientDob: sql<string | null>`${callAnalyses.result}->'patient'->>'dateOfBirth'`,
          patientPhone: sql<string | null>`${callAnalyses.result}->'patient'->>'phoneNumber'`,
          patientEmail: sql<string | null>`${callAnalyses.result}->'patient'->>'email'`,
          callerRelation: sql<string | null>`${callAnalyses.result}->'patient'->>'callerRelation'`,
        },
      })
      .from(calls)
      .leftJoin(callBookingMatches, eq(callBookingMatches.callId, calls.id))
      .leftJoin(callAnalyses, and(eq(callAnalyses.callId, calls.id), eq(callAnalyses.status, "completed")))
      .leftJoin(sembleBookings, eq(sembleBookings.sembleId, callBookingMatches.bookingSembleId))
      .where(Array.isArray(ids) ? (ids.length ? inArray(calls.id, ids) : sql`false`) : inArray(calls.id, ids))
      .orderBy(desc(calls.startedAt), desc(calls.id));
}

export type CallRow = Awaited<ReturnType<typeof callRowsFor>>[number];

/** Counts for the summary tiles. The outcome filter is ignored so all tiles stay meaningful. */
export async function callStats(user: CurrentUser, scope: Scope, f: Omit<CallFilters, "page">, timeZone: string) {
  const where = filterWhere(user, scope, f, timeZone, false);
  const n = (cond: SQL) => sql<number>`count(*) filter (where ${cond})`.mapWith(Number);
  const [row] = await getDb()
    .select({
      total: count(),
      inbound: n(sql`${calls.direction} = 'inbound'`),
      outbound: n(sql`${calls.direction} = 'outbound'`),
      answered: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'answered'`),
      missed: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'missed'`),
      voicemail: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'voicemail'`),
      withRecording: n(sql`${calls.recordingAvailable}`),
      // Calls marked "Confirmed Booking" by the booking check (a confirmed Semble booking followed the call).
      // A join, not a lookup per call: at most one match per call (call_id is its key), so the counts are unchanged.
      booked: sql<number>`count(${callBookingMatches.callId})`.mapWith(Number),
    })
    .from(calls)
    .leftJoin(callBookingMatches, eq(callBookingMatches.callId, calls.id))
    .where(where);
  return row!;
}

/** Missed Calls tiles: what happened after the missed calls in the filters (the callback filter itself is ignored). */
export async function missedStats(user: CurrentUser, scope: Scope, f: Omit<CallFilters, "page">, timeZone: string) {
  const { start } = periodRange(f, timeZone);
  return missedCallbackStats(filterWhere(user, scope, { ...f, outcome: "missed", direction: "inbound", callback: undefined }, timeZone), start);
}

/** A call id from a URL or a form must be a real UUID before it reaches the database (a malformed one would fail the query). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One call, only if the user may see it. */
export async function getCallForUser(user: CurrentUser, id: string) {
  const scope = callsScope(user);
  if (!scope || !UUID.test(id)) return null;
  const [row] = await getDb()
    .select({ id: calls.id, xelionOid: calls.xelionOid, recordingAvailable: calls.recordingAvailable })
    .from(calls)
    .where(and(eq(calls.id, id), scopeWhere(user, scope)))
    .limit(1);
  return row ?? null;
}

/** Phone line (location) names seen in Xelion calls, for the filter list. */
export async function listPhoneLineNames(): Promise<string[]> {
  "use cache";
  // Reads every call but changes only when a new line appears, so it is kept for a few minutes.
  cacheLife("minutes");
  const rows = await getDb()
    .selectDistinct({ name: calls.phoneLineName })
    .from(calls)
    .where(sql`${calls.phoneLineName} is not null`)
    .orderBy(calls.phoneLineName);
  return rows.map((r) => r.name!);
}

/** Everything the call details popup shows, if the user may see the call. */
export async function getCallDetailForUser(user: CurrentUser, id: string) {
  const scope = callsScope(user);
  if (!scope || !UUID.test(id)) return null;
  const [row] = await getDb()
    .select({
      id: calls.id,
      startedAt: calls.startedAt,
      direction: calls.direction,
      outcome: calls.outcome,
      fromNumber: calls.fromNumber,
      fromName: calls.fromName,
      toNumber: calls.toNumber,
      toName: calls.toName,
      durationSec: calls.durationSec,
      answeredAt: calls.answeredAt,
      endedAt: calls.endedAt,
      xelionUserName: calls.xelionUserName,
      phoneLineName: calls.phoneLineName,
      recordingAvailable: calls.recordingAvailable,
      booked: sql<boolean>`exists (select 1 from call_booking_matches m where m.call_id = ${calls.id})`,
    })
    .from(calls)
    .where(and(eq(calls.id, id), scopeWhere(user, scope)))
    .limit(1);
  return row ?? null;
}

export async function markRecordingMissing(id: string) {
  await getDb()
    .update(calls)
    .set({ recordingAvailable: false, recordingCheckedAt: new Date() })
    .where(eq(calls.id, id));
}

/** Parses ?period=&from=&to=&direction=&outcome=&recording=&q=&page=&size= into filters (unknown values are ignored). A from/to day means a custom range. */
export function parseCallFilters(sp: Record<string, string | string[] | undefined>, defaults: Partial<CallFilters> = {}): CallFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const period = one("period");
  const direction = one("direction");
  const outcome = one("outcome");
  const recording = one("recording");
  const callback = one("callback");
  const source = one("source");
  const show = one("show");
  const coach = one("coach");
  const page = Number(one("page"));
  const size = Number(one("size"));
  let from = parseDay(one("from"));
  let to = parseDay(one("to"));
  if (from && to && from > to) [from, to] = [to, from];
  const custom = Boolean(from || to);
  return {
    period: custom ? "custom" : period && Object.hasOwn(PERIODS, period) ? (period as Period) : (defaults.period ?? "30d"),
    from: custom ? from : undefined,
    to: custom ? to : undefined,
    direction: direction === "inbound" || direction === "outbound" ? direction : defaults.direction,
    outcome: outcome && Object.hasOwn(OUTCOMES, outcome) ? (outcome as Outcome) : defaults.outcome,
    recording: recording === "yes" ? true : recording === "no" ? false : defaults.recording,
    line: one("line")?.slice(0, 100) || undefined,
    source: source && Object.hasOwn(BOOKING_SOURCES, source) ? (source as BookingSource) : undefined,
    q: one("q")?.slice(0, 100) || undefined,
    staff: one("staff")?.slice(0, 100) || undefined,
    coach: coach && Object.hasOwn(COACH_FILTERS, coach) ? (coach as CoachFilter) : undefined,
    callback: callback && Object.hasOwn(CALLBACK_STATUSES, callback) ? (callback as CallbackStatus) : undefined,
    tile: show && Object.hasOwn(TILES, show) ? (show as Tile) : undefined,
    page: Number.isInteger(page) && page > 0 && page < 100_000 ? page : 1,
    size: (PAGE_SIZES as readonly number[]).includes(size) ? size : PAGE_SIZE,
  };
}


// ------------------------------------------------------------------ Semble patients for calls

/** National digits without +44 / leading zeros – the same form as Semble's phone_search (and booking-match). */
export function customerPhoneKey(n: string | null): string | null {
  const d = (n ?? "").replace(/\D/g, "").replace(/^(44|0+)/, "");
  return d.length >= 9 ? d : null;
}

/** The clinic's own numbers (number patients ring, caller ID we show), which are never a patient's. */
export async function clinicNumberKeys(): Promise<string[]> {
  "use cache";
  cacheLife("hours");
  const { rows } = await getDb().execute(sql`
    select distinct regexp_replace(regexp_replace(coalesce(n, ''), '\\D', '', 'g'), '^(44|0+)', '') as phone
    -- the few distinct raw numbers first, so the regex runs on a handful of values, not on every call
    from (select distinct case when direction = 'inbound' then to_number else from_number end as n from calls) s
  `);
  return rows.map((r) => String(r.phone)).filter(Boolean);
}

export type CallPatient = { id: string; name: string };

/**
 * How each call's customer number (incoming: the caller; outgoing: the number
 * dialled) matches Semble patients, by exact phone number in the CRM's copy of
 * Semble:
 *   found     – 1 to MAX_PATIENTS_PER_NUMBER patients have this number (a family can share one)
 *   several   – more patients than that share it, too many to tell who called
 *   not_found – no Semble patient has this number
 *   no_number – no usable number (withheld, too short) or one of the clinic's own numbers
 */
export type PatientMatch =
  | { status: "found"; patients: CallPatient[] }
  | { status: "several"; count: number; number: string }
  | { status: "not_found" }
  | { status: "no_number" };

export async function semblePatientMatches(rows: Pick<CallRow, "id" | "direction" | "fromNumber" | "toNumber">[]): Promise<Map<string, PatientMatch>> {
  const keyOf = new Map(rows.map((r) => [r.id, customerPhoneKey(r.direction === "inbound" ? r.fromNumber : r.toNumber)]));
  const clinic = new Set(await clinicNumberKeys());
  const phones = [...new Set([...keyOf.values()].filter((p): p is string => p !== null && !clinic.has(p)))];
  const byPhone = new Map<string, CallPatient[]>();
  if (phones.length > 0) {
    const { rows: found } = await getDb().execute(sql`
      select q.ph as phone, p.semble_id as id, coalesce(nullif(p.full_name, ''), trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'Unnamed patient') as name
      -- One semble_patients_phones_idx lookup per number. (One overlap (&&) test with every number at
      -- once made the planner scan all patients once the page had a few hundred numbers: ~1 s at 1,000 calls, now ~15 ms.)
      from unnest(string_to_array(${phones.join(",")}, ',')) as q(ph)
      join semble_patients p on string_to_array(p.phone_search, ' ') @> array[q.ph]
      order by p.last_name, p.first_name, p.semble_id
    `);
    for (const f of found) {
      const list = byPhone.get(String(f.phone)) ?? [];
      // One entry per patient, even if the number is on their record twice.
      if (!list.some((p) => p.id === String(f.id))) list.push({ id: String(f.id), name: String(f.name) });
      byPhone.set(String(f.phone), list);
    }
  }
  const out = new Map<string, PatientMatch>();
  for (const r of rows) {
    const phone = keyOf.get(r.id) ?? null;
    if (!phone || clinic.has(phone)) {
      out.set(r.id, { status: "no_number" });
      continue;
    }
    const list = byPhone.get(phone) ?? [];
    if (list.length === 0) out.set(r.id, { status: "not_found" });
    else if (list.length <= MAX_PATIENTS_PER_NUMBER) out.set(r.id, { status: "found", patients: list });
    else out.set(r.id, { status: "several", count: list.length, number: (r.direction === "inbound" ? r.fromNumber : r.toNumber) ?? phone });
  }
  return out;
}

/**
 * The Semble patients each call's customer number belongs to, whether or not
 * they booked. Same rules as the booking check: exact number, not a clinic
 * number, and on at most MAX_PATIENTS_PER_NUMBER patients.
 */
export async function semblePatientsForCalls(rows: Pick<CallRow, "id" | "direction" | "fromNumber" | "toNumber">[]): Promise<Map<string, CallPatient[]>> {
  const out = new Map<string, CallPatient[]>();
  for (const [callId, m] of await semblePatientMatches(rows)) if (m.status === "found") out.set(callId, m.patients);
  return out;
}
