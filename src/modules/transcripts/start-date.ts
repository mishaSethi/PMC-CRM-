import { sql } from "drizzle-orm";

/**
 * Only calls made on or after the transcription start date (transcription_state.from_date,
 * shown in Settings → AssemblyAI). Every Grok job (analysis, coaching, competitors, services,
 * appointments) uses it so older calls are never sent, even if they were transcribed earlier.
 * Expects the call_transcripts table aliased as `t`. No "server-only" import: workers use it.
 */
export const FROM_START_DATE = sql`t.call_id in (select id from calls where started_at >= (select from_date from transcription_state where id = 1))`;
