import { AsyncLocalStorage } from "node:async_hooks";
import { XaiError, type XaiUsage } from "@/integrations/xai/client";

/**
 * One Grok Bot run per call instead of one per job. The CRM worker runs a call's
 * jobs (analysis, competitors, services, booking details, coaching) together
 * inside runCombined(). Each job builds its request exactly as before and calls
 * generateJson(); here the requests are held until every job still running is
 * waiting for its answer, then sent to the Bot as ONE run: the jobs' own
 * instructions and call text side by side, and an answer form with one part
 * per job. Each job gets its own part back and checks and saves it itself, so
 * nothing about a job's instructions, fields or saving changes.
 *
 * A job that finishes without asking (nothing to check on this call) is simply
 * left out. A second request from a job after the combined run is sent on its own.
 */

export type BotRequest = { system: string; user: string; schemaName: string; schema: Record<string, unknown> };
export type BotAnswer<T = unknown> = { data: T; model: string; usage: XaiUsage; responseId: string | null };
export type BotSender = (req: BotRequest) => Promise<BotAnswer>;

export const COMBINED_JOB = "call_jobs";

type Waiting = { req: BotRequest; resolve: (a: BotAnswer) => void; reject: (e: unknown) => void };

class Bundle {
  private running: number;
  private waiting: Waiting[] = [];
  private sent = false;

  constructor(
    jobs: number,
    private readonly send: BotSender,
  ) {
    this.running = jobs;
  }

  request(req: BotRequest): Promise<BotAnswer> {
    if (this.sent) return this.send(req);
    return new Promise<BotAnswer>((resolve, reject) => {
      this.waiting.push({ req, resolve, reject });
      this.flushIfReady();
    });
  }

  jobFinished() {
    this.running--;
    this.flushIfReady();
  }

  private flushIfReady() {
    if (this.sent || !this.waiting.length || this.waiting.length < this.running) return;
    this.sent = true;
    const batch = this.waiting;
    this.waiting = [];
    void deliver(batch, this.send);
  }
}

async function deliver(batch: Waiting[], send: BotSender) {
  if (batch.length === 1) {
    const [only] = batch;
    await send(only!.req).then(only!.resolve, only!.reject);
    return;
  }
  let answer: BotAnswer;
  try {
    answer = await send(combineRequests(batch.map((w) => w.req)));
  } catch (err) {
    for (const w of batch) w.reject(err);
    return;
  }
  const parts = (answer.data ?? {}) as Record<string, unknown>;
  for (const w of batch) {
    const part = parts[w.req.schemaName];
    if (part && typeof part === "object" && !Array.isArray(part)) w.resolve({ ...answer, data: part });
    else w.reject(new XaiError(`Grok Bot's answer was not valid JSON (no "${w.req.schemaName}" part).`));
  }
}

/** One request holding several jobs' requests for the same call. Exported for tests. */
export function combineRequests(reqs: BotRequest[]): BotRequest {
  const keys = reqs.map((r) => r.schemaName);
  if (new Set(keys).size !== keys.length) throw new Error("Each combined job needs its own name.");

  const instructions = [
    `This run has ${reqs.length} separate tasks about the same phone call: ${keys.join(", ")}.`,
    "Do each task on its own, exactly as its own instructions say, as if it were the only task. One task's instructions or answer must not change another task's answer.",
    `Answer with ONE JSON object with exactly these keys: ${keys.join(", ")}. Under each key put that task's answer, in the form output_schema.properties.<key> describes.`,
    ...reqs.map((r) => `\n=== TASK ${r.schemaName}: INSTRUCTIONS ===\n${r.system}`),
  ].join("\n");

  // The jobs often send the same call text: send it once and point to it.
  const firstWith = new Map<string, string>();
  const input = reqs
    .map((r) => {
      const same = firstWith.get(r.user);
      if (same) return `=== TASK ${r.schemaName}: INPUT ===\n(The same input as task ${same}.)`;
      firstWith.set(r.user, r.schemaName);
      return `=== TASK ${r.schemaName}: INPUT ===\n${r.user}`;
    })
    .join("\n\n");

  return {
    system: instructions,
    user: input,
    schemaName: COMBINED_JOB,
    schema: {
      type: "object",
      additionalProperties: false,
      required: keys,
      properties: Object.fromEntries(reqs.map((r) => [r.schemaName, r.schema])),
    },
  };
}

const current = new AsyncLocalStorage<Bundle>();

/** The combined run the calling job belongs to, if any. */
export function currentBundle(): Pick<Bundle, "request"> | undefined {
  return current.getStore();
}

/** Runs one call's jobs so that their Bot requests go out as one run. Never rejects: each job's own outcome is returned. */
export function runCombined<T>(jobs: (() => Promise<T>)[], send: BotSender): Promise<PromiseSettledResult<T>[]> {
  const bundle = new Bundle(jobs.length, send);
  return current.run(bundle, () =>
    Promise.allSettled(
      jobs.map(async (job) => {
        try {
          return await job();
        } finally {
          bundle.jobFinished();
        }
      }),
    ),
  );
}
