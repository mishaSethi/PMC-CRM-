import { sql } from "drizzle-orm";
import { bigserial, boolean, check, date, index, integer, jsonb, pgEnum, pgTable, real, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./access";
import { calls } from "./calls";

/**
 * Call transcripts made by the transcription provider (AssemblyAI, EU).
 * One row per call. Recordings themselves are never stored: the audio is
 * streamed from Xelion into memory, sent for transcription and discarded.
 * Transcripts are kept (the clinic chose to retain them).
 */

export const transcriptStatus = pgEnum("transcript_status", ["completed", "failed", "no_recording"]);

/** One line of the conversation. role: who spoke, when known (stereo recordings). */
export type TranscriptTurn = { role: "staff" | "caller" | "unknown"; speaker: string; text: string; start: number; end: number; confidence: number };
export type TranscriptSentence = { role: "staff" | "caller" | "unknown"; text: string; start: number; end: number; sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE"; confidence: number };
export type TranscriptEntity = { type: string; text: string; start: number; end: number };

export const callTranscripts = pgTable(
  "call_transcripts",
  {
    id: uuid().primaryKey().defaultRandom(),
    callId: uuid()
      .notNull()
      .unique()
      .references(() => calls.id, { onDelete: "cascade" }),
    status: transcriptStatus().notNull(),
    /** "worker" (automatic), "manual" (Transcribe button) or "test". */
    source: text().notNull().default("worker"),
    requestedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    provider: text().notNull().default("assemblyai-eu"),
    providerTranscriptId: text(),
    model: text(),
    language: text(),
    /** "channels" = stereo, each person on their own channel (exact Staff/Caller); "speakers" = mono, split by voice. */
    speakerMode: text(),
    text: text(),
    turns: jsonb().$type<TranscriptTurn[]>(),
    sentences: jsonb().$type<TranscriptSentence[]>(),
    entities: jsonb().$type<TranscriptEntity[]>(),
    confidence: real(),
    audioSeconds: integer(),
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
  (t) => [index("call_transcripts_status_idx").on(t.status, t.nextAttemptAt), index("call_transcripts_completed_idx").on(t.completedAt)],
);

/** The transcription worker's state (a single row, id = 1). */
export const transcriptionState = pgTable(
  "transcription_state",
  {
    id: integer().primaryKey().default(1),
    paused: boolean().notNull().default(false),
    /** Calls from this day onwards are transcribed (the backlog starts here). */
    fromDate: date().notNull().default("2026-12-01"),
    workerHeartbeatAt: timestamp({ withTimezone: true }),
    workerStatus: text(),
    lastRunAt: timestamp({ withTimezone: true }),
    nextRunAt: timestamp({ withTimezone: true }),
    lastSuccessAt: timestamp({ withTimezone: true }),
    lastError: text(),
    lastErrorAt: timestamp({ withTimezone: true }),
    consecutiveErrors: integer().notNull().default(0),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [check("transcription_state_single_row", sql`${t.id} = 1`)],
);

/** History of the transcription worker and manual transcriptions (Settings → AssemblyAI). */
export const transcriptionLog = pgTable(
  "transcription_log",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    /** worker | round | manual | error | settings */
    kind: text().notNull(),
    ok: boolean().notNull().default(true),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    finishedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    durationMs: integer(),
    transcribed: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    audioSeconds: integer().notNull().default(0),
    detail: text(),
  },
  (t) => [index("transcription_log_started_idx").on(t.startedAt)],
);
