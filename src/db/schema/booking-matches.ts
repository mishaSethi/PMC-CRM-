import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { calls } from "./calls";

/**
 * Booking verification: which calls led to a confirmed Semble booking.
 *
 * Kept in its own table so the imported call records are never changed. One
 * row per call at most (the call id is the key), so re-running the check never
 * creates duplicates. A call with no row here has no booking status (blank).
 * Filled by the Semble worker from the CRM's read-only copy of Semble data;
 * nothing is ever written to Semble.
 */
export const callBookingMatches = pgTable(
  "call_booking_matches",
  {
    callId: uuid()
      .primaryKey()
      .references(() => calls.id, { onDelete: "cascade" }),
    /** The confirmed Semble booking that followed the call. */
    bookingSembleId: text().notNull(),
    patientSembleId: text(),
    /** The customer's number as matched (national digits without the leading 0). */
    matchedPhone: text().notNull(),
    bookingCreatedAt: timestamp({ withTimezone: true }),
    bookingStartsAt: timestamp({ withTimezone: true }),
    /** When this match was first found, and when it was last confirmed by a check. */
    matchedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    verifiedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("call_booking_matches_booking_idx").on(t.bookingSembleId)],
);
