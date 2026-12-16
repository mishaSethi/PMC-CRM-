import "server-only";

import { and, asc, count, desc, eq, exists, gte, ilike, inArray, isNotNull, lt, max, notExists, or, sql, type SQL } from "drizzle-orm";
import { cacheLife } from "next/cache";
import { getDb } from "@/db/client";
import { calls, externalProcessors, sembleBookings, semblePatients, sembleSyncLog } from "@/db/schema";
import { phoneDigits } from "@/integrations/semble/mapper";
import { bookingsImportRange, getSyncState } from "@/integrations/semble/sync";
import type { CurrentUser } from "@/lib/auth/dal";
import { addDays, parseDay, startOfDayIn, todayIn } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { callsScope, scopeWhere } from "@/modules/calls/service";
import type { BookingSource } from "@/lib/booking-source";

/** Reading the CRM's read-only copy of Semble patients and bookings. */

export const PAGE_SIZE = 50;
const WORKER_STALE_MS = 2 * 60_000;

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
const pageOf = (sp: SP) => {
  const p = Number(one(sp, "page"));
  return Number.isInteger(p) && p > 0 && p < 100_000 ? p : 1;
};
const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

// ------------------------------------------------------------------ patients

export const PATIENT_SHOW = {
  all: "All patients",
  upcoming: "With an upcoming booking",
  none: "Without any bookings",
  archived: "Archived in Semble",
} as const;
export type PatientShow = keyof typeof PATIENT_SHOW;

export const PATIENT_SORT = { name: "Name (A–Z)", newest: "Newest in Semble" } as const;
export type PatientSort = keyof typeof PATIENT_SORT;

export type PatientFilters = { q?: string; show: PatientShow; sort: PatientSort; page: number };

export function parsePatientFilters(sp: SP): PatientFilters {
  const show = one(sp, "show");
  const sort = one(sp, "sort");
  return {
    q: one(sp, "q")?.trim().slice(0, 100) || undefined,
    show: show && Object.hasOwn(PATIENT_SHOW, show) ? (show as PatientShow) : "all",
    sort: sort && Object.hasOwn(PATIENT_SORT, sort) ? (sort as PatientSort) : "name",
    page: pageOf(sp),
  };
}

function patientSearch(q: string): SQL | undefined {
  const like = `%${escapeLike(q)}%`;
  const digits = phoneDigits(q);
  const isoDate = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(q);
  return or(
    ilike(semblePatients.fullName, like),
    ilike(sql`coalesce(${semblePatients.firstName}, '') || ' ' || coalesce(${semblePatients.lastName}, '')`, like),
    ilike(semblePatients.email, like),
    ilike(semblePatients.postcode, like),
    eq(semblePatients.sembleId, q),
    ...(digits.length >= 4 ? [ilike(semblePatients.phoneSearch, `%${digits}%`)] : []),
    // UK date of birth, e.g. 04/12/1980
    ...(isoDate ? [eq(semblePatients.dob, `${isoDate[3]}-${isoDate[2]!.padStart(2, "0")}-${isoDate[1]!.padStart(2, "0")}`)] : []),
  );
}

