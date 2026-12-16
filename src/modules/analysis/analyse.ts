import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { analysisLog, analysisState, appSettings, callAnalyses } from "@/db/schema";
import { generateJson, XaiError } from "@/integrations/xai/client";
import { writeAudit } from "@/modules/audit/service";
import { redact, sensitiveTexts } from "@/modules/transcripts/redact";
import { ANALYSIS_JSON_SCHEMA, parseAnswer } from "./contract";

/**
 * AI analysis of one call's transcript with Grok (shared by the CRM worker and
 * the "Analyse call" button). No "server-only" import: the worker runs outside
 * Next.js. Payment details are blanked out before anything is sent.
 */

export const MAX_ATTEMPTS = 4;
const PROMPT_VERSION = "call-analysis-v2";

// ------------------------------------------------------------------ state & log

export type AnalysisStateRow = typeof analysisState.$inferSelect;

export async function getAnalysisState(): Promise<AnalysisStateRow> {
  const db = getDb();
  const [row] = await db.select().from(analysisState).where(eq(analysisState.id, 1));
  if (row) return row;
  await db.insert(analysisState).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(analysisState).where(eq(analysisState.id, 1)))[0]!;
}

export async function updateAnalysisState(values: Partial<Omit<AnalysisStateRow, "id">>): Promise<void> {
  await getDb().update(analysisState).set(values).where(eq(analysisState.id, 1));
}

export async function writeAnalysisLog(e: { kind: string; ok?: boolean; startedAt: Date; analysed?: number; failed?: number; costUsd?: number; detail?: string }) {
  const finishedAt = new Date();
  await getDb()
    .insert(analysisLog)
    .values({
      kind: e.kind,
      ok: e.ok ?? true,
      startedAt: e.startedAt,
      finishedAt,
      durationMs: finishedAt.getTime() - e.startedAt.getTime(),
      analysed: e.analysed ?? 0,
      failed: e.failed ?? 0,
      costUsd: e.costUsd ?? 0,
      detail: e.detail?.slice(0, 2000),
    });
}

export async function pruneAnalysisLog() {
  await getDb().delete(analysisLog).where(sql`${analysisLog.startedAt} < now() - interval '365 days'`);
}

async function setting<T>(key: string, fallback: T): Promise<T> {
  const [row] = await getDb().select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key));
  return (row?.value as T | undefined) ?? fallback;
}

// ------------------------------------------------------------------ which calls

/** Calls with a finished transcript and no analysis yet (or a failed one that is due again), newest first. */
export async function callsNeedingAnalysis(limit: number): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select t.call_id as id
    from call_transcripts t
    join calls c on c.id = t.call_id
    left join call_analyses a on a.call_id = t.call_id
    where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
      -- Same start date as transcription (Settings → AssemblyAI), so older calls are not analysed.
      and c.started_at >= (select from_date from transcription_state where id = 1)
      and (a.id is null or (a.status = 'failed' and a.attempts < ${MAX_ATTEMPTS} and coalesce(a.next_attempt_at, now()) <= now()))
    order by c.started_at desc
    limit ${limit}
  `);
  return (rows as { id: string }[]).map((r) => r.id);
}

export async function analysisBacklog(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    select count(*)::int as n
    from call_transcripts t
    join calls c on c.id = t.call_id
    left join call_analyses a on a.call_id = t.call_id
    where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
      and c.started_at >= (select from_date from transcription_state where id = 1)
      and (a.id is null or (a.status = 'failed' and a.attempts < ${MAX_ATTEMPTS}))
  `);
  return (rows[0] as { n: number }).n;
}

// ------------------------------------------------------------------ prompt

let contextCache: { at: number; text: string } | null = null;

