import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * One request sent to the Grok Bot routine (AI_TRANSPORT=grok-bot) and the
 * answer it posted back to /api/grok-bot/results. While a run waits, `request`
 * holds the job (instructions, call text, answer format) for the Bot to fetch,
 * because the webhook cuts long messages short; it is cleared once the run ends.
 * The job (analysis, coaching, …) saves the answer in its own table, exactly as
 * with the Grok API. Rows older than 7 days are removed.
 */
export const grokBotRuns = pgTable(
  "grok_bot_runs",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Which job asked: call_analysis, call_coaching, … (the schema name). */
    job: text().notNull(),
    /** sent → received | failed | expired */
    status: text().notNull().default("sent"),
    /** { instructions, input, output_schema } until the run ends, then null. */
    request: jsonb(),
    result: jsonb(),
    error: text(),
    sentAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    receivedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index("grok_bot_runs_sent_at_idx").on(t.sentAt)],
);
