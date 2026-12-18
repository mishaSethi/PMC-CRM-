import "server-only";
import { onLogDay } from "@/lib/log-day";

import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { analysisLog, callAnalyses, externalProcessors } from "@/db/schema";
import { XAI_PROCESSOR } from "@/integrations/xai/client";
import type { CurrentUser } from "@/lib/auth/dal";
import { getEnv } from "@/lib/env";
import { callsScope, scopeWhere } from "@/modules/calls/service";
import { getAnalysisState, MAX_ATTEMPTS } from "./analyse";
import { OPPORTUNITY_LEVELS, OPPORTUNITY_MAX_SCORE, OPPORTUNITY_MIN_SCORE, type OpportunityLevel } from "./contract";

/** Read side of AI call analysis: Settings → Grok, the call popup and the Opportunities pages. */

const WORKER_STALE_MS = 5 * 60_000;

export async function getAnalysisDashboard(timeZone: string) {
  const db = getDb();
  const [state, [processor], counts, usage, totals] = await Promise.all([
    getAnalysisState(),
    db.select().from(externalProcessors).where(eq(externalProcessors.key, XAI_PROCESSOR)),
    db.execute(sql`
      select
        count(*) filter (where a.status = 'completed')::int as analysed,
        count(*) filter (where a.id is null or (a.status = 'failed' and a.attempts < ${MAX_ATTEMPTS}))::int as waiting,
        count(*) filter (where a.status = 'failed' and a.attempts >= ${MAX_ATTEMPTS})::int as gave_up
      from call_transcripts t
      left join call_analyses a on a.call_id = t.call_id
      where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
    `),
    db.execute(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(u.calls, 0)::int as calls, coalesce(u.cost, 0)::real as cost,
        coalesce(u.manual, 0)::int as manual, coalesce(u.tokens, 0)::int as tokens
      from generate_series((now() at time zone ${timeZone})::date - 29, (now() at time zone ${timeZone})::date, interval '1 day') d(day)
      left join (
        select (completed_at at time zone ${timeZone})::date as day, count(*) as calls, sum(cost_usd) as cost,
          count(*) filter (where source = 'manual') as manual, sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)) as tokens
        from call_analyses where status = 'completed' and completed_at >= now() - interval '31 days' group by 1
      ) u on u.day = d.day
      order by d.day desc
    `),
    db.execute(sql`
      select count(*)::int as calls, coalesce(sum(cost_usd), 0)::real as cost,
        coalesce(sum(cost_usd) filter (where completed_at >= date_trunc('month', now() at time zone ${timeZone}) at time zone ${timeZone}), 0)::real as month_cost,
        count(*) filter (where completed_at >= date_trunc('month', now() at time zone ${timeZone}) at time zone ${timeZone})::int as month_calls
      from call_analyses where status = 'completed'
    `),
  ]);
  const env = getEnv();
  const c = counts.rows[0] as { analysed: number; waiting: number; gave_up: number };
  return {
    state,
    approved: processor?.status === "approved",
    processorStatus: processor?.status ?? "not_reviewed",
    workerAlive: state.workerHeartbeatAt !== null && Date.now() - state.workerHeartbeatAt.getTime() < WORKER_STALE_MS,
    config: { enabled: env.AI_ANALYSIS_ENABLED, keySet: Boolean(env.XAI_API_KEY), baseUrl: env.XAI_BASE_URL, model: env.XAI_MODEL },
    counts: { analysed: c.analysed, waiting: c.waiting, gaveUp: c.gave_up },
    usage: usage.rows as { day: string; calls: number; cost: number; manual: number; tokens: number }[],
    totals: totals.rows[0] as { calls: number; cost: number; month_cost: number; month_calls: number },
  };
}

export const ANALYSIS_LOG_PAGE_SIZE = 25;

/** One page of the log for one day (clinic time). */
export async function listAnalysisLog(page: number, day: string, timeZone: string) {
  const rows = await getDb()
    .select()
    .from(analysisLog)
    .where(onLogDay(analysisLog.startedAt, day, timeZone))
    .orderBy(desc(analysisLog.startedAt), desc(analysisLog.id))
    .limit(ANALYSIS_LOG_PAGE_SIZE + 1)
    .offset((page - 1) * ANALYSIS_LOG_PAGE_SIZE);
  return { rows: rows.slice(0, ANALYSIS_LOG_PAGE_SIZE), hasMore: rows.length > ANALYSIS_LOG_PAGE_SIZE };
}

export async function getAnalysis(callId: string) {
  const [row] = await getDb().select().from(callAnalyses).where(eq(callAnalyses.callId, callId));
  return row ?? null;
}

export type CallAnalysisRow = NonNullable<Awaited<ReturnType<typeof getAnalysis>>>;

/**
 * Missed opportunities: answered calls the AI analysed that did not lead to a
 * confirmed booking, scored 1–100 by the AI. Each one has a priority level
 * from its score (OPPORTUNITY_LEVELS); `level` narrows the list to one of
 * them. Newest first. `counts` has every level for the same dates and reason,
 * so the level filters always show how many each holds.
 */
export async function listOpportunities(user: CurrentUser, opts: { level?: OpportunityLevel; start: Date | null; end: Date | null; reason?: string; page: number }) {
  const scope = callsScope(user);
  if (!scope) return null;
  const scopeSql = scopeWhere(user, scope);
  const band = opts.level ? OPPORTUNITY_LEVELS[opts.level] : { min: OPPORTUNITY_MIN_SCORE, max: OPPORTUNITY_MAX_SCORE };
  // Every opportunity in the period (and reason), whatever its level.
  const base = sql`
    a.status = 'completed' and calls.outcome = 'answered' and m.call_id is null
    ${opts.start ? sql`and calls.started_at >= ${opts.start}` : sql``} ${opts.end ? sql`and calls.started_at < ${opts.end}` : sql``}
    ${opts.reason ? sql`and a.primary_reason = ${opts.reason}` : sql``}
    ${scopeSql ? sql`and ${scopeSql}` : sql``}`;
  const where = sql`${base} and a.opportunity_score between ${band.min} and ${band.max}`;
  const L = OPPORTUNITY_LEVELS;
  const db = getDb();
  const [rows, totals, reasons, counts] = await Promise.all([
    db.execute(sql`
      select calls.id, calls.started_at, calls.direction, calls.from_number, calls.to_number, calls.from_name, calls.phone_line_name, calls.xelion_user_name, calls.duration_sec,
        a.opportunity_score, a.summary, a.primary_reason, a.service_requested, a.location_requested, a.caller_sentiment,
        a.result->'opportunity'->>'summary' as opportunity_summary, a.result->'opportunity'->>'recommendedAction' as next_action,
        l.id as lead_id, l.stage as lead_stage
      from call_analyses a
      join calls on calls.id = a.call_id
      left join call_booking_matches m on m.call_id = calls.id
      -- calls.customer_key is the same last-10-digits number, kept by the database (no per-row regex).
      left join leads l on l.phone_tail = calls.customer_key
        and l.stage not in ('won', 'lost')
      where ${where}
      order by calls.started_at desc
      limit 50 offset ${(opts.page - 1) * 50}
    `),
    db.execute(sql`select count(*)::int as n from call_analyses a join calls on calls.id = a.call_id left join call_booking_matches m on m.call_id = calls.id where ${where}`),
    // Reasons for the "why calls don't book" breakdown: every answered, unbooked call in the
    // period (all scores), or only the selected level's calls when a level is chosen.
    db.execute(sql`
      select r->>'category' as reason, count(*)::int as n
      from call_analyses a
      join calls on calls.id = a.call_id
      left join call_booking_matches m on m.call_id = calls.id,
      jsonb_array_elements(coalesce(a.result->'notBookedReasons', '[]'::jsonb)) r
      where a.status = 'completed' and calls.outcome = 'answered' and m.call_id is null
        ${opts.level ? sql`and a.opportunity_score between ${band.min} and ${band.max}` : sql``}
        ${opts.start ? sql`and calls.started_at >= ${opts.start}` : sql``} ${opts.end ? sql`and calls.started_at < ${opts.end}` : sql``}
        ${scopeSql ? sql`and ${scopeSql}` : sql``}
      group by 1 order by 2 desc
    `),
    db.execute(sql`
      select count(*) filter (where a.opportunity_score between ${L.priority.min} and ${L.priority.max})::int as priority,
        count(*) filter (where a.opportunity_score between ${L.medium.min} and ${L.medium.max})::int as medium,
        count(*) filter (where a.opportunity_score between ${L.low.min} and ${L.low.max})::int as low
      from call_analyses a join calls on calls.id = a.call_id left join call_booking_matches m on m.call_id = calls.id
      where ${base}`),
  ]);
  const c = counts.rows[0] as Record<OpportunityLevel, number>;
  return {
    rows: (rows.rows as Record<string, unknown>[]).map((r) => ({ ...r, started_at: new Date(r.started_at as string) })) as {
      id: string;
      started_at: Date;
      direction: string;
      from_number: string | null;
      to_number: string | null;
      from_name: string | null;
      phone_line_name: string | null;
      xelion_user_name: string | null;
      duration_sec: number | null;
      opportunity_score: number;
      summary: string;
      primary_reason: string | null;
      service_requested: string | null;
      location_requested: string | null;
      caller_sentiment: string | null;
      opportunity_summary: string | null;
      next_action: string | null;
      lead_id: string | null;
      lead_stage: string | null;
    }[],
    total: (totals.rows[0] as { n: number }).n,
    reasons: reasons.rows as { reason: string; n: number }[],
    counts: { all: c.priority + c.medium + c.low, priority: c.priority, medium: c.medium, low: c.low },
  };
}
