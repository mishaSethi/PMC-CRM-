import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { grokBotRuns } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { XaiError, type XaiUsage } from "@/integrations/xai/client";

/**
 * Grok Bot transport (AI_TRANSPORT=grok-bot). Stores one job – the same system
 * instructions, call text and JSON schema the Grok API would get – in grok_bot_runs
 * and wakes a Grok Bot routine through its Webhook trigger with a short message
 * (the webhook cuts long bodies short). The Bot fetches the job from
 * GET /api/grok-bot/results?run_id=…, then posts the answer back to the same
 * address. A 200 from the webhook only means "run accepted", so the answer is
 * awaited in grok_bot_runs.
 *
 * Missing settings throw a plain Error, which stops the round in every job.
 * Other errors are XaiError, worded like the API client's, so every job keeps its
 * own handling: "did not finish" / "valid JSON" fail just this call (retried
 * later), anything else (key, limit, network) stops the round.
 */

const POLL_MS = 2000;
const KEEP_DAYS = 7;

export const GROK_BOT_MODEL = "grok-bot";

function callbackUrl(): string {
  const env = getEnv();
  return env.GROK_BOT_CALLBACK_URL ?? `${env.APP_URL.replace(/\/$/, "")}/api/grok-bot/results`;
}

export async function generateJsonViaGrokBot<T>(opts: {
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
}): Promise<{ data: T; model: string; usage: XaiUsage; responseId: string | null }> {
  const env = getEnv();
  if (!env.GROK_BOT_WEBHOOK_URL || !env.GROK_BOT_WEBHOOK_KEY) throw new Error("GROK_BOT_WEBHOOK_URL and GROK_BOT_WEBHOOK_KEY must be set.");
  if (!env.GROK_BOT_CALLBACK_SECRET) throw new Error("GROK_BOT_CALLBACK_SECRET must be set, or the Bot's answers cannot come back.");

  const db = getDb();
  await db.delete(grokBotRuns).where(sql`${grokBotRuns.sentAt} < now() - make_interval(days => ${KEEP_DAYS})`);
  const [run] = await db
    .insert(grokBotRuns)
    .values({ job: opts.schemaName, request: { instructions: opts.system, input: opts.user, output_schema: opts.schema } })
    .returning({ id: grokBotRuns.id });
  const runId = run!.id;
  const replyTo = callbackUrl();

  let res: Response;
  try {
    res = await fetch(env.GROK_BOT_WEBHOOK_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${env.GROK_BOT_WEBHOOK_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        run_id: runId,
        job: opts.schemaName,
        job_url: `${replyTo}?run_id=${runId}`,
        reply_to: replyTo,
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    await markRun(runId, "failed", "Webhook not reachable");
    throw new XaiError(`Grok Bot webhook not reachable: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300) || "no detail";
    await markRun(runId, "failed", `Webhook HTTP ${res.status}`);
    // 400 would be about this request; keep it per call like the API client does.
    throw new XaiError(`Grok Bot webhook refused the run (HTTP ${res.status}): ${detail}`, res.status);
  }

  const deadline = Date.now() + env.GROK_BOT_TIMEOUT_SECONDS * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const [row] = await db.select({ status: grokBotRuns.status, result: grokBotRuns.result, error: grokBotRuns.error }).from(grokBotRuns).where(eq(grokBotRuns.id, runId));
    if (!row || row.status === "sent") continue;
    if (row.status === "failed") throw new XaiError(`Grok Bot did not finish the answer (${row.error ?? "the Bot reported an error"}).`);
    if (row.result === null || typeof row.result !== "object") throw new XaiError("Grok Bot's answer was not valid JSON.");
    return { data: row.result as T, model: GROK_BOT_MODEL, responseId: runId, usage: { inputTokens: 0, outputTokens: 0, costUsd: null } };
  }
  await markRun(runId, "expired", "No answer in time");
  throw new XaiError(`Grok Bot did not finish the answer in ${env.GROK_BOT_TIMEOUT_SECONDS} seconds.`);
}

async function markRun(id: string, status: "failed" | "expired", error: string) {
  await getDb().update(grokBotRuns).set({ status, error, request: null }).where(eq(grokBotRuns.id, id));
}
