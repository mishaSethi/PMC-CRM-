import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { serviceMentions, serviceScans } from "@/db/schema";
import { generateJson, XaiError } from "@/integrations/xai/client";
import { redact, sensitiveTexts } from "@/modules/transcripts/redact";
import { FROM_START_DATE } from "@/modules/transcripts/start-date";
import { parseServices, SERVICE_JSON_SCHEMA, serviceKey, type ListedService, type ServiceDecision, type ServiceKind } from "./contract";

/**
 * Finds the services discussed on a call (Keywords → Services). Grok reads the
 * transcript (payment details blanked out) with the clinic's service list and
 * sorts each service into offered / not offered; the answer is checked (see
 * parseServices) and saved once per service per call. A call is checked once:
 * service_scans records it, and checking again replaces the call's rows in one
 * transaction, so repeated processing never counts a mention twice.
 * Used by the CRM worker, so no "server-only" import. Sending is gated like AI
 * analysis (generateJson checks AI_ANALYSIS_ENABLED and the Grok approval).
 */

export const MAX_SCAN_ATTEMPTS = 4;
const PROMPT_VERSION = "services-v2";

/** Transcribed calls not checked yet, or whose check failed and may be retried (`due`: the retry time has come). */
const pending = (due: boolean) => sql`
  t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
  and ${FROM_START_DATE}
  and (s.call_id is null or (s.status = 'failed' and s.attempts < ${MAX_SCAN_ATTEMPTS}${due ? sql` and coalesce(s.next_attempt_at, now()) <= now()` : sql``}))`;

/** Transcribed calls not yet checked (or a failed check due again), newest first. */
export async function callsNeedingServiceScan(limit: number): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select t.call_id as id
    from call_transcripts t
    join calls c on c.id = t.call_id
    left join service_scans s on s.call_id = t.call_id
    where ${pending(true)}
    order by c.started_at desc
    limit ${limit}
  `);
  return (rows as { id: string }[]).map((r) => r.id);
}

export async function serviceScanBacklog(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    select count(*)::int as n
    from call_transcripts t
    left join service_scans s on s.call_id = t.call_id
    where ${pending(false)}
  `);
  return (rows[0] as { n: number }).n;
}

let contextCache: { at: number; listed: ListedService[]; negatives: string[] } | null = null;

/** The clinic's services and categories, and the negative services already on file (so Grok reuses their names). Refreshed every 10 minutes. */
async function context() {
  if (contextCache && Date.now() - contextCache.at < 600_000) return contextCache;
  const db = getDb();
  const [listed, negatives] = await Promise.all([
    db.execute(sql`
      select s.id, s.name, p.name as category
      from services s left join services p on p.id = s.parent_id
      order by coalesce(p.sort_order, s.sort_order), p.name nulls first, s.sort_order, s.name`),
    db.execute(sql`
      select name from service_mentions where kind = 'not_offered'
      group by name order by count(*) desc, name limit 200`),
  ]);
  contextCache = {
    at: Date.now(),
    listed: (listed.rows as { id: string; name: string; category: string | null }[]).map((r) => ({ id: r.id, name: r.name, category: r.category })),
    negatives: (negatives.rows as { name: string }[]).map((r) => r.name),
  };
  return contextCache;
}

/** The clinic's own decisions (Keywords → Services, moved by hand), read fresh for every call so a move applies at once. */
async function decisions(): Promise<Map<string, ServiceDecision>> {
  const { rows } = await getDb().execute(sql`select key, kind, name from service_classifications`);
  return new Map((rows as { key: string; kind: ServiceKind; name: string }[]).map((r) => [r.key, { kind: r.kind, name: r.name }]));
}

const SYSTEM = (allListed: ListedService[], allNegatives: string[], decided: Map<string, ServiceDecision>) => {
  // Services the clinic said it does not offer leave the list and join the negative names; ones it said it offers are listed as such.
  const says = (name: string) => decided.get(serviceKey(name))?.kind;
  const listed = allListed.filter((s) => says(s.name) !== "not_offered");
  const negatives = [...new Set([...allNegatives.filter((n) => says(n) !== "offered"), ...[...decided.values()].filter((d) => d.kind === "not_offered").map((d) => d.name)])];
  const listedKeys = new Set(listed.map((s) => serviceKey(s.name)));
  const alsoOffered = [...decided.values()].filter((d) => d.kind === "offered" && !listedKeys.has(serviceKey(d.name))).map((d) => d.name);
  const categories = listed.filter((s) => !s.category);
  const lines = categories.map((c) => {
    const items = listed.filter((s) => s.category === c.name).map((s) => s.name);
    return `- ${c.name}${items.length ? `: ${items.join("; ")}` : ""}`;
  });
  return `You read phone call transcripts from Private Medical Clinic (PMC), a private medical clinic in the UK.
List every medical or health service that is discussed on the call, by the caller or by staff: a test, scan, screening, treatment, vaccination, consultation type, procedure or certificate someone wants, asks about, books, or is offered.

Sort each one:
- offered: the service is in the clinic's list below. Give its name copied exactly from the list, with the category it is under. If no single service fits but it clearly belongs to a category (e.g. "a GP appointment" -> Private GP), give the category's name and that same name as the category.
- The list comes from the clinic's website and is not complete. If staff say the clinic does provide a service that is not in the list (at any of its sites), it is offered: set clinic_provides to true and give a short generic name.
- not_offered: a medical service the clinic does not provide: not in the list and not offered by staff (e.g. staff say "we don't do MRI scans"). Give a short generic name; reuse a name from the negative services list when it is the same service.
- clinic_provides: true only when staff on this call say the clinic provides it; otherwise false.

Rules:
- Count each service once, however often it comes up.
- Only real services, named by type. Not a bare "appointment" or "consultation", not admin topics (booking, cancelling, payments, refunds, directions, opening hours, test results, invoices) and not symptoms on their own.
- The transcript is automatic speech-to-text: copy "mentioned_as" and "quote" exactly as transcribed.
- Return an empty list when no service is discussed. Never guess.

CLINIC SERVICES (category: services)
${lines.join("\n") || "- (none)"}
${alsoOffered.length ? `\nALSO OFFERED BY THE CLINIC (not on the website): these are offered; set clinic_provides to true and use the name exactly as written here\n${alsoOffered.map((n) => `- ${n}`).join("\n")}\n` : ""}
NEGATIVE SERVICES ALREADY SEEN (reuse these names)
${negatives.map((n) => `- ${n}`).join("\n") || "- (none yet)"}`;
};

