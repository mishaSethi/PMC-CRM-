import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { callCoaching, staffCoachingSummaries, type CallCoachingNotes } from "@/db/schema";
import { generateJson, XaiError } from "@/integrations/xai/client";
import { redact, sensitiveTexts } from "@/modules/transcripts/redact";
import { FROM_START_DATE } from "@/modules/transcripts/start-date";
import { CALL_COACHING_JSON_SCHEMA, MOMENT_TYPES, OUTCOMES, parseCallCoaching, parseStaffSummary, QUALITY_CHECKS, qualityScore, squash, SUMMARY_JSON_SCHEMA } from "./contract";

/**
 * Staff coaching. Grok reads each answered call's transcript (payment details
 * blanked out) and writes coaching notes for the staff member who handled it;
 * then, from those notes, an overall summary per staff member. Shared by the CRM
 * worker and the buttons on the Coaching pages, so no "server-only" import.
 * Sending is gated like AI analysis (generateJson checks AI_ANALYSIS_ENABLED
 * and the Grok approval).
 */

export const MAX_COACH_ATTEMPTS = 4;
/**
 * v3 added the five call-quality checks; v4 adds "improve" (what could have been
 * handled better) and asks for no repeated points; v5 coaches every call a staff
 * member handled, however short and whoever was on the line; v6 also coaches calls
 * where nobody answered (voicemail, answering machine, silent line) on what the staff
 * member did; v7 coaches every call with anything on the recording, including one
 * where the staff member said nothing (e.g. hung up on a voicemail greeting).
 * Notes from v3–v7 are current (they are not coached again, which would cost a Grok
 * request per call), except the ones an older prompt left "not coachable".
 */
const CALL_PROMPT = "coaching-v7";
const CURRENT_PROMPTS = sql.raw(`('coaching-v3', 'coaching-v4', 'coaching-v5', 'coaching-v6', 'coaching-v7')`);
const SUMMARY_PROMPT = "coaching-summary-v2";
/** A staff member's summary needs this many coached calls … */
export const SUMMARY_MIN_CALLS = 3;
/** … and is based on at most this many of the newest. */
const SUMMARY_MAX_CALLS = 40;

/** Every transcribed call a staff member handled, whatever its length (anything was said on it). */
const WANTED = sql`
  t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
  and ${FROM_START_DATE}
  and c.xelion_user_ref is not null`;
/** Left "not coachable" by an older prompt: coached again now that every call is coached. */
const RECOACH = sql`(k.status = 'completed' and not k.coachable and k.prompt_version is distinct from ${CALL_PROMPT})`;

/** Calls to coach (not coached yet, or a failed attempt due again), newest first. */
export async function callsNeedingCoaching(limit: number): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select t.call_id as id
    from call_transcripts t
    join calls c on c.id = t.call_id
    left join call_coaching k on k.call_id = t.call_id
    where ${WANTED}
      and (
        k.call_id is null
        or (k.status = 'failed' and k.attempts < ${MAX_COACH_ATTEMPTS} and coalesce(k.next_attempt_at, now()) <= now())
        or (k.status = 'completed' and (k.prompt_version is null or k.prompt_version not in ${CURRENT_PROMPTS}))
        or ${RECOACH}
      )
    order by c.started_at desc
    limit ${limit}
  `);
  return (rows as { id: string }[]).map((r) => r.id);
}

export async function coachingBacklog(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    select count(*)::int as n
    from call_transcripts t
    join calls c on c.id = t.call_id
    left join call_coaching k on k.call_id = t.call_id
    where ${WANTED} and (k.call_id is null or (k.status = 'failed' and k.attempts < ${MAX_COACH_ATTEMPTS}) or (k.status = 'completed' and (k.prompt_version is null or k.prompt_version not in ${CURRENT_PROMPTS})) or ${RECOACH})
  `);
  return (rows[0] as { n: number }).n;
}

