import { sql } from "drizzle-orm";
import { type AnyPgColumn, index, integer, pgTable, real, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { users } from "./access";
import { calls } from "./calls";

/**
 * The clinic's services (Keywords → Services). Names only for now; the
 * keywords used to spot each service in calls will be added later.
 * A row with no parent is a service category (e.g. "Private GP"); a row with
 * a parent is one of that category's services (e.g. "Video GP appointment").
 * The lists were taken from privatemedicalclinic.com and inserted by
 * migrations 0011 and 0012, once, so later edits and deletions are kept.
 */
export const services = pgTable(
  "services",
  {
    id: uuid().primaryKey().defaultRandom(),
    parentId: uuid().references((): AnyPgColumn => services.id, { onDelete: "cascade" }),
    name: text().notNull(),
    sortOrder: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  // The same name may appear under two categories (e.g. "Basic Screen"), but only once in each.
  (t) => [unique("services_parent_name_unique").on(t.parentId, t.name).nullsNotDistinct()],
);

/**
 * Services discussed on calls (Keywords → Services). Grok reads each call
 * transcript and lists every medical service talked about, by caller or staff:
 *   offered     – one the clinic provides (linked to its row in `services`)
 *   not_offered – one it does not provide ("Negative services"), by a short generic name
 * One row per service per call (unique on call + name key), so checking a call
 * again replaces its rows and a service is never counted twice for one call.
 */
export const serviceMentions = pgTable(
  "service_mentions",
  {
    id: uuid().primaryKey().defaultRandom(),
    callId: uuid()
      .notNull()
      .references(() => calls.id, { onDelete: "cascade" }),
    /** offered | not_offered */
    kind: text().notNull(),
    /** The clinic's service (or category) when offered. Kept as a name if the service is later removed. */
    serviceId: uuid().references(() => services.id, { onDelete: "set null" }),
    /** Display name: the clinic's service name, or the generic name of a service it does not offer (e.g. "MRI scan"). */
    name: text().notNull(),
    /** Lower-case letters and digits only (with the kind), so spellings of one service count together. */
    nameKey: text().notNull(),
    /** The words used on the call, exactly as transcribed. */
    mentionedAs: text().notNull(),
    /** caller | staff */
    saidBy: text(),
    /** The sentence from the transcript. */
    quote: text(),
    /** Call start time, copied for the period filters. */
    callStartedAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("service_mentions_call_key_unique").on(t.callId, t.nameKey),
    index("service_mentions_started_idx").on(t.callStartedAt),
    index("service_mentions_service_idx").on(t.serviceId),
  ],
);

/** One row per call checked for services (so each call is sent to Grok once). */
export const serviceScans = pgTable(
  "service_scans",
  {
    callId: uuid()
      .primaryKey()
      .references(() => calls.id, { onDelete: "cascade" }),
    /** completed | failed */
    status: text().notNull(),
    model: text(),
    promptVersion: text(),
    mentions: integer().notNull().default(0),
    inputTokens: integer(),
    outputTokens: integer(),
    costUsd: real(),
    attempts: integer().notNull().default(1),
    lastError: text(),
    nextAttemptAt: timestamp({ withTimezone: true }),
    scannedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("service_scans_failed_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'failed'`)],
);

/**
 * Services the clinic has reclassified by hand (Keywords → Services, drag a
 * service between Services and Negative services). Keyed by the service's
 * name key (serviceKey), so every spelling counts together. Moving a service
 * updates its existing mentions, and new calls checked by Grok follow this
 * decision (see keywords/detect), so the change is permanent.
 */
export const serviceClassifications = pgTable("service_classifications", {
  /** serviceKey(name): lower-case letters and digits only. */
  key: text().primaryKey(),
  /** offered | not_offered */
  kind: text().notNull(),
  /** Display name, as it was when moved. */
  name: text().notNull(),
  updatedBy: uuid().references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
});
