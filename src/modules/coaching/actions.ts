"use server";

import { and, eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { calls, callTranscripts } from "@/db/schema";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XAI_PROCESSOR, XaiError } from "@/integrations/xai/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { getEnv } from "@/lib/env";
import type { FormState } from "@/lib/form-state";
import { writeAnalysisLog } from "@/modules/analysis/analyse";
import { scopeWhere } from "@/modules/calls/service";
import { coachCall, summariseStaff } from "./coach";
import { coachingScope } from "./service";

async function grokReady(): Promise<string | null> {
  try {
    await assertProcessorApproved(XAI_PROCESSOR);
  } catch (err) {
    if (!(err instanceof ProcessorNotApprovedError)) throw err;
    return err.reason === "disabled_by_environment"
      ? "AI analysis is switched off in the server configuration (AI_ANALYSIS_ENABLED=false)."
      : "Grok is not approved yet (Settings → Grok).";
  }
  return getEnv().XAI_API_KEY ? null : "The Grok API key is not set (XAI_API_KEY).";
}

/** "Coach this call" / "Coach again" (call popup and the staff member's coaching page). */
export async function coachCallAction(callId: string): Promise<FormState> {
  const user = await getCurrentUser();
  const scope = user ? coachingScope(user) : null;
  if (!user || !scope) return { error: "You do not have permission to do this." };
  const [call] = await getDb()
    .select({ id: calls.id, transcript: callTranscripts.status })
    .from(calls)
    .leftJoin(callTranscripts, eq(callTranscripts.callId, calls.id))
    .where(and(eq(calls.id, callId), scopeWhere(user, scope)))
    .limit(1);
  if (!call) return { error: "Call not found." };
  if (call.transcript !== "completed") return { error: "Transcribe the call first." };
  const notReady = await grokReady();
  if (notReady) return { error: notReady };

  const startedAt = new Date();
  try {
    const r = await coachCall(callId, { source: "manual" });
    await writeAnalysisLog({
      kind: "coaching",
      ok: r.status === "completed",
      startedAt,
      analysed: r.status === "completed" ? 1 : 0,
      failed: r.status === "failed" ? 1 : 0,
      costUsd: r.costUsd,
      detail: `${user.name} asked for coaching on one call: ${r.status === "completed" ? (r.coachable ? "coaching notes written" : "not a conversation that can be coached") : (r.error ?? "not done")}.`,
    });
    refresh();
    if (r.status !== "completed") return { error: r.error ?? "The call could not be coached." };
    return { ok: true, message: r.coachable ? "Coaching notes written." : "This call is not a conversation that can be coached." };
  } catch (err) {
    return { error: err instanceof XaiError ? err.message : "Coaching did not work. Please try again." };
  }
}

/** "Update summary" on a staff member's coaching page. */
export async function summariseStaffAction(staffRef: string): Promise<FormState> {
  const user = await getCurrentUser();
  const scope = user ? coachingScope(user) : null;
  if (!user || !scope) return { error: "You do not have permission to do this." };
  // The user must be able to see at least one of this person's calls.
  const [visible] = await getDb()
    .select({ id: calls.id })
    .from(calls)
    .where(and(eq(calls.xelionUserRef, staffRef), scopeWhere(user, scope)))
    .limit(1);
  if (!visible) return { error: "Staff member not found." };
  const notReady = await grokReady();
  if (notReady) return { error: notReady };

  const startedAt = new Date();
  try {
    const r = await summariseStaff(staffRef);
    await writeAnalysisLog({
      kind: "coaching",
      ok: r.status === "completed",
      startedAt,
      analysed: r.status === "completed" ? 1 : 0,
      failed: r.status === "failed" ? 1 : 0,
      costUsd: r.costUsd,
      detail: `${user.name} updated a staff coaching summary (${r.calls} calls): ${r.status === "completed" ? "done" : (r.error ?? "not done")}.`,
    });
    refresh();
    if (r.status !== "completed") return { error: r.error ?? "The summary could not be written." };
    return { ok: true, message: `Summary updated from ${r.calls} coached calls.` };
  } catch (err) {
    return { error: err instanceof XaiError ? err.message : "The summary did not work. Please try again." };
  }
}
