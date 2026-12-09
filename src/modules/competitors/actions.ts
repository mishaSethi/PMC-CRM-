"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { callTranscripts } from "@/db/schema";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XAI_PROCESSOR, XaiError } from "@/integrations/xai/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { getEnv } from "@/lib/env";
import type { FormState } from "@/lib/form-state";
import { writeAnalysisLog } from "@/modules/analysis/analyse";
import { getCallForUser } from "@/modules/calls/service";
import { scanCallForCompetitors } from "./detect";

/** "Check for competitors" / "Check again" in the call popup. */
export async function scanCallCompetitorsAction(callId: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return { error: "You do not have permission to do this." };
  const call = await getCallForUser(user, callId);
  if (!call) return { error: "Call not found." };
  const [t] = await getDb().select({ status: callTranscripts.status }).from(callTranscripts).where(eq(callTranscripts.callId, callId));
  if (t?.status !== "completed") return { error: "Transcribe the call first." };
  try {
    await assertProcessorApproved(XAI_PROCESSOR);
  } catch (err) {
    if (!(err instanceof ProcessorNotApprovedError)) throw err;
    return {
      error:
        err.reason === "disabled_by_environment"
          ? "AI analysis is switched off in the server configuration (AI_ANALYSIS_ENABLED=false)."
          : "Grok is not approved yet (Settings → Grok).",
    };
  }
  if (!getEnv().XAI_API_KEY) return { error: "The Grok API key is not set (XAI_API_KEY)." };

  const startedAt = new Date();
  try {
    const r = await scanCallForCompetitors(callId, { source: "manual" });
    await writeAnalysisLog({
      kind: "competitors",
      ok: r.status === "completed",
      startedAt,
      analysed: r.status === "completed" ? 1 : 0,
      failed: r.status === "failed" ? 1 : 0,
      costUsd: r.costUsd,
      detail: `${user.name} checked one call for competitors: ${r.status === "completed" ? `${r.mentions} other clinic${r.mentions === 1 ? "" : "s"} named` : (r.error ?? "not checked")}.`,
    });
    refresh();
    if (r.status !== "completed") return { error: r.error ?? "The call could not be checked." };
    return { ok: true, message: r.mentions ? `${r.mentions} other clinic${r.mentions === 1 ? "" : "s"} found.` : "No other clinics were named on this call." };
  } catch (err) {
    return { error: err instanceof XaiError ? err.message : "The check did not work. Please try again." };
  }
}