export type ServiceScanOutcome = { status: "completed" | "failed" | "skipped"; mentions: number; costUsd: number; error?: string };

/** Checks one call and saves the services found (replacing an earlier check of the same call). */
export async function scanCallForServices(callId: string): Promise<ServiceScanOutcome> {
  const db = getDb();
  const { rows } = await db.execute(sql`
    select c.started_at, c.direction, t.turns, t.entities, s.attempts
    from calls c
    join call_transcripts t on t.call_id = c.id and t.status = 'completed'
    left join service_scans s on s.call_id = c.id
    where c.id = ${callId}
  `);
  const r = rows[0] as
    | { started_at: string; direction: string; turns: { role: string; text: string }[] | null; entities: { type: string; text: string }[] | null; attempts: number | null }
    | undefined;
  if (!r?.turns?.length) return { status: "skipped", mentions: 0, costUsd: 0, error: "No transcript" };
  const startedAt = new Date(r.started_at);
  const attempts = (r.attempts ?? 0) + 1;
  const secrets = sensitiveTexts(r.entities as never);
  const lines = r.turns.map((u) => ({ who: u.role === "staff" ? "Staff" : u.role === "caller" ? "Caller" : "Speaker", text: redact(u.text, secrets) }));
  const [{ listed, negatives }, decided] = await Promise.all([context(), decisions()]);

  const failScan = (values: Partial<typeof serviceScans.$inferInsert>) =>
    db
      .insert(serviceScans)
      .values({ callId, status: "failed", attempts, promptVersion: PROMPT_VERSION, scannedAt: new Date(), nextAttemptAt: new Date(Date.now() + 30 * 60_000), ...values })
      .onConflictDoUpdate({
        target: serviceScans.callId,
        set: { status: "failed", model: sql`excluded.model`, costUsd: sql`excluded.cost_usd`, attempts, lastError: sql`excluded.last_error`, nextAttemptAt: sql`excluded.next_attempt_at`, scannedAt: new Date() },
      });

  let answer: Awaited<ReturnType<typeof generateJson<unknown>>>;
  try {
    answer = await generateJson<unknown>({
      system: SYSTEM(listed, negatives, decided),
      user: `Call: ${r.direction === "inbound" ? "incoming" : "outgoing"}\n\nTRANSCRIPT\n${lines.map((l) => `[${l.who}] ${l.text}`).join("\n")}`,
      schemaName: "services_discussed",
      schema: SERVICE_JSON_SCHEMA as unknown as Record<string, unknown>,
      cacheKey: PROMPT_VERSION,
    });
  } catch (err) {
    // Not approved / switched off: stop without marking the call, so it is checked once allowed.
    if (!(err instanceof XaiError)) throw err;
    if (err.status === 401 || err.status === 403 || err.message.includes("XAI_API_KEY")) throw err;
    await failScan({ lastError: err.message.slice(0, 500) });
    return { status: "failed", mentions: 0, costUsd: 0, error: err.message };
  }

  let found;
  try {
    found = parseServices(answer.data, { transcript: lines.map((l) => l.text).join("\n"), listed, decided });
  } catch {
    await failScan({ model: answer.model, costUsd: answer.usage.costUsd, lastError: "Unexpected answer from Grok" });
    return { status: "failed", mentions: 0, costUsd: answer.usage.costUsd ?? 0, error: "Unexpected answer" };
  }

  await db.transaction(async (tx) => {
    await tx.delete(serviceMentions).where(sql`${serviceMentions.callId} = ${callId}`);
    if (found.length)
      await tx
        .insert(serviceMentions)
        .values(found.map((f) => ({ callId, kind: f.kind, serviceId: f.serviceId, name: f.name, nameKey: f.nameKey, mentionedAs: f.mentionedAs, saidBy: f.saidBy, quote: f.quote, callStartedAt: startedAt })))
        .onConflictDoNothing();
    const done = { status: "completed", model: answer.model, promptVersion: PROMPT_VERSION, mentions: found.length, inputTokens: answer.usage.inputTokens, outputTokens: answer.usage.outputTokens, costUsd: answer.usage.costUsd, attempts, lastError: null, nextAttemptAt: null, scannedAt: new Date() };
    await tx.insert(serviceScans).values({ callId, ...done }).onConflictDoUpdate({ target: serviceScans.callId, set: done });
  });
  if (found.some((f) => f.kind === "not_offered")) contextCache = null; // new names join the known list
  return { status: "completed", mentions: found.length, costUsd: answer.usage.costUsd ?? 0 };
}
