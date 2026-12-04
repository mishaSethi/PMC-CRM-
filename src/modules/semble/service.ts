import "server-only";

import { and, asc, count, desc, eq, gte, ilike, inArray, lt, max, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { externalProcessors, sembleBookings, semblePatients, sembleSyncLog } from "@/db/schema";
import { phoneDigits } from "@/integrations/semble/mapper";
import { bookingsImportRange, getSyncState } from "@/integrations/semble/sync";
import { getEnv } from "@/lib/env";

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

export type PatientFilters = { q?: string; page: number };

export function parsePatientFilters(sp: SP): PatientFilters {
  return { q: one(sp, "q")?.trim().slice(0, 100) || undefined, page: pageOf(sp) };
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
  const where = f.q ? patientSearch(f.q) : undefined;
  const db = getDb();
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
      .orderBy(asc(semblePatients.lastName), asc(semblePatients.firstName), asc(semblePatients.sembleId))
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
  next7: "Next 7 days",
  past7: "Last 7 days",
  past30: "Last 30 days",
  all: "All",
} as const;
export type BookingPeriod = keyof typeof BOOKING_PERIODS;

export const BOOKING_STATES = { active: "Active", cancelled: "Cancelled", all: "All" } as const;
export type BookingState = keyof typeof BOOKING_STATES;

export type BookingFilters = { period: BookingPeriod; state: BookingState; patient?: string; q?: string; page: number };

export function parseBookingFilters(sp: SP): BookingFilters {
  const period = one(sp, "period");
  const state = one(sp, "state");
  const patient = one(sp, "patient")?.trim().slice(0, 100) || undefined;
  return {
    // A link from a patient shows all of that patient's bookings by default.
    period: period && period in BOOKING_PERIODS ? (period as BookingPeriod) : patient ? "all" : "upcoming",
    state: state && state in BOOKING_STATES ? (state as BookingState) : "active",
    patient,
    q: one(sp, "q")?.trim().slice(0, 100) || undefined,
    page: pageOf(sp),
  };
}

/** Midnight today in the clinic's time zone. */
function startOfToday(timeZone: string): Date {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const zonedNowAsUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  const offset = zonedNowAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!) - offset);
}

function bookingWhere(f: BookingFilters, timeZone: string): SQL | undefined {
  const c: (SQL | undefined)[] = [];
  const now = new Date();
  const today = startOfToday(timeZone);
  const day = 86400_000;
  switch (f.period) {
    case "upcoming":
      c.push(gte(sembleBookings.startsAt, now));
      break;
    case "today":
      c.push(gte(sembleBookings.startsAt, today), lt(sembleBookings.startsAt, new Date(today.getTime() + day)));
      break;
    case "next7":
      c.push(gte(sembleBookings.startsAt, today), lt(sembleBookings.startsAt, new Date(today.getTime() + 8 * day)));
      break;
    case "past7":
      c.push(gte(sembleBookings.startsAt, new Date(today.getTime() - 7 * day)), lt(sembleBookings.startsAt, now));
      break;
    case "past30":
      c.push(gte(sembleBookings.startsAt, new Date(today.getTime() - 30 * day)), lt(sembleBookings.startsAt, now));
      break;
  }
  if (f.state === "active") c.push(eq(sembleBookings.deleted, false));
  if (f.state === "cancelled") c.push(eq(sembleBookings.deleted, true));
  if (f.patient) c.push(eq(sembleBookings.patientSembleId, f.patient));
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
      ),
    );
  }
  const list = c.filter((x): x is SQL => x !== undefined);
  return list.length ? and(...list) : undefined;
}

export async function listBookings(f: BookingFilters, timeZone: string) {
  const where = bookingWhere(f, timeZone);
  const db = getDb();
  // Upcoming lists read soonest-first; history reads newest-first.
  const order = f.period === "upcoming" || f.period === "today" || f.period === "next7" ? asc(sembleBookings.startsAt) : desc(sembleBookings.startsAt);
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

export async function patientName(sembleId: string): Promise<string | null> {
  const [row] = await getDb().select({ name: semblePatients.fullName }).from(semblePatients).where(eq(semblePatients.sembleId, sembleId));
  return row?.name ?? null;
}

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
    kind: kind && kind in LOG_KINDS ? (kind as LogKindFilter) : "all",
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
      return inArray(sembleSyncLog.kind, ["worker", "connection_test"]);
    default:
      return undefined;
  }
}

export async function listSyncLog(f: { kind: LogKindFilter; page: number }) {
  const where = logWhere(f.kind);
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
