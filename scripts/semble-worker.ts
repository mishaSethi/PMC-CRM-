/**
 * Semble sync worker – a long-running process, separate from the web app.
 *
 *   npm run worker:semble                (on this PC)
 *   docker compose up -d semble-worker   (in Docker)
 *
 * It only READS from Semble (GraphQL queries); nothing in Semble is changed.
 * Loop:
 *   - does nothing while Semble is switched off (SEMBLE_ENABLED) or not
 *     approved in Settings → Semble, or while the sync is paused there;
 *   - polls Semble for changed patients and bookings every SEMBLE_POLL_INTERVAL_SECONDS;
 *   - while a full import is running, imports one page at a time (progress
 *     is saved, so a restart continues where it was);
 *   - after each poll, re-checks which calls led to a confirmed Semble booking
 *     (recent calls each time, all calls at start-up and every 6 hours). This
 *     only reads the CRM's own copy of Semble data.
 * Only one Semble worker runs at a time (PostgreSQL advisory lock).
 */
import { closeDb, getPool } from "@/db/client";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { SembleClient } from "@/integrations/semble/client";
import { errorReason, fetchMissingPatients, getSyncState, importStep, pollChanges, pruneLog, recordError, updateSyncState, writeLog } from "@/integrations/semble/sync";
import { getEnv } from "@/lib/env";
import { BOOKING_WINDOW_DAYS, verifyCallBookings } from "@/modules/booking-match/verify";

const IDLE_MS = 15_000;
const PAGE_GAP_MS = 1_000; // pause between import pages, to stay gentle on Semble's rate limits
const MAX_BACKOFF_MS = 10 * 60_000;
const LOCK_KEY = 784_311_002; // arbitrary constant identifying the Semble worker lock
const FULL_BOOKING_CHECK_MS = 6 * 60 * 60_000; // re-check every call (catches cancelled older bookings)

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
    console.log(`[semble-worker] ${signal} received, stopping…`);
    stopping = true;
    wake?.();
  });
}

const log = (msg: string) => console.log(`[semble-worker] ${new Date().toISOString()} ${msg}`);
const heartbeat = (status: string) => updateSyncState({ workerHeartbeatAt: new Date(), workerStatus: status });

