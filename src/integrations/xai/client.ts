import { assertProcessorApproved } from "@/integrations/processor-gate";
import { getEnv } from "@/lib/env";
import { generateJsonViaGrokBot } from "@/integrations/grok-bot/client";
import { currentBundle } from "@/integrations/grok-bot/combine";

/**
 * Grok (xAI) – Responses API with structured output (a JSON schema the answer
 * must follow). Every request is checked against the "ai:xai" processor
 * approval and AI_ANALYSIS_ENABLED, and sent with store: false so xAI does not
 * keep the conversation for later turns.
 */

export const XAI_PROCESSOR = "ai:xai";

export class XaiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "XaiError";
  }
}

export type XaiUsage = { inputTokens: number; outputTokens: number; costUsd: number | null };

type ResponseBody = {
  id?: string;
  status?: string;
  model?: string;
  error?: { message?: string } | string | null;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number; cost_in_usd_ticks?: number };
};

/** USD ticks: 10,000,000,000 per dollar (xAI usage.cost_in_usd_ticks). */
const TICKS_PER_USD = 1e10;

/** Sends one request and returns the JSON object the model produced (matching `schema`). */
export async function generateJson<T>(opts: {
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  /** Groups requests that share the same system prompt, for prompt caching. */
  cacheKey?: string;
}): Promise<{ data: T; model: string; usage: XaiUsage; responseId: string | null }> {
  await assertProcessorApproved(XAI_PROCESSOR);
  const env = getEnv();
  // Same instructions and fields, answered by a Grok Bot routine instead of the API.
  // Inside the worker's per-call run (see grok-bot/combine), the call's jobs go out as one Bot run.
  if (env.AI_TRANSPORT === "grok-bot") {
    const bundle = currentBundle();
    if (bundle) return (await bundle.request(opts)) as Awaited<ReturnType<typeof generateJson<T>>>;
    return generateJsonViaGrokBot<T>(opts);
  }
  if (!env.XAI_API_KEY) throw new XaiError("XAI_API_KEY is not set.");

  const res = await fetch(`${env.XAI_BASE_URL.replace(/\/$/, "")}/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.XAI_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: env.XAI_MODEL,
      input: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
      text: { format: { type: "json_schema", name: opts.schemaName, schema: opts.schema, strict: true } },
      reasoning: { effort: "low" },
      store: false,
      ...(opts.cacheKey ? { prompt_cache_key: opts.cacheKey } : {}),
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = (await res.json().catch(() => ({}))) as ResponseBody;
  if (!res.ok) {
    const detail = typeof body.error === "string" ? body.error : (body.error?.message ?? (body as { code?: string }).code ?? "no detail");
    throw new XaiError(`Grok request failed (HTTP ${res.status}): ${detail}`, res.status);
  }
  if (body.status && body.status !== "completed") throw new XaiError(`Grok did not finish the answer (${body.incomplete_details?.reason ?? body.status}).`);

  const content = (body.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
  const refusal = content.find((c) => c.type === "refusal")?.refusal;
  if (refusal) throw new XaiError(`Grok declined: ${refusal}`);
  const text = content.find((c) => c.type === "output_text")?.text;
  if (!text) throw new XaiError("Grok returned no answer.");
  let data: T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    throw new XaiError("Grok's answer was not valid JSON.");
  }
  const u = body.usage ?? {};
  return {
    data,
    model: body.model ?? env.XAI_MODEL,
    responseId: body.id ?? null,
    usage: {
      inputTokens: u.input_tokens ?? u.prompt_tokens ?? 0,
      outputTokens: u.output_tokens ?? u.completion_tokens ?? 0,
      costUsd: typeof u.cost_in_usd_ticks === "number" ? u.cost_in_usd_ticks / TICKS_PER_USD : null,
    },
  };
}