export async function listPatients(f: PatientFilters) {
  const db = getDb();
  const activeBooking = (extra?: SQL) =>
    db
      .select({ one: sql`1` })
      .from(sembleBookings)
      .where(and(eq(sembleBookings.patientSembleId, semblePatients.sembleId), eq(sembleBookings.deleted, false), extra));
  const showWhere =
    f.show === "upcoming"
      ? exists(activeBooking(gte(sembleBookings.startsAt, new Date())))
      : f.show === "none"
        ? notExists(activeBooking())
        : f.show === "archived"
          ? eq(semblePatients.archived, true)
          : undefined;
  const where = and(f.q ? patientSearch(f.q) : undefined, showWhere);
  // Read the page of patients first, then count bookings for just those
  // patients. (Joining a per-patient summary of every booking made each page
  // load scan the whole bookings table.)
  const [patients, [{ total }]] = await Promise.all([
    db
      .select({
        sembleId: semblePatients.sembleId,
        fullName: semblePatients.fullName,
        title: semblePatients.title,
        dob: semblePatients.dob,
        gender: semblePatients.gender,
        email: semblePatients.email,
        phones: semblePatients.phones,
        postcode: semblePatients.postcode,
        city: semblePatients.city,
        archived: semblePatients.archived,
        deceased: semblePatients.deceased,
        sembleCreatedAt: semblePatients.sembleCreatedAt,
      })
      .from(semblePatients)
      .where(where)
      .orderBy(
        ...(f.sort === "newest"
          ? [sql`${semblePatients.sembleCreatedAt} desc nulls last`, asc(semblePatients.sembleId)]
          : [asc(semblePatients.lastName), asc(semblePatients.firstName), asc(semblePatients.sembleId)]),
      )
      .limit(PAGE_SIZE)
      .offset((f.page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(semblePatients).where(where),
  ]);

  const ids = patients.map((p) => p.sembleId);
  const counts = ids.length
    ? await db
        .select({ patientSembleId: sembleBookings.patientSembleId, n: count(), last: max(sembleBookings.startsAt) })
        .from(sembleBookings)
        .where(and(inArray(sembleBookings.patientSembleId, ids), eq(sembleBookings.deleted, false)))
        .groupBy(sembleBookings.patientSembleId)
    : [];
  const byPatient = new Map(counts.map((c) => [c.patientSembleId, c]));
  const rows = patients.map((p) => {
    const c = byPatient.get(p.sembleId);
    return { ...p, bookings: c?.n ?? 0, lastBooking: c?.last ?? null };
  });
  return { rows, total };
}

export type PatientRow = Awaited<ReturnType<typeof listPatients>>["rows"][number];

// ------------------------------------------------------------------ bookings

export const BOOKING_PERIODS = {
  upcoming: "Upcoming",
  today: "Today",
  tomorrow: "Tomorrow",
  next7: "Next 7 days",
  next30: "Next 30 days",
  past7: "Last 7 days",
  past30: "Last 30 days",
  all: "All dates",
  custom: "Custom dates…",
} as const;
export type BookingPeriod = keyof typeof BOOKING_PERIODS;

/** Booking status filter. Semble marks cancelled bookings as deleted; "pending"/"processing" wait for online payment. */
export const BOOKING_STATES = {
  active: "All except cancelled",
  confirmed: "Confirmed",
  awaiting: "Awaiting payment",
  cancelled: "Cancelled",
  all: "Everything",
} as const;
export type BookingState = keyof typeof BOOKING_STATES;

export type BookingFilters = {
  period: BookingPeriod;
  from?: string;
  to?: string;
  state: BookingState;
  clinician?: string;
  location?: string;
  patient?: string;
  /** Booking Source (see src/lib/booking-source.ts). */
  source?: BookingSource;
  q?: string;
  page: number;
};

export function parseBookingFilters(sp: SP): BookingFilters {
  const period = one(sp, "period");
  const state = one(sp, "state");
  const patient = one(sp, "patient")?.trim().slice(0, 100) || undefined;
  let from = parseDay(one(sp, "from"));
  let to = parseDay(one(sp, "to"));
  if (from && to && from > to) [from, to] = [to, from];
  const chosen = period && Object.hasOwn(BOOKING_PERIODS, period) ? (period as BookingPeriod) : undefined;
  return {
    // Dates given without a period mean a custom range; a link from a patient shows all their bookings.
    period: chosen ?? (from || to ? "custom" : patient ? "all" : "upcoming"),
    from,
    to,
    state: state && Object.hasOwn(BOOKING_STATES, state) ? (state as BookingState) : "active",
    clinician: one(sp, "clinician")?.trim().slice(0, 200) || undefined,
    location: one(sp, "location")?.trim().slice(0, 200) || undefined,
    patient,
    source: one(sp, "source") === "online" ? "online" : one(sp, "source") === "calendar" ? "calendar" : undefined,
    q: one(sp, "q")?.trim().slice(0, 100) || undefined,
    page: pageOf(sp),
  };
}

/** Start (inclusive) and end (exclusive) of the filter's period. Null = open-ended. */
function bookingPeriodRange(f: Pick<BookingFilters, "period" | "from" | "to">, timeZone: string): { start: Date | null; end: Date | null } {
  const now = new Date();
  const today = todayIn(timeZone, now);
  const day = (d: string) => startOfDayIn(d, timeZone);
  switch (f.period) {
    case "upcoming":
      return { start: now, end: null };
    case "today":
      return { start: day(today), end: day(addDays(today, 1)) };
    case "tomorrow":
      return { start: day(addDays(today, 1)), end: day(addDays(today, 2)) };
    case "next7":
      return { start: day(today), end: day(addDays(today, 7)) };
    case "next30":
      return { start: day(today), end: day(addDays(today, 30)) };
    case "past7":
      return { start: day(addDays(today, -7)), end: now };
    case "past30":
      return { start: day(addDays(today, -30)), end: now };
    case "custom":
      return { start: f.from ? day(f.from) : null, end: f.to ? day(addDays(f.to, 1)) : null };
    default:
      return { start: null, end: null };
  }
}

/** Status condition, kept separate so the summary tiles can count every status. */
function bookingStateWhere(state: BookingState): SQL | undefined {
  switch (state) {
    case "active":
      return eq(sembleBookings.deleted, false);
    case "confirmed":
      return and(eq(sembleBookings.deleted, false), sql`coalesce(${sembleBookings.status}, 'confirmed') = 'confirmed'`);
    case "awaiting":
      return and(eq(sembleBookings.deleted, false), inArray(sembleBookings.status, ["pending", "processing"]));
    case "cancelled":
      return eq(sembleBookings.deleted, true);
    default:
      return undefined;
  }
}

/** Booking Source in SQL, the same rule as bookingSource() in src/lib/booking-source.ts. */
function bookingSourceSql(): SQL {
  const portal = getEnv().SEMBLE_PORTAL_CANCEL_NOTICE_HOURS;
  return sql`(case when ${sembleBookings.onlineBookingPaymentStatus} is not null then 'online'
    when ${sembleBookings.cancellationNoticeHours} is null then null
    when ${sembleBookings.cancellationNoticeHours} = ${portal} then 'calendar' else 'online' end)`;
}

function bookingWhere(f: BookingFilters, timeZone: string, withState = true): SQL | undefined {
  const c: (SQL | undefined)[] = [];
  const { start, end } = bookingPeriodRange(f, timeZone);
  if (start) c.push(gte(sembleBookings.startsAt, start));
  if (end) c.push(lt(sembleBookings.startsAt, end));
  if (withState) c.push(bookingStateWhere(f.state));
  if (f.clinician) c.push(eq(sembleBookings.doctorName, f.clinician));
  if (f.location) c.push(eq(sembleBookings.locationName, f.location));
  if (f.patient) c.push(eq(sembleBookings.patientSembleId, f.patient));
  if (f.source) c.push(sql`${bookingSourceSql()} = ${f.source}`);
  if (f.q) {
    const like = `%${escapeLike(f.q)}%`;
    c.push(
      or(
        ilike(sembleBookings.patientName, like),
        ilike(semblePatients.fullName, like),
        ilike(sembleBookings.doctorName, like),
        ilike(sembleBookings.appointmentTitle, like),
        ilike(sembleBookings.locationName, like),
        ilike(sembleBookings.reference, like),
        // Semble Patient ID or booking ID, pasted in full.
        eq(sembleBookings.patientSembleId, f.q),
        eq(sembleBookings.sembleId, f.q),
      ),
    );
  }
  const list = c.filter((x): x is SQL => x !== undefined);
  return list.length ? and(...list) : undefined;
}

const isForward = (p: BookingPeriod) => p === "upcoming" || p === "today" || p === "tomorrow" || p === "next7" || p === "next30";

export async function listBookings(f: BookingFilters, timeZone: string) {
  const where = bookingWhere(f, timeZone);
  const db = getDb();
  // Coming bookings read soonest-first; history reads newest-first.
  const order = isForward(f.period) ? asc(sembleBookings.startsAt) : desc(sembleBookings.startsAt);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        sembleId: sembleBookings.sembleId,
        startsAt: sembleBookings.startsAt,
        endsAt: sembleBookings.endsAt,
        status: sembleBookings.status,
        deleted: sembleBookings.deleted,
        cancellationReason: sembleBookings.cancellationReason,
        doctorName: sembleBookings.doctorName,
        locationName: sembleBookings.locationName,
        appointmentTitle: sembleBookings.appointmentTitle,
        appointmentDurationMin: sembleBookings.appointmentDurationMin,
        reference: sembleBookings.reference,
        billed: sembleBookings.billed,
        onlineBookingPaymentStatus: sembleBookings.onlineBookingPaymentStatus,
        cancellationNoticeHours: sembleBookings.cancellationNoticeHours,
        patientSembleId: sembleBookings.patientSembleId,
        patientName: sql<string | null>`coalesce(${semblePatients.fullName}, ${sembleBookings.patientName})`,
        patientPhones: semblePatients.phones,
      })
      .from(sembleBookings)
      .leftJoin(semblePatients, eq(semblePatients.sembleId, sembleBookings.patientSembleId))
      .where(where)
      .orderBy(order, asc(sembleBookings.sembleId))
      .limit(PAGE_SIZE)
      .offset((f.page - 1) * PAGE_SIZE),
    db
      .select({ total: count() })
      .from(sembleBookings)
      .leftJoin(semblePatients, eq(semblePatients.sembleId, sembleBookings.patientSembleId))
      .where(where),
  ]);
  return { rows, total };
}