async function main() {
  const env = getEnv();
  const lockClient = await getPool().connect();
  const { rows } = await lockClient.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK_KEY]);
  if (!rows[0]?.ok) {
    log("another Semble worker is already running – exiting.");
    lockClient.release();
    await closeDb();
    return;
  }
  log(`started (poll every ${env.SEMBLE_POLL_INTERVAL_SECONDS}s)`);
  await writeLog({ kind: "worker", startedAt: new Date(), detail: `Worker started – checks for changes every ${Math.round(env.SEMBLE_POLL_INTERVAL_SECONDS / 60)} min` }).catch(() => undefined);

  const client = new SembleClient();
  let lastPollAt = 0;
  let lastFullBookingCheck = 0;
  let backoff = 0;
  /** What the worker was doing when an error happened, for the log. */
  let phase = "starting";

  while (!stopping) {
    let phaseStartedAt = new Date();
    try {
      try {
        await assertProcessorApproved("semble");
      } catch (err) {
        if (!(err instanceof ProcessorNotApprovedError)) throw err;
        await heartbeat(
          err.reason === "disabled_by_environment"
            ? "Waiting: Semble is switched off (SEMBLE_ENABLED=false)"
            : "Waiting: Semble is not approved yet (Settings → Semble)",
        );
        await sleep(30_000);
        continue;
      }

      const state = await getSyncState();
      if (state.paused) {
        await heartbeat("Paused");
        await sleep(IDLE_MS);
        continue;
      }

      if (Date.now() - lastPollAt >= env.SEMBLE_POLL_INTERVAL_SECONDS * 1000) {
        phase = "checking for changes";
        phaseStartedAt = new Date();
        await heartbeat("Checking for changes");
        const r = await pollChanges(client);
        lastPollAt = Date.now();
        const nextPollAt = new Date(lastPollAt + env.SEMBLE_POLL_INTERVAL_SECONDS * 1000);
        await updateSyncState({ nextPollAt });
        await writeLog({
          kind: "poll",
          startedAt: phaseStartedAt,
          patients: r.patients,
          bookings: r.bookings,
          skipped: r.skipped,
          detail:
            `Checked for patients and bookings changed since ${r.since.toISOString().slice(0, 16).replace("T", " ")} UTC` +
            (r.lastSkipReason ? `. Skipped: ${r.lastSkipReason}` : ""),
        });
        await pruneLog();
        log(`poll: ${r.patients} patients, ${r.bookings} bookings, ${r.skipped} skipped`);

        // Bookings whose patient the CRM does not have yet: fetch those patients by Semble Patient ID.
        phaseStartedAt = new Date();
        const mp = await fetchMissingPatients(client);
        if (mp.found || mp.notFound) {
          await writeLog({
            kind: "poll",
            startedAt: phaseStartedAt,
            patients: mp.found,
            detail: `Fetched ${mp.found} patient${mp.found === 1 ? "" : "s"} that bookings referred to by Patient ID${mp.notFound ? ` (${mp.notFound} no longer in Semble)` : ""}${mp.waiting ? `, ${mp.waiting} more next round` : ""}`,
          });
          log(`missing patients: ${mp.found} fetched, ${mp.notFound} not in Semble, ${mp.waiting} waiting`);
        }

        // Booking verification (local tables only). Recent calls: a new booking can only
        // follow a call made within the booking window.
        phase = "matching calls with bookings";
        phaseStartedAt = new Date();
        await heartbeat("Matching calls with confirmed bookings");
        const full = Date.now() - lastFullBookingCheck >= FULL_BOOKING_CHECK_MS;
        const since = full ? null : new Date(Date.now() - (BOOKING_WINDOW_DAYS + 1) * 86400_000);
        const v = await verifyCallBookings(since);
        if (full) lastFullBookingCheck = Date.now();
        if (full || v.added || v.removed) {
          const n = (x: number) => x.toLocaleString("en-GB");
          await writeLog({
            kind: "booking_check",
            startedAt: phaseStartedAt,
            detail: `Booking check (${full ? "full" : "recent"}): ${n(v.checkedCalls)} calls checked, ${n(v.matched)} with a confirmed booking, +${n(v.added)} new, -${n(v.removed)} removed`,
          });
        }
        log(`booking check (${full ? "full" : "recent"}): ${v.matched} matched, +${v.added} / -${v.removed} in ${v.durationMs} ms`);
      }

      if (state.patientsStatus === "running" || state.bookingsStatus === "running") {
        await heartbeat(state.patientsStatus === "running" ? "Importing patients" : "Importing bookings");
        phase = state.patientsStatus === "running" ? "importing patients" : "importing bookings";
        phaseStartedAt = new Date();
        const step = await importStep(client);
        if (step) {
          await writeLog({ kind: step.kind, startedAt: phaseStartedAt, patients: step.patients, bookings: step.bookings, skipped: step.skipped, detail: step.detail });
        }
        if (!step?.more) log("full import finished or paused");
        backoff = 0;
        await sleep(PAGE_GAP_MS);
        continue;
      }

      backoff = 0;
      await heartbeat("Up to date – waiting for changes");
      await sleep(IDLE_MS);
    } catch (err) {
      backoff = Math.min(backoff ? backoff * 2 : 30_000, MAX_BACKOFF_MS);
      const reason = err instanceof Error && err.cause instanceof Error ? err.cause.message : err instanceof Error ? err.message.split("\n")[0] : String(err);
      log(`error (retrying in ${Math.round(backoff / 1000)}s): ${reason}`);
      await recordError(err).catch(() => undefined);
      await writeLog({ kind: "error", ok: false, startedAt: phaseStartedAt, detail: `Error while ${phase}: ${errorReason(err)}. Retrying in ${Math.round(backoff / 1000)} s.` }).catch(() => undefined);
      await updateSyncState({ nextPollAt: new Date(Date.now() + backoff) }).catch(() => undefined);
      // Wait in short steps and keep reporting in, so Settings does not show "Not running" during the wait.
      const retryAt = Date.now() + backoff;
      while (!stopping && Date.now() < retryAt) {
        await heartbeat(`Error – retrying in ${Math.ceil((retryAt - Date.now()) / 1000)}s`).catch(() => undefined);
        await sleep(Math.min(30_000, retryAt - Date.now()));
      }
    }
  }

  await heartbeat("Stopped").catch(() => undefined);
  await updateSyncState({ nextPollAt: null }).catch(() => undefined);
  await writeLog({ kind: "worker", startedAt: new Date(), detail: "Worker stopped" }).catch(() => undefined);
  await lockClient.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
  lockClient.release();
  await closeDb();
  log("stopped");
}

main().catch(async (err) => {
  console.error("[semble-worker] fatal:", err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
