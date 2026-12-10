import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, real, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { calls } from "./calls";

/**
 * Appointment details said on a call (Call vs Semble booking check).
 *
 * Grok reads the call transcript and lists each appointment discussed, with the
 * date, time, service, practitioner and location as said. One row per call (the
 * call id is the key), so re-checking a call replaces its row and never creates
 * duplicates. The Semble side is not stored here: it is read from the CRM's
 * copy of Semble each time, so it is always current.
 */

/** One appointment discussed on the call. Every value is as said on the call; null when not said. */
export type CallAppointment = {
  /** booked = confirmed on the call; requested = asked for / offered but not confirmed; rescheduled = an existing booking moved; cancelled; existing = an existing booking talked about. */
  status: "booked" | "requested" | "rescheduled" | "cancelled" | "existing";
  patientName: string | null;
  /** YYYY-MM-DD, only when the day was clear from what was said. */
  date: string | null;
  dateAsSaid: string | null;
  /** HH:MM (24-hour), only when a specific time was said. */
  time: string | null;
  timeAsSaid: string | null;
  service: string | null;
  practitioner: string | null;
  location: string | null;
  /** The words on the call where the appointment was agreed or discussed. */
  quote: string | null;
};

export const callAppointmentChecks = pgTable(
  "call_appointment_checks",
  {
    callId: uuid()
      .primaryKey()
      .references(() => calls.id, { onDelete: "cascade" }),
    /** completed | failed */
    status: text().notNull(),
    /** worker | manual */
    source: text().notNull().default("worker"),
    model: text(),
    promptVersion: text(),
    appointments: jsonb().$type<CallAppointment[]>().notNull().default(sql`'[]'::jsonb`),
    inputTokens: integer(),
    outputTokens: integer(),
    costUsd: real(),
    attempts: integer().notNull().default(1),
    lastError: text(),
    nextAttemptAt: timestamp({ withTimezone: true }),
    checkedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("call_appointment_checks_failed_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'failed'`)],
);
