import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./access";
import { timestamps } from "./_shared";

/**
 * Calls imported from Xelion (read-only copy of call metadata).
 *
 * Recordings are NOT stored: they are streamed from Xelion when someone presses
 * play. Values Xelion does not provide stay NULL; nothing is guessed.
 */

export const callDirection = pgEnum("call_direction", ["inbound", "outbound"]);

/**
 * Derived from Xelion's `status`:
 *   Answer -> answered, NoAnswer -> missed, Voicemail -> voicemail.
 * Outgoing calls carry no status in Xelion, so they are "outbound".
 * Anything else is "unknown" (the raw value is kept in xelion_status).
 */
export const callOutcome = pgEnum("call_outcome", ["answered", "missed", "voicemail", "outbound", "unknown"]);

export const calls = pgTable(
  "calls",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Xelion object id of the CallLog. Unique: the sync upserts on it, so a call is never stored twice. */
    xelionOid: text().notNull().unique(),
    xelionCallId: text(),
    xelionCallFlowId: text(),

    direction: callDirection().notNull(),
    outcome: callOutcome().notNull(),
    xelionStatus: text(),
    isExternal: boolean(),
    isVoicemail: boolean().notNull().default(false),
    isConference: boolean().notNull().default(false),

    /** Caller ("from") and receiver ("to") as Xelion reports them. */
    fromNumber: text(),
    fromName: text(),
    toNumber: text(),
    toName: text(),

    startedAt: timestamp({ withTimezone: true }).notNull(),
    answeredAt: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
    /** Xelion durationSec. */
    durationSec: integer(),
    onHoldSec: integer(),
    wrapUpSec: integer(),

    /** Xelion user who handled the call (UserProfile oid and name). */
    xelionUserRef: text(),
    xelionUserName: text(),
    phoneLineRef: text(),
    phoneLineName: text(),
    trunk: text(),
    /** CRM user, resolved through user_xelion_accounts. NULL until Xelion users are mapped. */
    assignedUserId: uuid().references(() => users.id, { onDelete: "set null" }),

    /** Xelion recordingStatus, e.g. "recorded" or "unknown". */
    recordingStatus: text(),
    recordingAvailable: boolean().notNull().default(false),
    /** Set when Xelion answered "no recording" (404) on a play attempt. */
    recordingCheckedAt: timestamp({ withTimezone: true }),

    /** Other Xelion fields worth keeping (transfer names, after-call type, …). */
    details: jsonb().$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),

    /**
     * Last 10 digits of the customer's number (the caller on incoming calls, the
     * number dialled on outgoing ones), kept by the database. Links a customer's
     * calls together quickly (missed call callbacks) without cleaning numbers per query.
     */
    customerKey: text().generatedAlwaysAs(
      sql`right(regexp_replace(coalesce(case when direction = 'inbound' then from_number else to_number end, ''), '[^0-9]', '', 'g'), 10)`,
    ),

    xelionLastModified: timestamp({ withTimezone: true }),
    lastSyncedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
  },
  (t) => [
    // (started_at, id): the call lists sort on both, so the newest page is read straight from the index.
    index("calls_started_at_idx").on(t.startedAt.desc(), t.id.desc()),
    index("calls_from_number_idx").on(t.fromNumber),
    index("calls_to_number_idx").on(t.toNumber),
    index("calls_assigned_user_idx").on(t.assignedUserId, t.startedAt.desc()),
    index("calls_outcome_idx").on(t.outcome, t.startedAt.desc(), t.id.desc()),
    // A customer's calls in time order (missed call callbacks).
    index("calls_customer_key_idx").on(t.customerKey, t.startedAt.desc()),
    index("calls_xelion_user_idx").on(t.xelionUserRef),
    // Trigram indexes (pg_trgm) for the "contains" search on Leads / Missed Calls.
    index("calls_from_number_trgm_idx").using("gin", t.fromNumber.op("gin_trgm_ops")),
    index("calls_to_number_trgm_idx").using("gin", t.toNumber.op("gin_trgm_ops")),
    index("calls_from_name_trgm_idx").using("gin", t.fromName.op("gin_trgm_ops")),
    index("calls_to_name_trgm_idx").using("gin", t.toName.op("gin_trgm_ops")),
    index("calls_xelion_user_name_trgm_idx").using("gin", t.xelionUserName.op("gin_trgm_ops")),
    // Calls with a Semble patient (patient popup): last 10 digits of each number.
    // Must match the expression in getPatientDetail() exactly.
    index("calls_from_tail_idx").on(sql`right(regexp_replace(coalesce(${t.fromNumber}, ''), '[^0-9]', '', 'g'), 10)`),
    index("calls_to_tail_idx").on(sql`right(regexp_replace(coalesce(${t.toNumber}, ''), '[^0-9]', '', 'g'), 10)`),
  ],
);

