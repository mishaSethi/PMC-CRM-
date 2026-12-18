import "server-only";
import { onLogDay } from "@/lib/log-day";

import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { callTranscripts, externalProcessors, transcriptionLog } from "@/db/schema";
import { ASSEMBLYAI_PROCESSOR } from "@/integrations/assemblyai/client";
import { getEnv } from "@/lib/env";
import { getTranscriptionState, MAX_ATTEMPTS, MIN_SECONDS, transcriptStorageMode } from "./transcribe";

/** Read side of call transcription: Settings → AssemblyAI and the call details popup. */

const WORKER_STALE_MS = 5 * 60_000;

export async function getTranscriptionDashboard(timeZone: string) {
  const db = getDb();
  const [state, storageMode, [processor], counts, usage, totals] = await Promise.all([
    getTranscriptionState(),
    transcriptStorageMode(),
    db.select().from(externalProcessors).where(eq(externalProcessors.key, ASSEMBLYAI_PROCESSOR)),
    db.execute(sql`
      select
        count(*)::int as eligible,
        count(*) filter (where t.status = 'completed')::int as transcribed,
        count(*) filter (where t.id is null or (t.status = 'failed' and t.attempts < ${MAX_ATTEMPTS}))::int as waiting,
        count(*) filter (where t.status = 'failed' and t.attempts >= ${MAX_ATTEMPTS})::int as gave_up,
        count(*) filter (where t.status = 'no_recording')::int as no_recording
      from calls c
      left join call_transcripts t on t.call_id = c.id
      where c.outcome = 'answered' and coalesce(c.duration_sec, 0) >= ${MIN_SECONDS}
        and c.started_at >= (select from_date from transcription_state where id = 1)
        and (c.recording_available or t.id is not null)
    `),
    db.execute(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day,
        coalesce(u.calls, 0)::int as calls, coalesce(u.seconds, 0)::int as seconds,
        coalesce(u.manual, 0)::int as manual, coalesce(f.failed, 0)::int as failed
      from generate_series((now() at time zone ${timeZone})::date - 29, (now() at time zone ${timeZone})::date, interval '1 day') d(day)
      left join (
        select (completed_at at time zone ${timeZone})::date as day, count(*) as calls, sum(audio_seconds) as seconds,
          count(*) filter (where source = 'manual') as manual
        from call_transcripts where status = 'completed' and completed_at >= now() - interval '31 days' group by 1
      ) u on u.day = d.day
      left join (
        select (updated_at at time zone ${timeZone})::date as day, count(*) as failed
        from call_transcripts where status = 'failed' and updated_at >= now() - interval '31 days' group by 1
      ) f on f.day = d.day
      order by d.day desc
    `),
    db.execute(sql`
      select
        count(*)::int as calls, coalesce(sum(audio_seconds), 0)::int as seconds,
        count(*) filter (where completed_at >= date_trunc('month', now() at time zone ${timeZone}) at time zone ${timeZone})::int as month_calls,
        coalesce(sum(audio_seconds) filter (where completed_at >= date_trunc('month', now() at time zone ${timeZone}) at time zone ${timeZone}), 0)::int as month_seconds,
        avg(confidence)::real as confidence,
        count(*) filter (where speaker_mode = 'channels')::int as stereo
      from call_transcripts where status = 'completed'
    `),
  ]);
  const env = getEnv();
  const c = counts.rows[0] as { eligible: number; transcribed: number; waiting: number; gave_up: number; no_recording: number };
  return {
    state,
    approved: processor?.status === "approved",
    processorStatus: processor?.status ?? "not_reviewed",
    workerAlive: state.workerHeartbeatAt !== null && Date.now() - state.workerHeartbeatAt.getTime() < WORKER_STALE_MS,
    config: {
      enabled: env.TRANSCRIPTION_ENABLED,
      keySet: Boolean(env.ASSEMBLYAI_API_KEY),
      xelionEnabled: env.XELION_ENABLED,
      storageMode,
      pollSeconds: env.TRANSCRIPTION_POLL_INTERVAL_SECONDS,
      region: processor?.dataRegion ?? "EU",
    },
    counts: { eligible: c.eligible, transcribed: c.transcribed, waiting: c.waiting, gaveUp: c.gave_up, noRecording: c.no_recording },
    usage: usage.rows as { day: string; calls: number; seconds: number; manual: number; failed: number }[],
    totals: totals.rows[0] as { calls: number; seconds: number; month_calls: number; month_seconds: number; confidence: number | null; stereo: number },
  };
}

export type TranscriptionDashboard = Awaited<ReturnType<typeof getTranscriptionDashboard>>;

export const TRANSCRIPTION_LOG_PAGE_SIZE = 25;

/** One page of the log for one day (clinic time). */
export async function listTranscriptionLog(page: number, day: string, timeZone: string) {
  const rows = await getDb()
    .select()
    .from(transcriptionLog)
    .where(onLogDay(transcriptionLog.startedAt, day, timeZone))
    .orderBy(desc(transcriptionLog.startedAt), desc(transcriptionLog.id))
    .limit(TRANSCRIPTION_LOG_PAGE_SIZE + 1)
    .offset((page - 1) * TRANSCRIPTION_LOG_PAGE_SIZE);
  return { rows: rows.slice(0, TRANSCRIPTION_LOG_PAGE_SIZE), hasMore: rows.length > TRANSCRIPTION_LOG_PAGE_SIZE };
}

/** The saved transcript of one call (access to the call is checked by the caller). */
export async function getTranscript(callId: string) {
  const [row] = await getDb().select().from(callTranscripts).where(eq(callTranscripts.callId, callId));
  return row ?? null;
}

export type CallTranscript = NonNullable<Awaited<ReturnType<typeof getTranscript>>>;
