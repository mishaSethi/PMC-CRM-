import { and, eq } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { grokBotRuns } from "@/db/schema";
import { safeEqual } from "@/lib/auth/tokens";
import { getEnv } from "@/lib/env";

/**
 * The Grok Bot routine's two calls (AI_TRANSPORT=grok-bot). Needs no login cookie
 * (see src/proxy.ts): the Bot proves itself with GROK_BOT_CALLBACK_SECRET as a
 * Bearer token, saved in the Bot as a secret.
 *
 * GET  /api/grok-bot/results?run_id=<uuid> – the job for a run still waiting:
 *      { run_id, job, instructions, input, output_schema }.
 * POST /api/grok-bot/results – the answer. Body: { "run_id": "<uuid>", "result": { … } }
 *      or { "run_id": "<uuid>", "error": "<what went wrong>" }.
 * Only a run that is still waiting is read or filled in; nothing else is changed.
 */

const MAX_BYTES = 512 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

const reply = (status: number, message: string) => Response.json({ ok: status === 200, message }, { status, headers: HEADERS });

/** null when the caller may go on, otherwise the response to send. */
function refuse(request: Request): Response | null {
  const secret = getEnv().GROK_BOT_CALLBACK_SECRET;
  if (!secret) return reply(503, "Grok Bot results are not enabled");
  const match = /^Bearer\s+(.+)$/i.exec((request.headers.get("authorization") ?? "").trim());
  if (!match || !safeEqual(match[1]!.trim(), secret)) return reply(401, "Unauthorised");
  return null;
}

export async function GET(request: Request): Promise<Response> {
  await connection();
  const refused = refuse(request);
  if (refused) return refused;
  const runId = new URL(request.url).searchParams.get("run_id") ?? "";
  if (!UUID.test(runId)) return reply(400, "run_id is missing or not a UUID");
  const [row] = await getDb()
    .select({ job: grokBotRuns.job, request: grokBotRuns.request })
    .from(grokBotRuns)
    .where(and(eq(grokBotRuns.id, runId), eq(grokBotRuns.status, "sent")));
  if (!row?.request) return reply(404, "Unknown run, or it already has an answer or timed out");
  return Response.json({ run_id: runId, job: row.job, ...(row.request as Record<string, unknown>) }, { headers: HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  await connection();
  const refused = refuse(request);
  if (refused) return refused;

  const raw = await request.text();
  if (raw.length > MAX_BYTES) return reply(413, "Body too large");
  let body: { run_id?: unknown; result?: unknown; error?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return reply(400, "Body is not valid JSON");
  }
  if (typeof body.run_id !== "string" || !UUID.test(body.run_id)) return reply(400, "run_id is missing or not a UUID");

  let values: Partial<typeof grokBotRuns.$inferInsert>;
  if (typeof body.error === "string" && body.error.trim()) {
    values = { status: "failed", error: body.error.trim().slice(0, 500) };
  } else {
    // The Bot may send the answer as an object or as JSON text.
    let result = body.result;
    if (typeof result === "string") {
      try {
        result = JSON.parse(result);
      } catch {
        return reply(400, "result is not valid JSON");
      }
    }
    if (result === null || typeof result !== "object" || Array.isArray(result)) return reply(400, "result must be a JSON object");
    values = { status: "received", result };
  }

  const updated = await getDb()
    .update(grokBotRuns)
    .set({ ...values, request: null, receivedAt: new Date() })
    .where(and(eq(grokBotRuns.id, body.run_id), eq(grokBotRuns.status, "sent")))
    .returning({ id: grokBotRuns.id });
  if (!updated.length) return reply(409, "Unknown run, or it already has an answer or timed out");
  return reply(200, "Saved");
}