const CALL_SYSTEM = (services: string[]) => `You are an experienced, supportive call coach for the reception and booking team of Private Medical Clinic (PMC), a private medical clinic in the UK.
You read one phone call transcript and write SHORT, plain coaching notes for the staff member who handled it: what happened, and what they could have said at the moments that mattered most, to help convert more enquiries into bookings.

Rules:
- Base everything ONLY on this transcript. Never invent what was said, the caller's situation, prices, availability or clinic policies.
- "staff_said", "caller_said", "evidence" and strength quotes must be copied EXACTLY from the transcript (it is automatic speech-to-text: copy it as written, errors included). Use null rather than a quote that is not in the transcript.
- Suggested responses ("better_response", "suggestion") are words the staff member could say. Keep them natural, warm and British English. Do not promise specific prices, dates or clinical outcomes that were not mentioned on the call; phrase generally instead (e.g. "Let me check the earliest appointment for you").
- Do not give medical advice. Suggestions are about communication, booking and service.
- Keep it brief and sober: short plain sentences, no praise padding, no long explanations. Respect the word limits. At most 2 moments; none if the call was handled well.
- "summary" says what happened on the call (who wanted what, and how it ended), not how well it was handled.
- "went_well" and "improve" must be specific to THIS call (what was actually said or done), not generic advice. Null rather than a generic line.
- Never repeat a point: "improve", the moments, the missed opportunity and "tip" must each add something new. If the tip would only repeat a moment or "improve", set it to null.
- Quotes: copy only the key words (not whole speeches).
- Focus on: offering to book, handling concerns and price objections, asking questions to understand the need, explaining the relevant service clearly, taking contact details, agreeing a next step / follow-up, and closing the call.
- A "missed opportunity" needs the caller's own words showing interest that was not taken up (e.g. asked about a service but was not offered a booking). Otherwise set both its fields to null.
- Lines marked [Speaker] are from a recording where the side is not known: work out who is staff from what is said.
- Coach EVERY call the staff member handled, however short and whoever was on the line (patient, enquirer, wrong number, supplier, colleague, a call cut off after a few words). On a short or cut-off call, coach what was there: how they answered and greeted, how they responded, and how the call ended (e.g. whether they offered to call back). On a call that was not a patient enquiry, coach professionalism, clarity and how they handled or redirected it. Keep notes for very short calls very brief, use null where there is nothing to say, and do not invent a conversation that did not happen.
- When nobody answered or nobody spoke (voicemail, answering machine, call screener, automated menu, a silent or failed line), coach what the staff member did: on a silent line, how they greeted and checked the line before ending; on voicemail, whether they left a clear message (who they are, the clinic, why they called, how to call back) or should have. Quality checks that did not arise are not_applicable.
- If the staff member said nothing on the recording (e.g. an outgoing call that reached voicemail and was ended straight away), coach that: say what happened in "summary", and in "improve" what they could have done (e.g. leave a short message with their name, the clinic and a number to call back). Never invent what they said.
- Every call is coachable: set coachable = true. Only if the transcript holds no words at all, set coachable = false.

CALL-QUALITY CHECKS ("quality_checks"): answer each from the transcript only, with a short reason. Use not_applicable when the situation did not arise on this call; never mark a check "no" for something that did not come up.
${Object.values(QUALITY_CHECKS)
  .map((c) => `- ${c.label}: ${c.question} ${c.rule}`)
  .join("\n")}

CLINIC SERVICES (for context; only suggest a service if it fits what the caller said):
${services.map((s) => `- ${s}`).join("\n") || "- (none listed)"}`;

let servicesCache: { at: number; list: string[] } | null = null;

/** Semble appointment types booked in the last year. Refreshed every 10 minutes. */
async function clinicServices(): Promise<string[]> {
  if (servicesCache && Date.now() - servicesCache.at < 600_000) return servicesCache.list;
  const { rows } = await getDb().execute(sql`
    select appointment_title as name from semble_bookings
    where appointment_title is not null and starts_at >= now() - interval '365 days'
    group by 1 order by count(*) desc limit 120`);
  servicesCache = { at: Date.now(), list: (rows as { name: string }[]).map((r) => r.name) };
  return servicesCache.list;
}

export type CoachOutcome = { status: "completed" | "failed" | "skipped"; coachable: boolean; costUsd: number; error?: string };

