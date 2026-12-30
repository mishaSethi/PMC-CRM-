/**
 * One-off Grok Bot run: sends the last N transcribed calls of one day through the
 * five Grok jobs (analysis, competitors, services, booking, coaching) using the
 * Grok Bot routine instead of the Grok API, so its results and plan usage can be checked.
 *
 *   AI_TRANSPORT=grok-bot GROK_BOT_BATCH_DAY=2026-12-29 GROK_BOT_BATCH_COUNT=30|all \
 *     node --import tsx scripts/grok-bot-batch.ts
 *
 * - Refuses to start unless AI_TRANSPORT=grok-bot: it never calls the Grok API.
 * - Before each job the call's current result row is kept (in grok_bot_runs, 7 days).
 *   If the Bot fails, that row is put back, so the normal worker does not redo the
 *   job with the Grok API; a call with no earlier result keeps the failure, retried in 7 days.
 * - Safe to restart: jobs already done by the Bot are skipped.
 * - When finished it stays idle (so a worker container does not run it again).
 */
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { analyseCall } from "@/modules/analysis/analyse";
import { scanCallForCompetitors } from "@/modules/competitors/detect";
import { scanCallForServices } from "@/modules/keywords/detect";
import { checkCallAppointments } from "@/modules/appointments/extract";
import { coachCall } from "@/modules/coaching/coach";

type Outcome = { status: string; error?: string };
const JOBS: { job: string; table: string; run: (id: string) => Promise<Outcome> }[] = [
  { job: "analysis", table: "call_analyses", run: (id) => analyseCall(id, { source: "manual" }) },
  { job: "competitors", table: "competitor_scans", run: (id) => scanCallForCompetitors(id, { source: "manual" }) },
  { job: "services", table: "service_scans", run: (id) => scanCallForServices(id) },
  { job: "booking", table: "call_appointment_checks", run: (id) => checkCallAppointments(id, { source: "manual" }) },
  { job: "coaching", table: "call_coaching", run: (id) => coachCall(id, { source: "manual" }) },
];
const SHOWN = /status|outcome|score|level|requested|reason|sentiment|count|coachable/;
const db = () => getDb();

/** A few headline values of a result row (no transcript text or names). */
function headline(row: Record<string, unknown> | null): string {
  if (!row) return "none";
  return Object.entries(row)
    .filter(([k, v]) => SHOWN.test(k) && !/last_error|prompt|requested_by/.test(k) && (v === null || typeof v !== "object"))
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
}

async function currentRow(table: string, callId: string): Promise<Record<string, unknown> | null> {
  const { rows } = await db().execute(sql`select to_jsonb(x) as r from ${sql.identifier(table)} x where call_id = ${callId}::uuid`);
  return (rows[0] as { r: Record<string, unknown> } | undefined)?.r ?? null;
}

async function marker(kind: "backup" | "done", callId: string, job: string): Promise<Record<string, unknown> | null | undefined> {
  const { rows } = await db().execute(sql`select result from grok_bot_runs where status = ${kind} and job = ${`${kind}:${callId}:${job}`} limit 1`);
  return rows.length ? ((rows[0] as { result: Record<string, unknown> | null }).result ?? null) : undefined;
}

async function putMarker(kind: "backup" | "done", callId: string, job: string, result: unknown) {
  await db().execute(sql`insert into grok_bot_runs (job, status, result) values (${`${kind}:${callId}:${job}`}, ${kind}, ${JSON.stringify(result)}::jsonb)`);
}

/** Puts the kept row back (or, with none, stops the normal worker retrying for 7 days). */
async function restore(table: string, callId: string, kept: Record<string, unknown> | null) {
  if (kept) {
    await db().transaction(async (tx) => {
      await tx.execute(sql`delete from ${sql.identifier(table)} where call_id = ${callId}::uuid`);
      await tx.execute(sql`insert into ${sql.identifier(table)} select * from jsonb_populate_record(null::${sql.identifier(table)}, ${JSON.stringify(kept)}::jsonb)`);
    });
  } else {
    await db().execute(sql`update ${sql.identifier(table)} set next_attempt_at = now() + interval '7 days' where call_id = ${callId}::uuid and status = 'failed'`);
  }
}

