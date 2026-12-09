/**
 * CRM automation worker – a long-running process, separate from the web app.
 *
 *   npm run worker:crm              (on this PC)
 *   docker compose up -d crm-worker (in Docker)
 *
 * Every minute:
 *   1. Leads: creates a lead for each new missed call, moves leads forward
 *      (call-back attempted / contacted / won by a Semble booking) and fills in
 *      names from Semble or the AI analysis. Local tables only.
 *   2. AI analysis: sends new call transcripts (payment details blanked out)
 *      to Grok for a summary and opportunity analysis. Does nothing until
 *      Grok is switched on (AI_ANALYSIS_ENABLED), has a key, and is approved
 *      in Settings → Grok, or while it is paused there.
 *   3. Competitors: asks Grok which other clinics were named on each new
 *      transcribed call (Keywords → Competitors). Same switch and approval.
 * Only one CRM worker runs at a time (PostgreSQL advisory lock).
 */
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
import { syncLeads } from "@/modules/leads/sync";

const INTERVAL_MS = 60_000;
const BATCH = 12;
const CONCURRENCY = 3;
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
  if (!getEnv().XAI_API_KEY) return "XAI_API_KEY is not set";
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

/** Other clinics named on calls. Returns true when a full batch was checked (more may be waiting). */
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
      await heartbeat("Updating leads");
      await leadsStep();
      const more = await aiStep();
      const moreCompetitors = await competitorStep();
      await pruneAnalysisLog();
      backoff = 0;
      if (more || moreCompetitors) continue;
      await sleep(INTERVAL_MS);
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
