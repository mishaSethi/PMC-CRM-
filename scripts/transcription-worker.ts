/**
 * Call transcription worker – a long-running process, separate from the web app.
 *
 *   npm run worker:transcription                 (on this PC)
 *   docker compose up -d transcription-worker    (in Docker)
 *
 * Every TRANSCRIPTION_POLL_INTERVAL_SECONDS (default 3 min) it looks for
 * answered calls with a recording and no transcript (from the start date in
 * Settings → AssemblyAI) and transcribes them. While there is a backlog it
 * keeps going without waiting.
 *
 * Recordings are read from Xelion (GET only) into memory, sent to AssemblyAI
 * (EU) and discarded; only the transcript is saved. Does nothing while
 * transcription is switched off (TRANSCRIPTION_ENABLED), not approved, has no
 * API key, transcript storage is "Not stored", or it is paused in Settings.
 * Only one transcription worker runs at a time (PostgreSQL advisory lock).
 */
import { closeDb, getPool } from "@/db/client";
import { ASSEMBLYAI_PROCESSOR } from "@/integrations/assemblyai/client";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XelionClient } from "@/integrations/xelion/client";
import { getEnv } from "@/lib/env";
import {
  callsNeedingTranscript,
  getTranscriptionState,
  pruneTranscriptionLog,
  transcribeCall,
  transcriptBacklog,
  transcriptStorageMode,
  updateTranscriptionState,
  writeTranscriptionLog,
} from "@/modules/transcripts/transcribe";

const BATCH = 20;
const CONCURRENCY = 4;
const MAX_BACKOFF_MS = 15 * 60_000;
const LOCK_KEY = 784_311_003; // arbitrary constant identifying the transcription worker lock

let stopping = false;
let wake: (() => void) | null = null;
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(t);
      resolve();
    };
  });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    console.log(`[transcription-worker] ${signal} received, stopping…`);
    stopping = true;
    wake?.();
  });
}

const log = (msg: string) => console.log(`[transcription-worker] ${new Date().toISOString()} ${msg}`);
const heartbeat = (status: string) => updateTranscriptionState({ workerHeartbeatAt: new Date(), workerStatus: status });
const errorText = (err: unknown) => (err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message.split("\n")[0]!) : String(err));

/** Why the worker cannot transcribe right now, or null when it can. */
async function blocked(): Promise<string | null> {
  try {
    await assertProcessorApproved(ASSEMBLYAI_PROCESSOR);
  } catch (err) {
    if (!(err instanceof ProcessorNotApprovedError)) throw err;
    return err.reason === "disabled_by_environment"
      ? "Waiting: transcription is switched off (TRANSCRIPTION_ENABLED=false)"
      : "Waiting: AssemblyAI is not approved (Settings → AssemblyAI)";
  }
  if (!getEnv().ASSEMBLYAI_API_KEY) return "Waiting: ASSEMBLYAI_API_KEY is not set";
  if (!getEnv().XELION_ENABLED) return "Waiting: Xelion is switched off, so recordings cannot be read";
  if ((await transcriptStorageMode()) === "none") return "Waiting: transcript storage is set to “Not stored” (Settings → System)";
  if ((await getTranscriptionState()).paused) return "Paused";
  return null;
}