/** The clinic's services and locations, so the AI uses the clinic's own names (refreshed hourly). */
async function clinicContext(): Promise<string> {
  if (contextCache && Date.now() - contextCache.at < 3600_000) return contextCache.text;
  const db = getDb();
  const [services, locations] = await Promise.all([
    db.execute(sql`
      select p.name as category, string_agg(s.name, '; ' order by s.name) as items
      from services p left join services s on s.parent_id = p.id
      where p.parent_id is null group by p.name order by p.name`),
    db.execute(sql`
      select distinct name from (
        select phone_line_name as name from calls where phone_line_name is not null and started_at >= now() - interval '120 days'
        union select location_name from semble_bookings where location_name is not null and starts_at >= now() - interval '365 days'
      ) l order by name`),
  ]);
  const text = [
    "CLINIC SERVICES (category: services):",
    ...(services.rows as { category: string; items: string | null }[]).map((r) => `- ${r.category}${r.items ? `: ${r.items}` : ""}`),
    "",
    "CLINIC LOCATIONS AND PHONE LINES:",
    ...(locations.rows as { name: string }[]).map((r) => `- ${r.name}`),
  ].join("\n");
  contextCache = { at: Date.now(), text };
  return text;
}

const SYSTEM = (context: string) => `You analyse phone calls to Private Medical Clinic, a private medical clinic in the UK (GP appointments, medicals such as DVLA and HGV, assessments, tests, treatments).
For each call you get the call facts from the phone system and the transcript, split into Staff (clinic) and Caller lines.
Return the analysis in the required JSON form.

Rules:
- Base everything only on the transcript and the call facts. Never invent names, dates, prices or services. Use null when something was not said.
- The transcript is automatic speech-to-text: fix obvious mishearings of clinic service and location names using the lists below.
- Use the exact service and location names from the lists when one fits.
- Staff introduce themselves by name; that is NOT the patient. The patient may be someone other than the caller (e.g. a child).
- "booking_outcome" and "booking_status": if the call facts say a confirmed booking was found in the practice system after the call, both are "booked". Otherwise "booked" only when staff clearly confirmed a specific appointment on the call. An appointment that was discussed but not confirmed (times offered, slot held, caller or clinic to call back to arrange it) is "pending" – never "booked".
- "patient": only details actually said on the call, as said. Never guess, complete or make up a name, date of birth, phone number, email or address; use null when a detail was not said or was unclear. A date of birth needs day, month and year. The caller's number from the phone system is NOT a detail said on the call.
- "not_booked_reasons": the real reasons a booking did not happen, most important first; use "call_handling" when staff did not offer a booking or handled the call poorly; use "other" with a clear detail for anything that does not fit.
- "opportunity.score": 0–100 likelihood the caller would book if the clinic follows up well. Booked calls, wrong numbers, suppliers, and calls about an existing booking score 0–10. A clear need with a fixable objection (price, timing, location) scores high.
- Write in short, plain British English for busy reception staff.
- Payment details have been removed from the transcript and appear as [hidden].

${context}`;

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

async function buildUserMessage(callId: string, timeZone: string): Promise<{ text: string; staffName: string | null; startedAt: Date } | null> {
  const { rows } = await getDb().execute(sql`
    select c.direction, c.outcome, c.started_at, c.duration_sec, c.phone_line_name, c.xelion_user_name,
      t.turns, t.entities,
      m.call_id is not null as booked, b.appointment_title, b.location_name, m.booking_starts_at
    from calls c
    join call_transcripts t on t.call_id = c.id and t.status = 'completed'
    left join call_booking_matches m on m.call_id = c.id
    left join semble_bookings b on b.semble_id = m.booking_semble_id
    where c.id = ${callId}
  `);
  const r = rows[0] as
    | {
        direction: string;
        started_at: Date;
        duration_sec: number | null;
        phone_line_name: string | null;
        xelion_user_name: string | null;
        turns: { role: string; text: string; start: number }[] | null;
        entities: { type: string; text: string; start: number; end: number }[] | null;
        booked: boolean;
        appointment_title: string | null;
        location_name: string | null;
        booking_starts_at: Date | null;
      }
    | undefined;
  if (!r || !r.turns?.length) return null;
  const secrets = sensitiveTexts(r.entities);
  const when = new Date(r.started_at).toLocaleString("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const facts = [
    `Direction: ${r.direction === "inbound" ? "incoming call to the clinic" : "outgoing call from the clinic"}`,
    `When: ${when}`,
    `Length: ${r.duration_sec ?? "?"} seconds`,
    `Clinic line / location: ${r.phone_line_name ?? "unknown"}`,
    `Answered by: ${r.xelion_user_name ?? "unknown"}`,
    r.booked
      ? `Practice system: a confirmed booking was made after this call${r.appointment_title ? ` – ${r.appointment_title}` : ""}${r.location_name ? ` at ${r.location_name}` : ""}.`
      : "Practice system: no confirmed booking found after this call (so far).",
  ];
  const role = (x: string) => (x === "staff" ? "Staff" : x === "caller" ? "Caller" : "Speaker");
  const lines = r.turns.map((u) => `[${role(u.role)} ${clock(u.start)}] ${redact(u.text, secrets)}`);
  return { text: `CALL FACTS\n${facts.join("\n")}\n\nTRANSCRIPT\n${lines.join("\n")}`, staffName: r.xelion_user_name, startedAt: new Date(r.started_at) };
}

