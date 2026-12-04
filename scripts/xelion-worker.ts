/**
 * Xelion sync worker – a long-running process, separate from the web app.
 *
 *   npm run worker                  (on this PC)
 *   docker compose up -d worker     (in Docker)
 *
 * Loop:
 *   - does nothing while Xelion is switched off (XELION_ENABLED) or not
 *     approved in Settings → Xelion, or while the sync is paused there;
 *   - polls Xelion for new/changed calls every XELION_POLL_INTERVAL_SECONDS;
 *   - while a historical import is running, imports one page of older calls
 *     at a time (the progress is saved, so a restart continues where it was).
 * Errors are recorded and retried with increasing waits; they never stop the loop.
 * Only one worker runs at a time (PostgreSQL advisory lock).
 */
import { closeDb, getPool } from "@/db/client";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XelionClient } from "@/integrations/xelion/client";
import { getSyncState, historicalStep, pollChanges, recordError, updateSyncState } from "@/integrations/xelion/sync";
import { pruneSyncLog, writeSyncLog } from "@/integrations/xelion/sync-log";
import { getEnv } from "@/lib/env";

const IDLE_MS = 10_000;
const PAGE_GAP_MS = 300; // pause between historical pages, to stay gentle on Xelion
const MAX_BACKOFF_MS = 5 * 60_000;
const LOCK_KEY = 784_311_001; // arbitrary constant identifying the Xelion worker lock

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
    console.log(`[xelion-worker] ${signal} received, stopping…`);
    stopping = true;
    wake?.();
  });
}

const log = (msg: string) => console.log(`[xelion-worker] ${new Date().toISOString()} ${msg}`);

const PRUNE_EVERY_MS = 24 * 3600_000;
let lastState: string | null = null;

/** Records the worker's state; a change of state (waiting, paused, …) is also written to the sync log. */
async function heartbeat(status: string, logAs?: string) {
  await updateSyncState({ workerHeartbeatAt: new Date(), workerStatus: status });
  if (logAs !== undefined && logAs !== lastState) {
    lastState = logAs;
    await writeSyncLog({ kind: "worker", startedAt: new Date(), detail: logAs });
  }
}

async function main() {
  const env = getEnv();
  const lockClient = await getPool().connect();
  const { rows } = await lockClient.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK_KEY]);
  if (!rows[0]?.ok) {
    log("another Xelion worker is already running – exiting.");
    lockClient.release();
    await closeDb();
    return;
  }
  log(`started (poll every ${env.XELION_POLL_INTERVAL_SECONDS}s)`);
  await writeSyncLog({ kind: "worker", startedAt: new Date(), detail: `Worker started – checks for new calls every ${env.XELION_POLL_INTERVAL_SECONDS} seconds` });
  let lastPruneAt = 0;

  const client = new XelionClient("worker");
  let lastPollAt = 0;
  let backoff = 0;

  while (!stopping) {
    try {
      try {
        await assertProcessorApproved("xelion");
      } catch (err) {
        if (!(err instanceof ProcessorNotApprovedError)) throw err;
        const why =
          err.reason === "disabled_by_environment"
            ? "Waiting: Xelion is switched off (XELION_ENABLED=false)"
            : "Waiting: Xelion is not approved yet (Settings → Xelion)";
        await updateSyncState({ nextPollAt: null });
        await heartbeat(why, why);
        await sleep(30_000);
        continue;
      }

      const state = await getSyncState();
      if (state.paused) {
        await updateSyncState({ nextPollAt: null });
        await heartbeat("Paused", "Sync paused in Settings → Xelion");
        await sleep(IDLE_MS);
        continue;
      }

      if (Date.now() - lastPollAt >= env.XELION_POLL_INTERVAL_SECONDS * 1000) {
        await heartbeat("Checking for new calls", "Running");
        const r = await pollChanges(client);
        lastPollAt = Date.now();
        await updateSyncState({ nextPollAt: new Date(lastPollAt + env.XELION_POLL_INTERVAL_SECONDS * 1000) });
        if (r.saved || r.skipped) log(`poll: ${r.inserted} new, ${r.updated} updated, ${r.skipped} skipped`);
      }

      if (Date.now() - lastPruneAt >= PRUNE_EVERY_MS) {
        lastPruneAt = Date.now();
        const removed = await pruneSyncLog();
        if (removed) log(`removed ${removed} sync log lines older than 90 days`);
      }

      if (state.historicalStatus === "running") {
        await heartbeat("Importing call history");
        const more = await historicalStep(client);
        if (!more) log("historical import finished or paused");
        backoff = 0;
        await sleep(PAGE_GAP_MS);
        continue;
      }

      backoff = 0;
      await heartbeat("Up to date – waiting for new calls");
      await sleep(IDLE_MS);
    } catch (err) {
      backoff = Math.min(backoff ? backoff * 2 : 15_000, MAX_BACKOFF_MS);
      const message = err instanceof Error ? err.message : String(err);
      log(`error (retrying in ${Math.round(backoff / 1000)}s): ${message}`);
      await recordError(err).catch(() => undefined);
      const retryAt = new Date(Date.now() + backoff);
      lastState = null;
      await updateSyncState({ nextPollAt: retryAt }).catch(() => undefined);
      await writeSyncLog({ kind: "error", ok: false, startedAt: new Date(), detail: `${message} – next attempt in ${Math.round(backoff / 1000)} seconds` });
      await heartbeat(`Error – retrying in ${Math.round(backoff / 1000)}s`).catch(() => undefined);
      await sleep(backoff);
    }
  }

  await heartbeat("Stopped").catch(() => undefined);
  await updateSyncState({ nextPollAt: null }).catch(() => undefined);
  await writeSyncLog({ kind: "worker", startedAt: new Date(), detail: "Worker stopped" });
  await lockClient.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
  lockClient.release();
  await closeDb();
  log("stopped");
}

main().catch(async (err) => {
  console.error("[xelion-worker] fatal:", err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