async function main() {
  const env = getEnv();
  const interval = env.TRANSCRIPTION_POLL_INTERVAL_SECONDS * 1000;
  const lockClient = await getPool().connect();
  const { rows } = await lockClient.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK_KEY]);
  if (!rows[0]?.ok) {
    log("another transcription worker is already running – exiting.");
    lockClient.release();
    await closeDb();
    return;
  }
  log(`started (checks every ${env.TRANSCRIPTION_POLL_INTERVAL_SECONDS}s)`);
  await writeTranscriptionLog({ kind: "worker", startedAt: new Date(), detail: `Worker started – checks for new calls every ${Math.round(env.TRANSCRIPTION_POLL_INTERVAL_SECONDS / 60)} min` }).catch(() => undefined);

  const xelion = new XelionClient("worker");
  let backoff = 0;

  while (!stopping) {
    const startedAt = new Date();
    try {
      const reason = await blocked();
      if (reason) {
        await heartbeat(reason);
        await updateTranscriptionState({ nextRunAt: null });
        await sleep(30_000);
        continue;
      }

      await heartbeat("Looking for calls to transcribe");
      const ids = await callsNeedingTranscript(BATCH);
      let transcribed = 0;
      let failed = 0;
      let audioSeconds = 0;
      const problems: string[] = [];

      if (ids.length) {
        await heartbeat(`Transcribing ${ids.length} call${ids.length === 1 ? "" : "s"}`);
        // A few at a time; an error that affects every call (key, network, provider) stops the batch.
        const queue = [...ids];
        let fatal: unknown = null;
        await Promise.all(
          Array.from({ length: CONCURRENCY }, async () => {
            while (queue.length && !fatal && !stopping) {
              const id = queue.shift()!;
              try {
                const r = await transcribeCall(xelion, id, { source: "worker" });
                if (r.status === "completed") {
                  transcribed++;
                  audioSeconds += r.audioSeconds;
                } else {
                  failed++;
                  if (r.error && problems.length < 5) problems.push(r.error);
                }
              } catch (err) {
                fatal ??= err;
              }
            }
          }),
        );
        const backlog = await transcriptBacklog();
        await writeTranscriptionLog({
          kind: "round",
          ok: !fatal && failed === 0,
          startedAt,
          transcribed,
          failed,
          audioSeconds,
          detail:
            `Transcribed ${transcribed} of ${ids.length} calls (${Math.round(audioSeconds / 60)} min of audio). ${backlog.toLocaleString("en-GB")} still waiting.` +
            (problems.length ? ` Not transcribed: ${[...new Set(problems)].join("; ")}` : ""),
        });
        log(`round: ${transcribed} transcribed, ${failed} not, ${backlog} waiting`);
        if (fatal) throw fatal;
      }

      await updateTranscriptionState({
        lastRunAt: startedAt,
        ...(transcribed ? { lastSuccessAt: new Date() } : {}),
        consecutiveErrors: 0,
        lastError: null,
      });
      await pruneTranscriptionLog();
      backoff = 0;

      // A full batch means there is more backlog: carry straight on.
      if (ids.length === BATCH) continue;
      const nextRunAt = new Date(Date.now() + interval);
      await updateTranscriptionState({ nextRunAt });
      await heartbeat("Up to date – waiting for new calls");
      await sleep(interval);
    } catch (err) {
      backoff = Math.min(backoff ? backoff * 2 : 60_000, MAX_BACKOFF_MS);
      const reason = errorText(err);
      log(`error (retrying in ${Math.round(backoff / 1000)}s): ${reason}`);
      const state = await getTranscriptionState().catch(() => null);
      await updateTranscriptionState({
        lastError: reason,
        lastErrorAt: new Date(),
        consecutiveErrors: (state?.consecutiveErrors ?? 0) + 1,
        nextRunAt: new Date(Date.now() + backoff),
      }).catch(() => undefined);
      await writeTranscriptionLog({ kind: "error", ok: false, startedAt, detail: `${reason}. Retrying in ${Math.round(backoff / 1000)} s.` }).catch(() => undefined);
      const retryAt = Date.now() + backoff;
      while (!stopping && Date.now() < retryAt) {
        await heartbeat(`Error – retrying in ${Math.ceil((retryAt - Date.now()) / 1000)}s`).catch(() => undefined);
        await sleep(Math.min(30_000, retryAt - Date.now()));
      }
    }
  }

  await heartbeat("Stopped").catch(() => undefined);
  await updateTranscriptionState({ nextRunAt: null }).catch(() => undefined);
  await writeTranscriptionLog({ kind: "worker", startedAt: new Date(), detail: "Worker stopped" }).catch(() => undefined);
  await lockClient.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
  lockClient.release();
  await closeDb();
  log("stopped");
}

main().catch(async (err) => {
  console.error("[transcription-worker] fatal:", err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
