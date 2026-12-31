/**
 * CRM automation worker – a long-running process, separate from the web app.
 *
 *   npm run worker:crm              (on this PC)
 *   docker compose up -d crm-worker (in Docker)
 *
 * Every minute, and at once when new call data arrives (a transcript completed,
 * calls imported, a booking matched – see listenForWork):
 *   1. Leads: creates a lead for each new missed call, moves leads forward
 *      (call-back attempted / contacted / won by a Semble booking) and fills in
 *      names from Semble or the AI analysis. Local tables only.
 *   2. AI analysis: sends new call transcripts (payment details blanked out)
 *      to Grok for a summary and opportunity analysis. Does nothing until
 *      Grok is switched on (AI_ANALYSIS_ENABLED), has a key, and is approved
 *      in Settings → Grok, or while it is paused there.
 *   3. Competitors: asks Grok which other clinics were named on each new
 *      transcribed call (Keywords → Competitors). Same switch and approval.
 *   3b. Services: which services each new transcribed call discussed, offered or
 *      not (Keywords → Services). Same switch and approval.
 *   4. Booking details said on calls (Semble → Call vs Booking).
 *   5. Staff coaching: coaching notes for each answered, transcribed call, then
 *      an overall summary per staff member (Staff → Coaching).
 * With the Grok Bot (AI_TRANSPORT=grok-bot), steps 2–5 run per call instead and
 * each call's jobs go to the Bot as one run (see combinedStep). While the Bot is
 * switched off the calls wait, and the worker tries again with a growing pause.
 * Only one CRM worker runs at a time (PostgreSQL advisory lock).
 */
import type { PoolClient } from "pg";
import { closeDb, getPool } from "@/db/client";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XAI_PROCESSOR } from "@/integrations/xai/client";
import { getEnv } from "@/lib/env";
import {
  analyseCall,
  analysisBacklog,
  callsNeedingAnalysis,
  getAnalysisState,
  pruneAnalysisLog,
  updateAnalysisState,
  writeAnalysisLog,
} from "@/modules/analysis/analyse";
import { callsNeedingCompetitorScan, competitorScanBacklog, scanCallForCompetitors } from "@/modules/competitors/detect";
import { callsNeedingServiceScan, scanCallForServices, serviceScanBacklog } from "@/modules/keywords/detect";
import { appointmentCheckBacklog, callsNeedingAppointmentCheck, checkCallAppointments } from "@/modules/appointments/extract";
import { syncLeads } from "@/modules/leads/sync";
import { callsNeedingCoaching, coachCall, coachingBacklog, staffNeedingSummary, summariseStaff } from "@/modules/coaching/coach";
import { generateJsonViaGrokBot } from "@/integrations/grok-bot/client";
import { runCombined } from "@/integrations/grok-bot/combine";

const INTERVAL_MS = 60_000;
const BATCH = 12;
const CONCURRENCY = 3;
/** Calls sent to the Grok Bot at the same time (one run each): well inside its 200 runs an hour. */
const BOT_CONCURRENCY = 2;
const MAX_BACKOFF_MS = 15 * 60_000;
const LOCK_KEY = 784_311_004; // arbitrary constant identifying the CRM worker lock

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

/**
 * New call data wakes the worker at once instead of at its next one-minute
 * round: the database sends a "crm_work" notification when a transcript is
 * completed, calls are imported or a call is matched to a booking (migration
 * 0021). A notification that arrives mid-round makes the next wait end at once.
 */
let workWaiting = false;
let idleWake: (() => void) | null = null;
const idle = (ms: number) =>
  workWaiting
    ? Promise.resolve(void (workWaiting = false))
    : new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(t);
          idleWake = null;
          wake = null;
          resolve();
        };
        const t = setTimeout(done, ms);
        idleWake = done;
        wake = done; // SIGTERM ends the wait too
      });
let listener: PoolClient | null = null;
async function listenForWork() {
  if (listener || stopping) return;
  try {
    const client = await getPool().connect();
    client.on("notification", () => {
      workWaiting = !idleWake;
      idleWake?.();
    });
    // A dropped connection is replaced on the next round; meanwhile the one-minute round still runs.
    client.on("error", (err) => {
      log(`notification listener lost: ${errorText(err)}`);
      if (listener === client) listener = null;
      client.release(err);
    });
    await client.query("LISTEN crm_work");
    listener = client;
  } catch (err) {
    log(`could not listen for new call data (checking every minute instead): ${errorText(err)}`);
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    console.log(`[crm-worker] ${signal} received, stopping…`);
    stopping = true;
    wake?.();
  });
}

