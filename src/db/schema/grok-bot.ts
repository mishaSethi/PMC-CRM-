import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * One request sent to the Grok Bot routine (AI_TRANSPORT=grok-bot) and the
 * answer it posted back to /api/grok-bot/results. The transcript itself is not
 * kept here: only the answer, which the job (analysis, coaching, …) then reads
 * and saves in its own table, exactly as with the Grok API. Rows older than
 * 7 days are removed.
 */
export const grokBotRuns = pgTable(
  "grok_bot_runs",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Which job asked: call_analysis, call_coaching, … (the schema name). */
    job: text().notNull(),
    /** sent → received | failed | expired */
    status: text().notNull().default("sent"),
    result: jsonb(),
    error: text(),
    sentAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    receivedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index("grok_bot_runs_sent_at_idx").on(t.sentAt)],
);
