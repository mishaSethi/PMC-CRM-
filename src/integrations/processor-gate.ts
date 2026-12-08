import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { externalProcessors } from "@/db/schema";
import { getEnv, type Env } from "@/lib/env";

/**
 * Every integration must call assertProcessorApproved() before sending data to,
 * or requesting data from, an external processor. Both conditions are required:
 *   1. the environment kill-switch for that processor is on, and
 *   2. the processor's record in external_processors has status "approved".
 */

const KILL_SWITCH: Record<string, keyof Env> = {
  xelion: "XELION_ENABLED",
  semble: "SEMBLE_ENABLED",
  anthropic: "AI_ANALYSIS_ENABLED",
};

/** Transcription vendors share one switch ("transcription:…"), AI analysis vendors another ("ai:…"). */
function killSwitchFor(processorKey: string): keyof Env | undefined {
  if (processorKey.startsWith("transcription:")) return "TRANSCRIPTION_ENABLED";
  if (processorKey.startsWith("ai:")) return "AI_ANALYSIS_ENABLED";
  return KILL_SWITCH[processorKey];
}

export class ProcessorNotApprovedError extends Error {
  constructor(
    public readonly processorKey: string,
    public readonly reason: "disabled_by_environment" | "unknown_processor" | "not_approved",
  ) {
    super(`External processor "${processorKey}" may not be used: ${reason}`);
    this.name = "ProcessorNotApprovedError";
  }
}

export async function assertProcessorApproved(processorKey: string): Promise<void> {
  const switchName = killSwitchFor(processorKey);
  if (!switchName || getEnv()[switchName] !== true) {
    throw new ProcessorNotApprovedError(processorKey, "disabled_by_environment");
  }
  const [row] = await getDb()
    .select({ status: externalProcessors.status })
    .from(externalProcessors)
    .where(eq(externalProcessors.key, processorKey))
    .limit(1);
  if (!row) throw new ProcessorNotApprovedError(processorKey, "unknown_processor");
  if (row.status !== "approved") throw new ProcessorNotApprovedError(processorKey, "not_approved");
}