const log = (msg: string) => console.log(`[crm-worker] ${new Date().toISOString()} ${msg}`);
const heartbeat = (status: string) => updateAnalysisState({ workerHeartbeatAt: new Date(), workerStatus: status });
const errorText = (err: unknown) => (err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message.split("\n")[0]!) : String(err));

/** Why AI analysis cannot run right now, or null. */
async function aiBlocked(): Promise<string | null> {
  try {
    await assertProcessorApproved(XAI_PROCESSOR);
  } catch (err) {
    if (!(err instanceof ProcessorNotApprovedError)) throw err;
    return err.reason === "disabled_by_environment" ? "AI analysis is switched off (AI_ANALYSIS_ENABLED=false)" : "Grok is not approved yet (Settings → Grok)";
  }
  const env = getEnv();
  if (env.AI_TRANSPORT === "grok-bot") {
    if (!env.GROK_BOT_WEBHOOK_URL || !env.GROK_BOT_WEBHOOK_KEY || !env.GROK_BOT_CALLBACK_SECRET) return "Grok Bot is not set up (GROK_BOT_WEBHOOK_URL, GROK_BOT_WEBHOOK_KEY, GROK_BOT_CALLBACK_SECRET)";
  } else if (!env.XAI_API_KEY) return "XAI_API_KEY is not set";
  if ((await getAnalysisState()).paused) return "AI analysis is paused";
  return null;
}

async function leadsStep() {
  const startedAt = new Date();
  try {
    const r = await syncLeads();
    await updateAnalysisState({ leadsSyncedAt: new Date() });
    const changes = r.created + r.joined + r.won + r.contacted + r.attempted;
    if (changes) {
      await writeAnalysisLog({
        kind: "leads",
        startedAt,
        detail: `Leads: ${r.created} new, ${r.joined} repeat missed calls, ${r.attempted} call-back attempted, ${r.contacted} contacted, ${r.won} won (booked). ${r.detailsUpdated} updated with names/AI details.`,
      });
      log(`leads: +${r.created} new, ${r.joined} joined, ${r.attempted} attempted, ${r.contacted} contacted, ${r.won} won`);
    }
  } catch (err) {
    log(`leads error: ${errorText(err)}`);
    await writeAnalysisLog({ kind: "error", ok: false, startedAt, detail: `Lead update failed: ${errorText(err)}` }).catch(() => undefined);
  }
}

/** Returns true when a full batch was analysed (more may be waiting). */
async function aiStep(): Promise<boolean> {
  const reason = await aiBlocked();
  if (reason) {
    await heartbeat(`Leads up to date. ${reason}.`);
    return false;
  }
  const startedAt = new Date();
  const ids = await callsNeedingAnalysis(BATCH);
  if (!ids.length) {
    await heartbeat("Up to date – waiting for new transcripts");
    await updateAnalysisState({ lastRunAt: startedAt, consecutiveErrors: 0, lastError: null });
    return false;
  }
  await heartbeat(`Analysing ${ids.length} call${ids.length === 1 ? "" : "s"} with Grok`);
  let analysed = 0;
  let failed = 0;
  let cost = 0;
  const problems: string[] = [];
  const queue = [...ids];
  let fatal: unknown = null;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length && !fatal && !stopping) {
        const id = queue.shift()!;
        try {
          const r = await analyseCall(id, { source: "worker" });
          cost += r.costUsd;
          if (r.status === "completed") analysed++;
          else {
            failed++;
            if (r.error && problems.length < 5) problems.push(r.error);
          }
        } catch (err) {
          fatal ??= err;
        }
      }
    }),
  );
  const backlog = await analysisBacklog();
  await writeAnalysisLog({
    kind: "round",
    ok: !fatal && failed === 0,
    startedAt,
    analysed,
    failed,
    costUsd: cost,
    detail: `Analysed ${analysed} of ${ids.length} calls ($${cost.toFixed(3)}). ${backlog.toLocaleString("en-GB")} still waiting.${problems.length ? ` Not analysed: ${[...new Set(problems)].join("; ")}` : ""}`,
  });
  log(`ai: ${analysed} analysed, ${failed} not, ${backlog} waiting, $${cost.toFixed(3)}`);
  if (fatal) throw fatal;
  await updateAnalysisState({ lastRunAt: startedAt, ...(analysed ? { lastSuccessAt: new Date() } : {}), consecutiveErrors: 0, lastError: null });
  return ids.length === BATCH;
}