export const xelionHistoricalStatus = pgEnum("xelion_historical_status", ["not_started", "running", "completed"]);

/**
 * Progress of the Xelion sync. A single row (id = "default"), written by the
 * worker and by the Settings → Xelion screen.
 */
export const xelionSyncState = pgTable("xelion_sync_state", {
  id: text().primaryKey().default("default"),
  /** Pauses both the historical import and the polling for new calls. */
  paused: boolean().notNull().default(false),

  historicalStatus: xelionHistoricalStatus().notNull().default("not_started"),
  /** Xelion paging cursor: the next historical page is fetched "before" this oid. */
  historicalCursor: text(),
  historicalStartedAt: timestamp({ withTimezone: true }),
  historicalCompletedAt: timestamp({ withTimezone: true }),
  historicalPages: integer().notNull().default(0),
  /** Date of the oldest communication Xelion holds (from the connection test), for the progress bar. */
  oldestAvailableAt: timestamp({ withTimezone: true }),
  newestAvailableAt: timestamp({ withTimezone: true }),

  /** Start time of the last successful poll for new/changed calls (UTC). */
  lastPollFrom: timestamp({ withTimezone: true }),
  lastPollAt: timestamp({ withTimezone: true }),
  /** When the worker plans its next check for new calls (shown in the sync log). */
  nextPollAt: timestamp({ withTimezone: true }),

  lastConnectionOkAt: timestamp({ withTimezone: true }),
  lastSuccessAt: timestamp({ withTimezone: true }),
  lastError: text(),
  lastErrorAt: timestamp({ withTimezone: true }),
  consecutiveErrors: integer().notNull().default(0),
  /** Records Xelion sent that could not be read (skipped, not retried automatically). */
  skippedRecords: integer().notNull().default(0),
  lastSkippedReason: text(),

  /** After a rejected username/password, password logins pause until this time (avoids locking the account). */
  loginBlockedUntil: timestamp({ withTimezone: true }),
  lastLoginError: text(),

  workerHeartbeatAt: timestamp({ withTimezone: true }),
  workerStatus: text(),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

/**
 * Xelion sessions created by the CRM, kept so a restart reuses the session
 * instead of logging in again (Xelion refuses a second login in the same
 * "user space"). Tokens are encrypted with a key derived from XELION_PASSWORD.
 */
export const xelionSessions = pgTable("xelion_sessions", {
  userSpace: text().primaryKey(),
  tokenEncrypted: text().notNull(),
  renewalTokenEncrypted: text(),
  validUntil: timestamp({ withTimezone: true }),
  ...timestamps,
});

/**
 * One line per thing the Xelion sync did: each check for new/changed calls,
 * each history page, each sign-in or session renewal, each connection test,
 * each error and each worker start/stop/state change. Shown in
 * Settings → Xelion sync log. Entries older than 90 days are removed by the worker.
 */
export const xelionSyncLog = pgTable(
  "xelion_sync_log",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    /** poll | history | connection_test | login | renew | error | worker */
    kind: text().notNull(),
    ok: boolean().notNull().default(true),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    finishedAt: timestamp({ withTimezone: true }),
    durationMs: integer(),
    /** For polls: calls changed in Xelion since this time were requested. */
    windowFrom: timestamp({ withTimezone: true }),
    pages: integer().notNull().default(0),
    /** Items Xelion returned (calls plus non-call items). */
    received: integer().notNull().default(0),
    inserted: integer().notNull().default(0),
    updated: integer().notNull().default(0),
    skipped: integer().notNull().default(0),
    /** Non-call items (chats, e-mail) that were ignored. */
    ignored: integer().notNull().default(0),
    /** Start time of the oldest and newest call in this batch. */
    oldestCallAt: timestamp({ withTimezone: true }),
    newestCallAt: timestamp({ withTimezone: true }),
    /** Human-readable detail: error message, worker state, … Never contains tokens or passwords. */
    detail: text(),
  },
  (t) => [index("xelion_sync_log_started_idx").on(t.startedAt.desc()), index("xelion_sync_log_kind_idx").on(t.kind, t.startedAt.desc())],
);