/** Counts per status for the summary tiles (same date/clinician/location/search filters, any status). */
export async function bookingCounts(f: BookingFilters, timeZone: string) {
  const n = (cond: SQL | undefined) => sql<number>`count(*) filter (where ${cond ?? sql`true`})`.mapWith(Number);
  const [row] = await getDb()
    .select({
      all: count(),
      active: n(bookingStateWhere("active")),
      confirmed: n(bookingStateWhere("confirmed")),
      awaiting: n(bookingStateWhere("awaiting")),
      cancelled: n(bookingStateWhere("cancelled")),
    })
    .from(sembleBookings)
    .leftJoin(semblePatients, eq(semblePatients.sembleId, sembleBookings.patientSembleId))
    .where(bookingWhere(f, timeZone, false));
  return row!;
}

/** Clinician and location names for the filter lists. */
export async function bookingFilterOptions(): Promise<{ clinicians: string[]; locations: string[] }> {
  "use cache";
  // Reads every booking but changes only when a new clinician or location appears.
  cacheLife("minutes");
  const db = getDb();
  const [clinicians, locations] = await Promise.all([
    db.selectDistinct({ v: sembleBookings.doctorName }).from(sembleBookings).where(isNotNull(sembleBookings.doctorName)).orderBy(sembleBookings.doctorName),
    db.selectDistinct({ v: sembleBookings.locationName }).from(sembleBookings).where(isNotNull(sembleBookings.locationName)).orderBy(sembleBookings.locationName),
  ]);
  return { clinicians: clinicians.map((r) => r.v!), locations: locations.map((r) => r.v!) };
}