/** Appointment details said on calls, for Semble → Call vs Booking (see modules/appointments). */
async function appointmentStep(): Promise<boolean> {
  if (await aiBlocked()) return false;
  const startedAt = new Date();
  const ids = await callsNeedingAppointmentCheck(BATCH);
  if (!ids.length) return false;
  let checked = 0;
  let found = 0;
  let failed = 0;
  let cost = 0;
  const queue = [...ids];
  let fatal: unknown = null;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length && !fatal && !stopping) {
        const id = queue.shift()!;
        try {
          const r = await checkCallAppointments(id, { source: "worker" });
          cost += r.costUsd;
          if (r.status === "completed") {
            checked++;
            found += r.appointments;
          } else failed++;
        } catch (err) {
          fatal ??= err;
        }
      }
    }),
  );
  const backlog = await appointmentCheckBacklog();
  await writeAnalysisLog({
    kind: "appointments",
    ok: !fatal && failed === 0,
    startedAt,
    analysed: checked,
    failed,
    costUsd: cost,
    detail: `Booking details: checked ${checked} of ${ids.length} calls, ${found} appointment${found === 1 ? "" : "s"} found ($${cost.toFixed(3)}). ${backlog.toLocaleString("en-GB")} still waiting.`,
  });
  log(`appointments: ${checked} checked, ${found} found, ${failed} failed, ${backlog} waiting`);
  if (fatal) throw fatal;
  return ids.length === BATCH;
}

/** Staff coaching per call, then any staff summaries that are due (see modules/coaching). Returns true when more calls are waiting. */
async function coachingStep(): Promise<boolean> {
  if (await aiBlocked()) return false;
  const startedAt = new Date();
  const ids = await callsNeedingCoaching(BATCH);
  let coached = 0;
  let failed = 0;
  let cost = 0;
  const queue = [...ids];
  let fatal: unknown = null;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length && !fatal && !stopping) {
        const id = queue.shift()!;
        try {
          const r = await coachCall(id, { source: "worker" });
          cost += r.costUsd;
          if (r.status === "completed") coached++;
          else failed++;
        } catch (err) {
          fatal ??= err;
        }
      }
    }),
  );
  if (ids.length) {
    const backlog = await coachingBacklog();
    await writeAnalysisLog({
      kind: "coaching",
      ok: !fatal && failed === 0,
      startedAt,
      analysed: coached,
      failed,
      costUsd: cost,
      detail: `Staff coaching: coached ${coached} of ${ids.length} calls (${cost.toFixed(3)}). ${backlog.toLocaleString("en-GB")} still waiting.`,
    });
    log(`coaching: ${coached} coached, ${failed} failed, ${backlog} waiting`);
  }
  if (fatal) throw fatal;
  // Summaries only once the calls are caught up, so each is written from a full set of notes.
  if (ids.length < BATCH) await staffSummaryStep();
  return ids.length === BATCH;
}

/** Overall coaching summaries for staff members that are due (two per round). */
async function staffSummaryStep() {
  if (stopping) return;
  for (const ref of await staffNeedingSummary(2)) {
    const at = new Date();
    const r = await summariseStaff(ref);
    await writeAnalysisLog({
      kind: "coaching",
      ok: r.status === "completed",
      startedAt: at,
      analysed: r.status === "completed" ? 1 : 0,
      failed: r.status === "failed" ? 1 : 0,
      costUsd: r.costUsd,
      detail: `Staff coaching summary (${r.calls} calls): ${r.status === "completed" ? "updated" : (r.error ?? "not done")}.`,
    });
    log(`coaching summary ${ref}: ${r.status}`);
  }
}

type BotJob = "analysis" | "competitors" | "services" | "booking" | "coaching";
const BOT_JOBS: { job: BotJob; due: (limit: number) => Promise<string[]>; run: (id: string) => Promise<{ status: string }> }[] = [
  { job: "analysis", due: callsNeedingAnalysis, run: (id) => analyseCall(id, { source: "worker" }) },
  { job: "competitors", due: callsNeedingCompetitorScan, run: (id) => scanCallForCompetitors(id, { source: "worker" }) },
  { job: "services", due: callsNeedingServiceScan, run: (id) => scanCallForServices(id) },
  { job: "booking", due: callsNeedingAppointmentCheck, run: (id) => checkCallAppointments(id, { source: "worker" }) },
  { job: "coaching", due: callsNeedingCoaching, run: (id) => coachCall(id, { source: "worker" }) },
];

/**
 * Grok Bot: every call that has any of the five jobs due gets them all in ONE Bot
 * run (see grok-bot/combine). Each job still checks and saves its own part, and
 * a job that fails is retried on a later round like before. A Bot that is
 * switched off or unreachable stops the round without marking any call.
 * Returns true when more calls may be waiting.
 */