/** Coaches one call and saves the notes (replacing earlier notes for the same call). */
export async function coachCall(callId: string, opts: { source: "worker" | "manual" } = { source: "worker" }): Promise<CoachOutcome> {
  const db = getDb();
  const { rows } = await db.execute(sql`
    select c.direction, c.xelion_user_ref, c.duration_sec, t.turns, t.entities, k.attempts
    from calls c
    join call_transcripts t on t.call_id = c.id and t.status = 'completed'
    left join call_coaching k on k.call_id = c.id
    where c.id = ${callId}
  `);
  const r = rows[0] as
    | {
        direction: string;
        xelion_user_ref: string | null;
        duration_sec: number | null;
        turns: { role: string; text: string }[] | null;
        entities: { type: string; text: string }[] | null;
        attempts: number | null;
      }
    | undefined;
  if (!r?.turns?.length) return { status: "skipped", coachable: false, costUsd: 0, error: "No transcript" };
  const attempts = opts.source === "manual" ? 1 : (r.attempts ?? 0) + 1;
  const secrets = sensitiveTexts(r.entities as never);
  const lines = r.turns.map((u) => ({ role: u.role, who: u.role === "staff" ? "Staff" : u.role === "caller" ? "Caller" : "Speaker", text: redact(u.text, secrets) }));
  const side = (role: string) => squash(lines.filter((l) => l.role === role).map((l) => l.text).join(" \n "));
  const sides = { staff: side("staff"), caller: side("caller"), all: squash(lines.map((l) => l.text).join(" \n ")) };

  const save = (values: Partial<typeof callCoaching.$inferInsert>) =>
    db
      .insert(callCoaching)
      .values({ callId, staffRef: r.xelion_user_ref, status: "completed", source: opts.source, attempts, promptVersion: CALL_PROMPT, coachedAt: new Date(), ...values })
      .onConflictDoUpdate({
        target: callCoaching.callId,
        set: {
          staffRef: sql`excluded.staff_ref`,
          status: sql`excluded.status`,
          source: sql`excluded.source`,
          model: sql`excluded.model`,
          promptVersion: sql`excluded.prompt_version`,
          notes: sql`excluded.notes`,
          score: sql`excluded.score`,
          qualityScore: sql`excluded.quality_score`,
          coachable: sql`excluded.coachable`,
          inputTokens: sql`excluded.input_tokens`,
          outputTokens: sql`excluded.output_tokens`,
          costUsd: sql`excluded.cost_usd`,
          attempts: sql`excluded.attempts`,
          lastError: sql`excluded.last_error`,
          nextAttemptAt: sql`excluded.next_attempt_at`,
          coachedAt: sql`excluded.coached_at`,
        },
      });

  let answer: Awaited<ReturnType<typeof generateJson<unknown>>>;
  try {
    answer = await generateJson<unknown>({
      system: CALL_SYSTEM(await clinicServices()),
      user: `Call: ${r.direction === "inbound" ? "incoming (the caller rang the clinic)" : "outgoing (the staff member rang the caller)"}, ${r.duration_sec ?? "?"} seconds\n\nTRANSCRIPT\n${lines.map((l) => `[${l.who}] ${l.text}`).join("\n")}`,
      schemaName: "call_coaching",
      schema: CALL_COACHING_JSON_SCHEMA as unknown as Record<string, unknown>,
      cacheKey: CALL_PROMPT,
    });
  } catch (err) {
    // Not approved / switched off: stop without marking the call, so it is coached once allowed.
    if (!(err instanceof XaiError)) throw err;
    if (err.status === 401 || err.status === 403 || err.message.includes("XAI_API_KEY")) throw err;
    await save({ status: "failed", lastError: err.message.slice(0, 500), nextAttemptAt: new Date(Date.now() + 30 * 60_000) });
    return { status: "failed", coachable: false, costUsd: 0, error: err.message };
  }

  let notes: CallCoachingNotes;
  try {
    notes = parseCallCoaching(answer.data, sides);
  } catch {
    await save({ status: "failed", model: answer.model, costUsd: answer.usage.costUsd, lastError: "Unexpected answer from Grok", nextAttemptAt: new Date(Date.now() + 30 * 60_000) });
    return { status: "failed", coachable: false, costUsd: answer.usage.costUsd ?? 0, error: "Unexpected answer" };
  }

  await save({
    status: "completed",
    model: answer.model,
    notes,
    score: notes.score,
    qualityScore: notes.coachable ? qualityScore(notes.quality) : null,
    coachable: notes.coachable,
    inputTokens: answer.usage.inputTokens,
    outputTokens: answer.usage.outputTokens,
    costUsd: answer.usage.costUsd,
    lastError: null,
    nextAttemptAt: null,
  });
  return { status: "completed", coachable: notes.coachable, costUsd: answer.usage.costUsd ?? 0 };
}