async function pickCalls(day: string, count: number): Promise<{ id: string; at: string }[]> {
  const { rows } = await db().execute(sql`
    select c.id, to_char(c.started_at at time zone 'Europe/London', 'HH24:MI') as at
    from calls c join call_transcripts t on t.call_id = c.id
    where (c.started_at at time zone 'Europe/London')::date = ${day}::date
      and t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
    order by c.started_at desc limit ${count}`);
  return rows as { id: string; at: string }[];
}

let stopReason: string | null = null;

async function runCall(n: number, call: { id: string; at: string }) {
  for (const { job, table, run } of JOBS) {
    if (stopReason) return;
    if ((await marker("done", call.id, job)) !== undefined) {
      console.log(JSON.stringify({ call: n, at: call.at, job, status: "already done by the Bot" }));
      continue;
    }
    let kept = await marker("backup", call.id, job);
    if (kept === undefined) {
      kept = await currentRow(table, call.id);
      await putMarker("backup", call.id, job, kept);
    }
    const t0 = Date.now();
    let out: Outcome;
    try {
      out = await run(call.id);
    } catch (err) {
      stopReason = err instanceof Error ? err.message : String(err);
      await restore(table, call.id, kept);
      console.log(JSON.stringify({ call: n, at: call.at, job, status: "stopped", error: stopReason }));
      return;
    }
    const seconds = Math.round((Date.now() - t0) / 1000);
    if (out.status === "failed") await restore(table, call.id, kept);
    else await putMarker("done", call.id, job, null);
    const after = out.status === "failed" ? kept : await currentRow(table, call.id);
    console.log(JSON.stringify({ call: n, at: call.at, job, status: out.status, seconds, error: out.error, before: headline(kept), after: headline(after) }));
  }
}

async function main() {
  const env = getEnv();
  if (env.AI_TRANSPORT !== "grok-bot") throw new Error("AI_TRANSPORT must be grok-bot: this run never uses the Grok API.");
  const day = process.env.GROK_BOT_BATCH_DAY ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Set GROK_BOT_BATCH_DAY=YYYY-MM-DD");
  // "all" = every transcribed call of the day.
  const count = process.env.GROK_BOT_BATCH_COUNT === "all" ? 1000 : Math.min(Math.max(Number(process.env.GROK_BOT_BATCH_COUNT ?? 30) || 30, 1), 1000);
  const parallel = Math.min(Math.max(Number(process.env.GROK_BOT_BATCH_PARALLEL ?? 3) || 3, 1), 5);

  const list = await pickCalls(day, count);
  console.log(`[grok-bot-batch] ${list.length} transcribed calls on ${day} (asked for the last ${count}); ${parallel} at a time`);
  const started = Date.now();
  let next = 0;
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      while (!stopReason && next < list.length) {
        const n = next++;
        await runCall(n + 1, list[n]!);
      }
    }),
  );
  const { rows } = await db().execute(sql`
    select status, count(*)::int as n, round(avg(extract(epoch from received_at - sent_at)))::int as avg_seconds
    from grok_bot_runs where status in ('received', 'failed', 'expired') and sent_at >= ${new Date(started).toISOString()} group by status`);
  console.log(`[grok-bot-batch] Bot runs: ${JSON.stringify(rows)}`);
  console.log(`[grok-bot-batch] ${stopReason ? `STOPPED: ${stopReason}` : "finished"} in ${Math.round((Date.now() - started) / 60000)} min. This worker can now be removed.`);
}

main()
  .catch((err) => console.error("[grok-bot-batch] ERROR", err instanceof Error ? err.message : err))
  .finally(() => {
    // Stay idle instead of exiting, so the container is not restarted and run again.
    setInterval(() => undefined, 1 << 30);
  });