async function combinedStep(): Promise<boolean> {
  const reason = await aiBlocked();
  if (reason) {
    await heartbeat(`Leads up to date. ${reason}.`);
    return false;
  }
  const startedAt = new Date();
  const lists = await Promise.all(BOT_JOBS.map((j) => j.due(BATCH)));
  const jobsByCall = new Map<string, BotJob[]>();
  lists.forEach((ids, i) => {
    for (const id of ids) jobsByCall.set(id, [...(jobsByCall.get(id) ?? []), BOT_JOBS[i]!.job]);
  });
  const calls = [...jobsByCall.keys()].slice(0, BATCH);
  if (!calls.length) {
    await heartbeat("Up to date – waiting for new transcripts");
    await updateAnalysisState({ lastRunAt: startedAt, consecutiveErrors: 0, lastError: null });
    await staffSummaryStep();
    return false;
  }
  await heartbeat(`Sending ${calls.length} call${calls.length === 1 ? "" : "s"} to the Grok Bot (one run per call)`);
  const done = Object.fromEntries(BOT_JOBS.map((j) => [j.job, 0])) as Record<BotJob, number>;
  let failedJobs = 0;
  let callsDone = 0;
  const queue = [...calls];
  let fatal: unknown = null;
  await Promise.all(
    Array.from({ length: BOT_CONCURRENCY }, async () => {
      while (queue.length && !fatal && !stopping) {
        const id = queue.shift()!;
        const jobs = BOT_JOBS.filter((j) => jobsByCall.get(id)!.includes(j.job));
        const results = await runCombined(
          jobs.map((j) => () => j.run(id)),
          (req) => generateJsonViaGrokBot(req),
        );
        results.forEach((r, i) => {
          if (r.status === "rejected") fatal ??= r.reason;
          else if (r.value.status === "completed") done[jobs[i]!.job]++;
          else if (r.value.status === "failed") failedJobs++;
        });
        if (results.every((r) => r.status === "fulfilled")) callsDone++;
      }
    }),
  );
  const backlog = await analysisBacklog();
  await writeAnalysisLog({
    kind: "round",
    ok: !fatal && failedJobs === 0,
    startedAt,
    analysed: done.analysis,
    failed: failedJobs,
    costUsd: 0,
    detail: `Grok Bot: ${callsDone} of ${calls.length} calls, one run each – analysis ${done.analysis}, competitors ${done.competitors}, services ${done.services}, booking details ${done.booking}, coaching ${done.coaching}${failedJobs ? `, ${failedJobs} job${failedJobs === 1 ? "" : "s"} to retry later` : ""}. ${backlog.toLocaleString("en-GB")} calls still waiting for analysis.`,
  });
  log(`grok-bot: ${callsDone}/${calls.length} calls, ${JSON.stringify(done)}, ${failedJobs} failed, ${backlog} waiting`);
  if (fatal) throw fatal;
  await updateAnalysisState({ lastRunAt: startedAt, ...(done.analysis ? { lastSuccessAt: new Date() } : {}), consecutiveErrors: 0, lastError: null });
  return calls.length === BATCH || lists.some((ids) => ids.length === BATCH);
}

/** Other clinics named on calls. Returns true when a full batch was checked (more may be waiting). */
/** Keywords → Services: which services each newly transcribed call discussed (each call checked once). */
async function serviceStep(): Promise<boolean> {
  if (await aiBlocked()) return false;
  const startedAt = new Date();
  const ids = await callsNeedingServiceScan(BATCH);
  if (!ids.length) return false;
  let checked = 0;
  let found = 0;
  let failed = 0;
  let cost = 0;
  const queue = [...ids];
  let fatal: unknown = null;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length && !fatal && !stopping) {
        const id = queue.shift()!;
        try {
          const r = await scanCallForServices(id);
          cost += r.costUsd;
          if (r.status === "completed") {
            checked++;
            found += r.mentions;
          } else failed++;
        } catch (err) {
          fatal ??= err;
        }
      }
    }),
  );
  const backlog = await serviceScanBacklog();
  await writeAnalysisLog({
    kind: "services",
    ok: !fatal && failed === 0,
    startedAt,
    analysed: checked,
    failed,
    costUsd: cost,
    detail: `Services: checked ${checked} of ${ids.length} calls, ${found} service mention${found === 1 ? "" : "s"} ($${cost.toFixed(3)}). ${backlog.toLocaleString("en-GB")} still waiting.`,
  });
  log(`services: ${checked} checked, ${found} found, ${failed} failed, ${backlog} waiting`);
  if (fatal) throw fatal;
  return ids.length === BATCH;
}