// ------------------------------------------------------------------ overall summary per staff member

/**
 * Staff members whose summary is due: at least SUMMARY_MIN_CALLS coached calls,
 * and no summary yet, or 5+ calls coached since it, or any new call and the
 * summary is a day old.
 */
export async function staffNeedingSummary(limit: number): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select k.staff_ref as ref
    from call_coaching k
    join calls c on c.id = k.call_id
    left join staff_coaching_summaries s on s.staff_ref = k.staff_ref
    where k.status = 'completed' and k.coachable and k.staff_ref is not null and k.prompt_version in ${CURRENT_PROMPTS}
    group by k.staff_ref, s.staff_ref, s.newest_call_at, s.generated_at, s.status, s.prompt_version
    having count(*) >= ${SUMMARY_MIN_CALLS}
      and (
        s.staff_ref is null
        or s.prompt_version is distinct from ${SUMMARY_PROMPT}
        or (s.status = 'failed' and s.generated_at < now() - interval '30 minutes')
        or count(*) filter (where c.started_at > s.newest_call_at) >= 5
        or (count(*) filter (where c.started_at > s.newest_call_at) > 0 and s.generated_at < now() - interval '1 day')
      )
    order by max(c.started_at) desc
    limit ${limit}
  `);
  return (rows as { ref: string }[]).map((r) => r.ref);
}

const SUMMARY_SYSTEM = `You are an experienced, supportive call coach for the reception and booking team of Private Medical Clinic (PMC), a private medical clinic in the UK.
You are given the coaching notes from one staff member's recent calls (each call has a reference such as C4). Write an overall coaching summary for this person.