// ------------------------------------------------------------------ analyse one call

export type AnalyseOutcome = { status: "completed" | "failed" | "skipped"; costUsd: number; error?: string };

/**
 * Analyses one call and saves the result. Problems with this call (unusable
 * answer) are saved on the call and returned; problems that affect every call
 * (key, approval, network, provider) are thrown so the caller can stop.
 */
export async function analyseCall(callId: string, opts: { source: "worker" | "manual"; userId?: string } = { source: "worker" }): Promise<AnalyseOutcome> {
  const db = getDb();
  const timeZone = await setting<string>("general.timezone", "Europe/London");
  const [previous] = await db.select({ attempts: callAnalyses.attempts }).from(callAnalyses).where(eq(callAnalyses.callId, callId));
  const attempts = (previous?.attempts ?? 0) + 1;
  const base = { callId, source: opts.source, requestedBy: opts.userId ?? null, attempts, provider: "xai" };

  const message = await buildUserMessage(callId, timeZone);
  if (!message) {
    await save({ ...base, status: "skipped", lastError: "No transcript to analyse" });
    return { status: "skipped", costUsd: 0, error: "No transcript to analyse" };
  }

  let answer: Awaited<ReturnType<typeof generateJson<unknown>>>;
  try {
    answer = await generateJson<unknown>({
      system: SYSTEM(await clinicContext()),
      user: message.text,
      schemaName: "call_analysis",
      schema: ANALYSIS_JSON_SCHEMA as unknown as Record<string, unknown>,
      cacheKey: PROMPT_VERSION,
    });
  } catch (err) {
    // An answer that could not be used is about this call; everything else stops the round.
    if (err instanceof XaiError && (/declined|no answer|valid JSON|did not finish/i.test(err.message) || err.status === 400)) {
      await save({ ...base, status: "failed", lastError: err.message, nextAttemptAt: new Date(Date.now() + 30 * 60_000 * 2 ** (attempts - 1)) });
      return { status: "failed", costUsd: 0, error: err.message };
    }
    throw err;
  }

  let result;
  try {
    result = parseAnswer(answer.data, { staffName: message.staffName, startedAt: message.startedAt });
  } catch {
    await save({ ...base, status: "failed", lastError: "Grok's answer did not have the expected fields", nextAttemptAt: new Date(Date.now() + 30 * 60_000) });
    return { status: "failed", costUsd: answer.usage.costUsd ?? 0, error: "Unexpected answer" };
  }

  await save({
    ...base,
    status: "completed",
    model: answer.model,
    result,
    summary: result.summary,
    opportunityScore: result.opportunity.score,
    opportunityLevel: result.opportunity.level,
    bookingOutcome: result.bookingOutcome,
    primaryReason: result.notBookedReasons[0]?.category ?? null,
    callerSentiment: result.sentiment.caller,
    serviceRequested: result.serviceRequested,
    locationRequested: result.locationRequested,
    inputTokens: answer.usage.inputTokens,
    outputTokens: answer.usage.outputTokens,
    costUsd: answer.usage.costUsd,
    lastError: null,
    nextAttemptAt: null,
    completedAt: new Date(),
  });
  await writeAudit(db, {
    actorType: opts.source === "manual" ? "user" : "integration",
    actorUserId: opts.userId ?? null,
    action: "call.analysed",
    entityType: "call",
    entityId: callId,
    metadata: { provider: "xai", model: answer.model, source: opts.source },
  });
  return { status: "completed", costUsd: answer.usage.costUsd ?? 0 };
}

async function save(values: typeof callAnalyses.$inferInsert) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the conflict target is not updated
  const { callId, ...rest } = values;
  await getDb().insert(callAnalyses).values(values).onConflictDoUpdate({ target: callAnalyses.callId, set: rest });
}