async function competitorStep(): Promise<boolean> {
  if (await aiBlocked()) return false;
  const startedAt = new Date();
  const ids = await callsNeedingCompetitorScan(BATCH);
  if (!ids.length) return false;
  let checked = 0;
  let found = 0;
  let failed = 0;
  let cost = 0;
  const queue = [...ids];
  let fatal: unknown = null;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length && !fatal && !stopping) {
        const id = queue.shift()!;
        try {
          const r = await scanCallForCompetitors(id, { source: "worker" });
          cost += r.costUsd;
          if (r.status === "completed") {
            checked++;
            found += r.mentions;
          } else failed++;
        } catch (err) {
          fatal ??= err;
        }
      }
    }),
  );
  const backlog = await competitorScanBacklog();
  await writeAnalysisLog({
    kind: "competitors",
    ok: !fatal && failed === 0,
    startedAt,
    analysed: checked,
    failed,
    costUsd: cost,
    detail: `Competitors: checked ${checked} of ${ids.length} calls, ${found} other clinic${found === 1 ? "" : "s"} named ($${cost.toFixed(3)}). ${backlog.toLocaleString("en-GB")} still waiting.`,
  });
  log(`competitors: ${checked} checked, ${found} found, ${failed} failed, ${backlog} waiting`);
  if (fatal) throw fatal;
  return ids.length === BATCH;
}

/** Grok Bot with one run per call (the default for the Bot; GROK_BOT_SEPARATE_RUNS=true sends one run per job). */
const combineForBot = () => {
  const env = getEnv();
  return env.AI_TRANSPORT === "grok-bot" && !env.GROK_BOT_SEPARATE_RUNS;
};

async function main() {
  const lockClient = await getPool().connect();
  const { rows } = await lockClient.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK_KEY]);
  if (!rows[0]?.ok) {
    log("another CRM worker is already running – exiting.");
    lockClient.release();
    await closeDb();
    return;
  }
  log("started");
  await writeAnalysisLog({ kind: "worker", startedAt: new Date(), detail: "CRM worker started – leads every minute, AI analysis when approved" }).catch(() => undefined);
  let backoff = 0;

  while (!stopping) {
    const startedAt = new Date();
    try {
      await listenForWork();
      await heartbeat("Updating leads");
      await leadsStep();
      let more: boolean;
      if (combineForBot()) more = await combinedStep();
      else {
        const moreAnalysis = await aiStep();
        const moreCompetitors = await competitorStep();
        const moreServices = await serviceStep();
        const moreAppointments = await appointmentStep();
        const moreCoaching = await coachingStep();
        more = moreAnalysis || moreCompetitors || moreServices || moreAppointments || moreCoaching;
      }
      // Again, so names and details the AI found on this round reach Leads straight away.
      await leadsStep();
      await pruneAnalysisLog();
      backoff = 0;
      if (more) continue;
      await idle(INTERVAL_MS);
    } catch (err) {
      backoff = Math.min(backoff ? backoff * 2 : 60_000, MAX_BACKOFF_MS);
      const reason = errorText(err);
      log(`error (AI analysis retrying in ${Math.round(backoff / 1000)}s): ${reason}`);
      const state = await getAnalysisState().catch(() => null);
      await updateAnalysisState({ lastError: reason, lastErrorAt: new Date(), consecutiveErrors: (state?.consecutiveErrors ?? 0) + 1 }).catch(() => undefined);
      await writeAnalysisLog({ kind: "error", ok: false, startedAt, detail: `${reason}. Retrying in ${Math.round(backoff / 1000)} s.` }).catch(() => undefined);
      // Keep leads up to date during the wait.
      const retryAt = Date.now() + backoff;
      while (!stopping && Date.now() < retryAt) {
        await heartbeat(`AI analysis error – retrying in ${Math.ceil((retryAt - Date.now()) / 1000)}s`).catch(() => undefined);
        await leadsStep();
        await sleep(Math.min(INTERVAL_MS, retryAt - Date.now()));
      }
    }
  }

  await heartbeat("Stopped").catch(() => undefined);
  await writeAnalysisLog({ kind: "worker", startedAt: new Date(), detail: "CRM worker stopped" }).catch(() => undefined);
  if (listener) {
    await listener.query("UNLISTEN crm_work").catch(() => undefined);
    listener.release();
    listener = null;
  }
  await lockClient.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
  lockClient.release();
  await closeDb();
  log("stopped");
}

main().catch(async (err) => {
  console.error("[crm-worker] fatal:", err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
