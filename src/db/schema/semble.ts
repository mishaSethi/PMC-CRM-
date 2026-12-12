import { sql } from "drizzle-orm";
import { bigserial, boolean, date, index, integer, jsonb, pgEnum, pgTable, real, text, timestamp } from "drizzle-orm/pg-core";
import { timestamps } from "./_shared";

/**
 * Read-only copy of Semble patients and bookings.
 *
 * The CRM never writes to Semble: these tables are filled by the Semble worker
 * from GraphQL *queries* only. Only what the CRM needs to identify a patient
 * and see their bookings is kept – no clinical records, notes or documents.
 */

export type SemblePhone = { type: string | null; number: string };

export const semblePatients = pgTable(
  "semble_patients",
  {
    /** Semble patient id. The sync upserts on it, so a patient is never stored twice. */
    sembleId: text().primaryKey(),
    title: text(),
    firstName: text(),
    lastName: text(),
    fullName: text(),
    dob: date({ mode: "string" }),
    gender: text(),
    email: text(),
    phones: jsonb().$type<SemblePhone[]>().notNull().default(sql`'[]'::jsonb`),
    /** Phone numbers as digits only, national form without the leading 0, space separated – for searching. */
    phoneSearch: text().notNull().default(""),
    addressLine: text(),
    city: text(),
    postcode: text(),
    country: text(),
    status: text(),
    archived: boolean().notNull().default(false),
    deceased: boolean().notNull().default(false),
    sembleCreatedAt: timestamp({ withTimezone: true }),
    sembleUpdatedAt: timestamp({ withTimezone: true }),
    lastSyncedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
  },
  (t) => [
    index("semble_patients_last_name_idx").on(t.lastName, t.firstName),
    index("semble_patients_email_idx").on(t.email),
    index("semble_patients_dob_idx").on(t.dob),
    // Trigram indexes (pg_trgm) for the "contains" patient search.
    index("semble_patients_full_name_trgm_idx").using("gin", t.fullName.op("gin_trgm_ops")),
    index("semble_patients_email_trgm_idx").using("gin", t.email.op("gin_trgm_ops")),
    index("semble_patients_postcode_trgm_idx").using("gin", t.postcode.op("gin_trgm_ops")),
    index("semble_patients_phone_search_trgm_idx").using("gin", t.phoneSearch.op("gin_trgm_ops")),
    // Must match the "first last" expression in patientSearch() exactly.
    index("semble_patients_first_last_trgm_idx").using(
      "gin",
      sql`(coalesce(${t.firstName}, '') || ' ' || coalesce(${t.lastName}, '')) gin_trgm_ops`,
    ),
    // Exact phone lookups (call → patients, booking check). Queries must filter with
    // string_to_array(phone_search, ' ') && array[...] (or @> array[one number]) for this index to be used.
    // For many numbers at once, look each one up with @> (see semblePatientMatches): one && with hundreds
    // of numbers makes the planner scan every patient instead.
    index("semble_patients_phones_idx").using("gin", sql`string_to_array(${t.phoneSearch}, ' ')`),
  ],
);

export const sembleBookings = pgTable(
  "semble_bookings",
  {
    /** Semble booking id. */
    sembleId: text().primaryKey(),
    /** Semble patient id. Not a foreign key: a booking may arrive before its patient. */
    patientSembleId: text(),
    /** Patient name as Semble showed it on the booking. */
    patientName: text(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    endsAt: timestamp({ withTimezone: true }),
    /** Semble BookingStatus: pending | processing | confirmed | failed. */
    status: text(),
    /** Semble marks cancelled/removed bookings as deleted. */
    deleted: boolean().notNull().default(false),
    cancellationReason: text(),
    doctorName: text(),
    locationName: text(),
    appointmentTitle: text(),
    appointmentDurationMin: integer(),
    appointmentPrice: real(),
    reference: text(),
    billed: boolean(),
    sembleCreatedAt: timestamp({ withTimezone: true }),
    sembleUpdatedAt: timestamp({ withTimezone: true }),
    /**
     * Semble's onlineBookingPaymentStatus ("the payment status for online
     * bookings") and patientPortalCancellationNoticeHours ("the cancellation
     * notice of the Online Booking configuration that created the booking,
     * otherwise the patient portal setting"), as Semble sends them. Together they
     * show the booking source (see src/lib/booking-source.ts). Null = not read yet.
     */
    onlineBookingPaymentStatus: text(),
    cancellationNoticeHours: integer(),
    lastSyncedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
  },
  (t) => [
    index("semble_bookings_starts_at_idx").on(t.startsAt.desc()),
    index("semble_bookings_patient_idx").on(t.patientSembleId, t.startsAt.desc()),
    // All Calls analysis: bookings created since the start of the period (call → booking match).
    index("semble_bookings_created_idx").on(t.sembleCreatedAt),
  ],
);

export const sembleImportStatus = pgEnum("semble_import_status", ["not_started", "running", "completed"]);

/** Progress of the Semble sync. A single row (id = "default"). */
export const sembleSyncState = pgTable("semble_sync_state", {
  id: text().primaryKey().default("default"),
  /** Pauses the import and the polling for changes. */
  paused: boolean().notNull().default(false),

  /** Full patient import: Semble cursor = id of the last patient read. */
  patientsStatus: sembleImportStatus().notNull().default("not_started"),
  patientsCursor: text(),
  patientsPages: integer().notNull().default(0),
  patientsCompletedAt: timestamp({ withTimezone: true }),

  /** Full booking import: walks date windows from SEMBLE_BOOKINGS_FROM forward. */
  bookingsStatus: sembleImportStatus().notNull().default("not_started"),
  bookingsWindowStart: timestamp({ withTimezone: true }),
  bookingsPage: integer().notNull().default(1),
  bookingsPages: integer().notNull().default(0),
  bookingsCompletedAt: timestamp({ withTimezone: true }),

  /** Start time of the last successful poll for changed records. */
  lastPollFrom: timestamp({ withTimezone: true }),
  lastPollAt: timestamp({ withTimezone: true }),
  /** When the worker plans its next check for changes. */
  nextPollAt: timestamp({ withTimezone: true }),

  lastConnectionOkAt: timestamp({ withTimezone: true }),
  lastSuccessAt: timestamp({ withTimezone: true }),
  lastError: text(),
  lastErrorAt: timestamp({ withTimezone: true }),
  consecutiveErrors: integer().notNull().default(0),
  skippedRecords: integer().notNull().default(0),
  lastSkippedReason: text(),

  workerHeartbeatAt: timestamp({ withTimezone: true }),
  workerStatus: text(),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

/**
 * One line per thing the Semble worker did: each check for changes, each import
 * page, each error, worker start/stop and connection tests. Shown in
 * Settings → Semble → Sync log. Entries older than 90 days are removed by the worker.
 */
export const sembleSyncLog = pgTable(
  "semble_sync_log",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    /** poll | import_patients | import_bookings | error | worker | connection_test | booking_check */
    kind: text().notNull(),
    ok: boolean().notNull().default(true),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    finishedAt: timestamp({ withTimezone: true }),
    durationMs: integer(),
    patients: integer().notNull().default(0),
    bookings: integer().notNull().default(0),
    skipped: integer().notNull().default(0),
    /** Human-readable detail: page/window read, error message, … */
    detail: text(),
  },
  (t) => [index("semble_sync_log_started_idx").on(t.startedAt.desc()), index("semble_sync_log_kind_idx").on(t.kind, t.startedAt.desc())],
);