Rules:
- Base everything ONLY on the notes given. Never invent calls, quotes or numbers.
- Strengths and weaknesses must be patterns, backed by examples (call references, and a quote copied exactly from that call's notes where useful).
- "recurring": areas to improve that came up on MORE THAN ONE call; "calls" = on how many of the given calls it came up (count honestly).
- Keep it SHORT and sober: plain sentences, respect the word limits, no padding. Constructive and practical, in British English; "overview" is about the staff member ("they"), "advice" and "focus" are direct advice.
- Suggested phrases are natural words the staff member could use; do not promise prices, dates or clinical outcomes.`;

function callLine(ref: string, startedAt: Date, n: CallCoachingNotes): string {
  const parts = [
    `${ref} · ${startedAt.toISOString().slice(0, 10)} · ${OUTCOMES[n.outcome as keyof typeof OUTCOMES] ?? n.outcome} · score ${n.score ?? "-"}/10`,
    `  Summary: ${n.summary}`,
    n.callerInterest ? `  Caller interested in: ${n.callerInterest}` : null,
    n.wentWell ? `  Went well: ${n.wentWell}` : null,
    n.improve ? `  Could improve: ${n.improve}` : null,
    ...n.moments.map((m) => `  ${MOMENT_TYPES[m.type]}:${m.callerSaid ? ` caller "${m.callerSaid}" →` : ""}${m.staffSaid ? ` staff said "${m.staffSaid}"` : " staff said nothing"} → could say: "${m.couldSay}"`),
    n.missedOpportunity ? `  Missed opportunity: ${n.missedOpportunity.what} (caller: "${n.missedOpportunity.callerSaid}")` : null,
    n.tip ? `  Tip: ${n.tip}` : null,
  ];
  return parts.filter(Boolean).join("\n");
}

export type SummaryOutcome = { status: "completed" | "failed" | "skipped"; calls: number; costUsd: number; error?: string };

/** Writes (or rewrites) the overall coaching summary of one staff member from their newest coached calls. */
export async function summariseStaff(staffRef: string): Promise<SummaryOutcome> {
  const db = getDb();
  const { rows } = await db.execute(sql`
    select k.call_id, k.notes, c.started_at, c.xelion_user_name
    from call_coaching k
    join calls c on c.id = k.call_id
    where k.staff_ref = ${staffRef} and k.status = 'completed' and k.coachable and k.prompt_version in ${CURRENT_PROMPTS}
    order by c.started_at desc
    limit ${SUMMARY_MAX_CALLS}
  `);
  const list = (rows as { call_id: string; notes: CallCoachingNotes; started_at: string; xelion_user_name: string | null }[]).map((x) => ({ ...x, startedAt: new Date(x.started_at) }));
  if (list.length < SUMMARY_MIN_CALLS) return { status: "skipped", calls: list.length, costUsd: 0, error: `Needs at least ${SUMMARY_MIN_CALLS} coached calls` };

  const refs = new Map<string, { callId: string; text: string }>();
  const text = list.map((x, i) => {
    const ref = `C${i + 1}`;
    const n = x.notes;
    const quotes = [...n.moments.flatMap((m) => [m.staffSaid, m.callerSaid]), n.missedOpportunity?.callerSaid].filter(Boolean).join(" \n ");
    refs.set(ref, { callId: x.call_id, text: squash(quotes) });
    return callLine(ref, x.startedAt, n);
  });
  const staffName = list[0]!.xelion_user_name;
  const newestCallAt = list[0]!.startedAt;

  const save = (values: Partial<typeof staffCoachingSummaries.$inferInsert>) =>
    db
      .insert(staffCoachingSummaries)
      .values({ staffRef, staffName, status: "completed", promptVersion: SUMMARY_PROMPT, callsUsed: list.length, newestCallAt, generatedAt: new Date(), ...values })
      .onConflictDoUpdate({
        target: staffCoachingSummaries.staffRef,
        set: {
          staffName: sql`excluded.staff_name`,
          status: sql`excluded.status`,
          model: sql`excluded.model`,
          promptVersion: sql`excluded.prompt_version`,
          // A failed update keeps the last good summary.
          summary: sql`coalesce(excluded.summary, ${staffCoachingSummaries.summary})`,
          callsUsed: sql`case when excluded.status = 'completed' then excluded.calls_used else ${staffCoachingSummaries.callsUsed} end`,
          newestCallAt: sql`case when excluded.status = 'completed' then excluded.newest_call_at else ${staffCoachingSummaries.newestCallAt} end`,
          inputTokens: sql`excluded.input_tokens`,
          outputTokens: sql`excluded.output_tokens`,
          costUsd: sql`excluded.cost_usd`,
          lastError: sql`excluded.last_error`,
          generatedAt: sql`excluded.generated_at`,
        },
      });

  let answer: Awaited<ReturnType<typeof generateJson<unknown>>>;
  try {
    answer = await generateJson<unknown>({
      system: SUMMARY_SYSTEM,
      user: `Coaching notes from ${list.length} recent calls, newest first:\n\n${text.join("\n\n")}`,
      schemaName: "staff_coaching_summary",
      schema: SUMMARY_JSON_SCHEMA as unknown as Record<string, unknown>,
      cacheKey: SUMMARY_PROMPT,
    });
  } catch (err) {
    if (!(err instanceof XaiError)) throw err;
    if (err.status === 401 || err.status === 403 || err.message.includes("XAI_API_KEY")) throw err;
    await save({ status: "failed", lastError: err.message.slice(0, 500) });
    return { status: "failed", calls: list.length, costUsd: 0, error: err.message };
  }
  try {
    const summary = parseStaffSummary(answer.data, refs);
    await save({ status: "completed", model: answer.model, summary, inputTokens: answer.usage.inputTokens, outputTokens: answer.usage.outputTokens, costUsd: answer.usage.costUsd, lastError: null });
    return { status: "completed", calls: list.length, costUsd: answer.usage.costUsd ?? 0 };
  } catch {
    await save({ status: "failed", model: answer.model, costUsd: answer.usage.costUsd, lastError: "Unexpected answer from Grok" });
    return { status: "failed", calls: list.length, costUsd: answer.usage.costUsd ?? 0, error: "Unexpected answer" };
  }
}
