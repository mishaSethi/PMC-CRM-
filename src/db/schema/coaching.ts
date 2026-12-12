import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, real, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { calls } from "./calls";

/**
 * Staff coaching (Staff → Coaching).
 *
 * call_coaching: Grok reads one answered call's transcript and writes coaching
 * notes for the staff member who handled it: what they said, what they could
 * have said instead, missed booking / service opportunities and what to improve.
 * Quotes are checked against the transcript before saving. One row per call
 * (the call id is the key), so coaching a call again replaces its notes.
 *
 * staff_coaching_summaries: an overall summary per staff member (Xelion user),
 * written by Grok from that person's call coaching notes: strengths, weaknesses
 * and recurring areas to improve. One row per staff member.
 */

export type CoachingMomentType = "missed_booking" | "missed_service" | "objection" | "information" | "rapport" | "closing" | "follow_up" | "other";

/** One moment on the call: what the staff member said, and what they could say instead. */
export type CoachingMoment = {
  type: CoachingMomentType;
  /** The caller's words just before, exactly as transcribed (null when not quoted / not found). */
  callerSaid: string | null;
  /** The key words the staff member said, exactly as transcribed (null when they said nothing useful / not found). */
  staffSaid: string | null;
  /** One short sentence they could say instead. */
  couldSay: string;
};

/** Short coaching notes for one call. */
export type CallCoachingNotes = {
  /** False when the call was not a conversation with a patient or enquirer (internal, supplier, wrong number, very short). */
  coachable: boolean;
  notCoachableReason: string | null;
  /** What happened on the call, in one or two short sentences. */
  summary: string;
  /** booked | interested_not_booked | not_interested | information_only | existing_patient_admin | other */
  outcome: string;
  /** What the caller showed interest in, in a few words. */
  callerInterest: string | null;
  /** 1–10: how well the call was handled. Null when not coachable. */
  score: number | null;
  /** One short line on what went well. */
  wentWell: string | null;
  /** The most important thing that could have been handled better (coaching-v4 onwards; missing on older notes). */
  improve?: string | null;
  /** At most two moments. */
  moments: CoachingMoment[];
  /** A booking or service the caller showed interest in that was not taken up, with the caller's words. */
  missedOpportunity: { what: string; callerSaid: string } | null;
  /** One short, practical tip. */
  tip: string | null;
  /** The five call-quality checks (coaching-v3 onwards; missing on older notes). Null when not coachable. */
  quality?: QualityChecks | null;
};

/** The call-quality checks, in the order shown. */
export type QualityCheckKey = "pricing" | "booking" | "objection" | "alternative" | "tone";
/** yes = done, no = not done, na = did not apply on this call (e.g. no objection was raised). */
export type QualityResult = "yes" | "no" | "na";
export type QualityChecks = Record<QualityCheckKey, { result: QualityResult; reason: string | null }>;

export const callCoaching = pgTable(
  "call_coaching",
  {
    callId: uuid()
      .primaryKey()
      .references(() => calls.id, { onDelete: "cascade" }),
    /** Xelion user who handled the call (calls.xelion_user_ref at coaching time). */
    staffRef: text(),
    /** completed | failed */
    status: text().notNull(),
    /** worker | manual */
    source: text().notNull().default("worker"),
    model: text(),
    promptVersion: text(),
    notes: jsonb().$type<CallCoachingNotes>(),
    /** Copied out of notes for sorting and averages. */
    score: integer(),
    /** 0–100: share of the quality checks that applied and were done. Null when none applied / not coachable / older notes. */
    qualityScore: integer(),
    coachable: boolean(),
    inputTokens: integer(),
    outputTokens: integer(),
    costUsd: real(),
    attempts: integer().notNull().default(1),
    lastError: text(),
    nextAttemptAt: timestamp({ withTimezone: true }),
    coachedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("call_coaching_staff_idx").on(t.staffRef, t.coachedAt),
    index("call_coaching_failed_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'failed'`),
  ],
);

/** A point in the overall summary, with examples from the staff member's calls. */
export type SummaryPoint = { point: string; detail: string; examples: { callId: string; quote: string | null }[] };

export type StaffCoachingSummary = {
  overview: string;
  strengths: SummaryPoint[];
  weaknesses: SummaryPoint[];
  /** Areas to improve that came up on several calls, most frequent first. */
  recurring: { area: string; calls: number; advice: string; suggestedPhrase: string | null; examples: { callId: string; quote: string | null }[] }[];
  /** The top things to work on next. */
  focus: string[];
};

export const staffCoachingSummaries = pgTable("staff_coaching_summaries", {
  staffRef: text().primaryKey(),
  staffName: text(),
  /** completed | failed */
  status: text().notNull(),
  model: text(),
  promptVersion: text(),
  summary: jsonb().$type<StaffCoachingSummary>(),
  /** Coached calls the summary is based on, and the newest of them. */
  callsUsed: integer().notNull().default(0),
  newestCallAt: timestamp({ withTimezone: true }),
  inputTokens: integer(),
  outputTokens: integer(),
  costUsd: real(),
  lastError: text(),
  generatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
});
