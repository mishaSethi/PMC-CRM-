import { sql } from "drizzle-orm";
import { index, integer, pgTable, real, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { calls } from "./calls";

/**
 * Other clinics named on calls (Keywords → Competitors). Grok reads each call
 * transcript and lists every clinic, hospital, pharmacy or healthcare provider
 * named other than Private Medical Clinic (and the venues PMC itself works
 * from). Each clinic is stored once (by `nameKey`) and linked to every call
 * that mentions it, once per call.
 */

export const competitors = pgTable("competitors", {
  id: uuid().primaryKey().defaultRandom(),
  /** Display name, e.g. "Nuffield Health". */
  name: text().notNull(),
  /** Lower-case letters and digits only, used to avoid duplicates ("Nuffield-Health" = "nuffield health"). */
  nameKey: text().notNull().unique(),
  firstMentionedAt: timestamp({ withTimezone: true }),
  lastMentionedAt: timestamp({ withTimezone: true }),
  /**
   * Set by hand (Keywords → Competitors, drag a clinic between the lists):
   * "competitor" or "other". Its mentions were updated when it was moved, and
   * new mentions follow it (see competitors/detect). Null: as Grok decides.
   */
  kindOverride: text(),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

/** COMPETITOR_KINDS in modules/competitors/contract. */
export const competitorMentions = pgTable(
  "competitor_mentions",
  {
    id: uuid().primaryKey().defaultRandom(),
    competitorId: uuid()
      .notNull()
      .references(() => competitors.id, { onDelete: "cascade" }),
    callId: uuid()
      .notNull()
      .references(() => calls.id, { onDelete: "cascade" }),
    /** The words used on the call, exactly as transcribed (highlighted in the transcript). */
    mentionedAs: text().notNull(),
    /** competitor | own_gp | caller_organisation | other */
    kind: text().notNull().default("competitor"),
    /** caller | staff */
    saidBy: text(),
    /** One short sentence: why the clinic came up. */
    context: text(),
    /** The sentence from the transcript. */
    quote: text(),
    /** Call start time, copied for sorting. */
    callStartedAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("competitor_mentions_call_competitor_unique").on(t.callId, t.competitorId),
    index("competitor_mentions_competitor_idx").on(t.competitorId, t.callStartedAt),
    index("competitor_mentions_started_idx").on(t.callStartedAt),
  ],
);

/** One row per call that has been checked for competitor mentions (so each call is sent to Grok once). */
export const competitorScans = pgTable(
  "competitor_scans",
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
    mentions: integer().notNull().default(0),
    inputTokens: integer(),
    outputTokens: integer(),
    costUsd: real(),
    attempts: integer().notNull().default(1),
    lastError: text(),
    nextAttemptAt: timestamp({ withTimezone: true }),
    scannedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("competitor_scans_failed_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'failed'`)],
);