export async function patientName(sembleId: string): Promise<string | null> {
  const [row] = await getDb().select({ name: semblePatients.fullName }).from(semblePatients).where(eq(semblePatients.sembleId, sembleId));
  return row?.name ?? null;
}

// ------------------------------------------------------------------ patient detail (popup)

const bookingSummaryFields = {
  sembleId: sembleBookings.sembleId,
  startsAt: sembleBookings.startsAt,
  endsAt: sembleBookings.endsAt,
  status: sembleBookings.status,
  deleted: sembleBookings.deleted,
  cancellationReason: sembleBookings.cancellationReason,
  doctorName: sembleBookings.doctorName,
  locationName: sembleBookings.locationName,
  appointmentTitle: sembleBookings.appointmentTitle,
  appointmentDurationMin: sembleBookings.appointmentDurationMin,
  reference: sembleBookings.reference,
  onlineBookingPaymentStatus: sembleBookings.onlineBookingPaymentStatus,
  cancellationNoticeHours: sembleBookings.cancellationNoticeHours,
};

/**
 * Everything the CRM holds about one Semble patient: details, booking summary,
 * upcoming and recent bookings, and – if the user may see calls – calls from
 * or to the patient's phone numbers (matched on the last 10 digits).
 */
export async function getPatientDetail(sembleId: string, user: CurrentUser) {
  const db = getDb();
  const [patient] = await db.select().from(semblePatients).where(eq(semblePatients.sembleId, sembleId));
  if (!patient) return null;

  const mine = eq(sembleBookings.patientSembleId, sembleId);
  const now = new Date();
  const [[stats], upcoming, recent, clinicians] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*) filter (where not ${sembleBookings.deleted})`.mapWith(Number),
        upcoming: sql<number>`count(*) filter (where not ${sembleBookings.deleted} and ${sembleBookings.startsAt} >= ${now})`.mapWith(Number),
        attended: sql<number>`count(*) filter (where not ${sembleBookings.deleted} and ${sembleBookings.startsAt} < ${now})`.mapWith(Number),
        cancelled: sql<number>`count(*) filter (where ${sembleBookings.deleted})`.mapWith(Number),
        firstVisit: sql<Date | null>`min(${sembleBookings.startsAt}) filter (where not ${sembleBookings.deleted})`.mapWith((v) => (v ? new Date(v) : null)),
        lastVisit: sql<Date | null>`max(${sembleBookings.startsAt}) filter (where not ${sembleBookings.deleted} and ${sembleBookings.startsAt} < ${now})`.mapWith((v) => (v ? new Date(v) : null)),
      })
      .from(sembleBookings)
      .where(mine),
    db
      .select(bookingSummaryFields)
      .from(sembleBookings)
      .where(and(mine, gte(sembleBookings.startsAt, now)))
      .orderBy(asc(sembleBookings.startsAt))
      .limit(10),
    db
      .select(bookingSummaryFields)
      .from(sembleBookings)
      .where(and(mine, lt(sembleBookings.startsAt, now)))
      .orderBy(desc(sembleBookings.startsAt))
      .limit(10),
    db
      .select({ name: sembleBookings.doctorName, n: count() })
      .from(sembleBookings)
      .where(and(mine, eq(sembleBookings.deleted, false), isNotNull(sembleBookings.doctorName)))
      .groupBy(sembleBookings.doctorName)
      .orderBy(desc(count()))
      .limit(5),
  ]);

  // Calls (Xelion data already in the CRM; nothing is asked from Xelion here).
  let callInfo: { total: number; recent: { id: string; startedAt: Date; direction: "inbound" | "outbound"; outcome: string; durationSec: number | null; handledBy: string | null }[] } | null = null;
  const scope = callsScope(user);
  const tails = [...new Set(patient.phoneSearch.split(" ").filter((d) => d.length >= 9).map((d) => d.slice(-10)))];
  if (scope) {
    callInfo = { total: 0, recent: [] };
    if (tails.length) {
      const digitsOf = (col: typeof calls.fromNumber | typeof calls.toNumber) => sql`right(regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'), 10)`;
      const matches = or(
        sql`${digitsOf(calls.fromNumber)} in (${sql.join(tails.map((t) => sql`${t}`), sql`, `)})`,
        sql`${digitsOf(calls.toNumber)} in (${sql.join(tails.map((t) => sql`${t}`), sql`, `)})`,
      );
      const where = and(matches, scopeWhere(user, scope));
      const [[{ total }], recentCalls] = await Promise.all([
        db.select({ total: count() }).from(calls).where(where),
        db
          .select({ id: calls.id, startedAt: calls.startedAt, direction: calls.direction, outcome: calls.outcome, durationSec: calls.durationSec, handledBy: calls.xelionUserName })
          .from(calls)
          .where(where)
          .orderBy(desc(calls.startedAt))
          .limit(5),
      ]);
      callInfo = { total, recent: recentCalls };
    }
  }

  return { patient, stats: stats!, upcoming, recent, clinicians, calls: callInfo };
}

