import { sql } from "drizzle-orm";
import { bigserial, boolean, check, index, integer, jsonb, pgEnum, pgTable, real, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./access";
import { calls } from "./calls";

/**
 * AI analysis of call transcripts (Grok, xAI). One row per call. Only the
 * transcript (with payment details blanked out) and call facts are sent; the
 * structured answer is kept here. Nothing is sent until the processor is
 * approved in Settings → Grok.
 */

export const analysisStatus = pgEnum("analysis_status", ["completed", "failed", "skipped"]);

/** Why a call did not end in a booking (the AI picks one or more; see modules/analysis/contract). */
export type NotBookedReason = { category: string; detail: string };

export type CallAnalysisResult = {
  summary: string;
  callerType: string;
  intent: string;
  serviceRequested: string | null;
  locationRequested: string | null;
  bookingOutcome: string;
  /** booked | pending | not_booked (analyses made before this field existed have none). */
  bookingStatus?: string;
  notBookedReasons: NotBookedReason[];
  opportunity: { score: number; level: "high" | "medium" | "low" | "none"; summary: string; recommendedAction: string };
  followUp: { needed: boolean; promisedByStaff: boolean; due: string | null; note: string | null };
  sentiment: { caller: string; staff: string; reason: string };
  staffHandling: { score: number; offeredBooking: boolean; tookContactDetails: boolean; notes: string };
  /** Only what was said on the call; null when not said (never guessed). */
  patient: {
    name: string | null;
    dateOfBirth: string | null;
    email: string | null;
    callerRelation: string | null;
    phoneNumber?: string | null;
    address?: string | null;
    otherDetails?: string[];
  };
  competitorMentioned: string | null;
  keyQuotes: string[];
};

export const callAnalyses = pgTable(
  "call_analyses",
  {
    id: uuid().primaryKey().defaultRandom(),
    callId: uuid()
      .notNull()
      .unique()
      .references(() => calls.id, { onDelete: "cascade" }),
    status: analysisStatus().notNull(),
    /** worker | manual */
    source: text().notNull().default("worker"),
    requestedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    provider: text().notNull().default("xai"),
    model: text(),
    result: jsonb().$type<CallAnalysisResult>(),
    // Copied out of the result for filtering and sorting.
    summary: text(),
    opportunityScore: integer(),
    opportunityLevel: text(),
    bookingOutcome: text(),
    primaryReason: text(),
    callerSentiment: text(),
    serviceRequested: text(),
    locationRequested: text(),
    inputTokens: integer(),
    outputTokens: integer(),
    costUsd: real(),
    attempts: integer().notNull().default(1),
    lastError: text(),
    nextAttemptAt: timestamp({ withTimezone: true }),
    completedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("call_analyses_status_idx").on(t.status, t.nextAttemptAt),
    index("call_analyses_completed_idx").on(t.completedAt),
    index("call_analyses_score_idx").on(t.opportunityScore),
    index("call_analyses_reason_idx").on(t.primaryReason),
  ],
);

/** The CRM worker's AI-analysis state (a single row, id = 1). */
export const analysisState = pgTable(
  "analysis_state",
  {
    id: integer().primaryKey().default(1),
    paused: boolean().notNull().default(false),
    workerHeartbeatAt: timestamp({ withTimezone: true }),
    workerStatus: text(),
    leadsSyncedAt: timestamp({ withTimezone: true }),
    lastRunAt: timestamp({ withTimezone: true }),
    lastSuccessAt: timestamp({ withTimezone: true }),
    lastError: text(),
    lastErrorAt: timestamp({ withTimezone: true }),
    consecutiveErrors: integer().notNull().default(0),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [check("analysis_state_single_row", sql`${t.id} = 1`)],
);

/** History of AI analysis rounds and button presses (Settings → Grok). */
export const analysisLog = pgTable(
  "analysis_log",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    /** worker | round | manual | error | settings | leads */
    kind: text().notNull(),
    ok: boolean().notNull().default(true),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    finishedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    durationMs: integer(),
    analysed: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    costUsd: real().notNull().default(0),
    detail: text(),
  },
  (t) => [index("analysis_log_started_idx").on(t.startedAt)],
);