export type PatientDetail = NonNullable<Awaited<ReturnType<typeof getPatientDetail>>>;

// ------------------------------------------------------------------ settings dashboard

export async function getSembleDashboard() {
  const env = getEnv();
  const db = getDb();
  const [state, [processor], [patients], [bookings]] = await Promise.all([
    getSyncState(),
    db.select({ status: externalProcessors.status }).from(externalProcessors).where(eq(externalProcessors.key, "semble")),
    db.select({ total: count(), lastSynced: max(semblePatients.lastSyncedAt) }).from(semblePatients),
    db
      .select({
        total: count(),
        upcoming: sql<number>`count(*) filter (where ${sembleBookings.startsAt} >= now() and not ${sembleBookings.deleted})`.mapWith(Number),
        cancelled: sql<number>`count(*) filter (where ${sembleBookings.deleted})`.mapWith(Number),
        lastSynced: max(sembleBookings.lastSyncedAt),
      })
      .from(sembleBookings),
  ]);

  // Booking import progress: share of the configured date range already walked.
  let bookingsProgress: number | null = null;
  if (state.bookingsStatus === "completed") bookingsProgress = 100;
  else if (state.bookingsStatus === "running") {
    const { from, to } = bookingsImportRange();
    const at = state.bookingsWindowStart?.getTime() ?? from.getTime();
    bookingsProgress = Math.max(0, Math.min(99, Math.floor(((at - from.getTime()) / (to.getTime() - from.getTime())) * 100)));
  }

  return {
    config: {
      enabled: env.SEMBLE_ENABLED,
      tokenSet: Boolean(env.SEMBLE_API_TOKEN),
      host: new URL(env.SEMBLE_API_URL).host,
      pollSeconds: env.SEMBLE_POLL_INTERVAL_SECONDS,
      bookingsFrom: env.SEMBLE_BOOKINGS_FROM,
      daysAhead: env.SEMBLE_BOOKINGS_DAYS_AHEAD,
    },
    approved: processor?.status === "approved",
    processorStatus: processor?.status ?? "not_reviewed",
    state,
    totals: { patients: patients!.total, bookings: bookings!.total, upcoming: bookings!.upcoming, cancelled: bookings!.cancelled },
    bookingsProgress,
    workerAlive: state.workerHeartbeatAt !== null && Date.now() - state.workerHeartbeatAt.getTime() < WORKER_STALE_MS,
  };
}

// ------------------------------------------------------------------ sync log

export const LOG_KINDS = {
  all: "Everything",
  poll: "Checks for changes",
  import: "Full import pages",
  error: "Errors",
  other: "Worker start/stop and tests",
} as const;
export type LogKindFilter = keyof typeof LOG_KINDS;
export const LOG_PAGE_SIZE = 100;

export function parseLogFilters(sp: SP): { kind: LogKindFilter; page: number } {
  const kind = one(sp, "log");
  const page = Number(one(sp, "logPage"));
  return {
    kind: kind && Object.hasOwn(LOG_KINDS, kind) ? (kind as LogKindFilter) : "all",
    page: Number.isInteger(page) && page > 0 && page < 100_000 ? page : 1,
  };
}

function logWhere(kind: LogKindFilter): SQL | undefined {
  switch (kind) {
    case "poll":
      return eq(sembleSyncLog.kind, "poll");
    case "import":
      return inArray(sembleSyncLog.kind, ["import_patients", "import_bookings"]);
    case "error":
      return eq(sembleSyncLog.ok, false);
    case "other":
      return inArray(sembleSyncLog.kind, ["worker", "connection_test", "booking_check"]);
    default:
      return undefined;
  }
}

export async function listSyncLog(f: { kind: LogKindFilter; page: number; /** Only entries since midnight today in this time zone. */ todayIn?: string }) {
  const where = and(
    logWhere(f.kind),
    f.todayIn ? sql`${sembleSyncLog.startedAt} >= (date_trunc('day', now() at time zone ${f.todayIn}) at time zone ${f.todayIn})` : undefined,
  );
  const db = getDb();
  const since24h = new Date(Date.now() - 86400_000);
  const n = (cond: SQL) => sql<number>`count(*) filter (where ${cond})`.mapWith(Number);
  const s = (col: typeof sembleSyncLog.patients | typeof sembleSyncLog.bookings) => sql<number>`coalesce(sum(${col}) filter (where ${sembleSyncLog.startedAt} >= ${since24h}), 0)`.mapWith(Number);
  const [rows, [{ total }], [last24h]] = await Promise.all([
    db.select().from(sembleSyncLog).where(where).orderBy(desc(sembleSyncLog.startedAt), desc(sembleSyncLog.id)).limit(LOG_PAGE_SIZE).offset((f.page - 1) * LOG_PAGE_SIZE),
    db.select({ total: count() }).from(sembleSyncLog).where(where),
    db
      .select({
        polls: n(sql`${sembleSyncLog.kind} = 'poll' and ${sembleSyncLog.startedAt} >= ${since24h}`),
        errors: n(sql`not ${sembleSyncLog.ok} and ${sembleSyncLog.startedAt} >= ${since24h}`),
        patients: s(sembleSyncLog.patients),
        bookings: s(sembleSyncLog.bookings),
      })
      .from(sembleSyncLog),
  ]);
  return { rows, total, last24h: last24h! };
}

export type SembleDashboard = Awaited<ReturnType<typeof getSembleDashboard>>;
export type SyncLogRow = Awaited<ReturnType<typeof listSyncLog>>["rows"][number];
