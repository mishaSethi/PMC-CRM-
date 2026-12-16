"use server";

import { errorText } from "@/lib/error-text";
import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { callAnalyses, callTranscripts, externalProcessors } from "@/db/schema";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XAI_PROCESSOR, XaiError } from "@/integrations/xai/client";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import type { FormState } from "@/lib/form-state";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { writeAudit } from "@/modules/audit/service";
import { getCallForUser } from "@/modules/calls/service";
import { syncLeads } from "@/modules/leads/sync";
import { analyseCall, updateAnalysisState, writeAnalysisLog } from "./analyse";

/** Server Actions for AI call analysis: the "Analyse call" button and Settings → Grok. */

const NOT_ALLOWED: FormState = { error: "You do not have permission to do this." };

async function userWith(permission: PermissionKey) {
  const user = await getCurrentUser();
  return user && can(user, permission) ? user : null;
}

async function audit(userId: string, action: string, after?: unknown) {
  await writeAudit(getDb(), { actorType: "user", actorUserId: userId, action, entityType: "integration", entityId: XAI_PROCESSOR, after, ...(await getRequestMeta()) });
}

async function unavailable(): Promise<string | null> {
  try {
    await assertProcessorApproved(XAI_PROCESSOR);
  } catch (err) {
    if (!(err instanceof ProcessorNotApprovedError)) throw err;
    return err.reason === "disabled_by_environment"
      ? "AI analysis is switched off in the server configuration (AI_ANALYSIS_ENABLED=false)."
      : "Grok is not approved yet (Settings → Grok).";
  }
  if (!getEnv().XAI_API_KEY) return "The Grok API key is not set (XAI_API_KEY).";
  return null;
}

/** "Analyse call" / "Analyse again" in the call popup. */
export async function analyseCallAction(callId: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return NOT_ALLOWED;
  const call = await getCallForUser(user, callId);
  if (!call) return { error: "Call not found." };
  const [t] = await getDb().select({ status: callTranscripts.status }).from(callTranscripts).where(eq(callTranscripts.callId, callId));
  if (t?.status !== "completed") return { error: "Transcribe the call first." };
  const reason = await unavailable();
  if (reason) return { error: reason };
  const startedAt = new Date();
  try {
    await getDb().update(callAnalyses).set({ attempts: 0 }).where(eq(callAnalyses.callId, callId));
    const r = await analyseCall(callId, { source: "manual", userId: user.id });
    await writeAnalysisLog({
      kind: "manual",
      ok: r.status === "completed",
      startedAt,
      analysed: r.status === "completed" ? 1 : 0,
      failed: r.status === "completed" ? 0 : 1,
      costUsd: r.costUsd,
      detail: r.status === "completed" ? `${user.name} analysed a call` : `${user.name} tried to analyse a call: ${r.error}`,
    });
    if (r.status === "completed") await syncLeads().catch(() => undefined);
    refresh();
    return r.status === "completed" ? { ok: true, message: "Analysis ready." } : { error: r.error ?? "The call could not be analysed." };
  } catch (err) {
    await writeAnalysisLog({ kind: "manual", ok: false, startedAt, failed: 1, detail: `${user.name} tried to analyse a call: ${errorText(err)}` }).catch(() => undefined);
    console.error("[analysis] manual analysis failed", errorText(err));
    return { error: err instanceof XaiError ? err.message : "The call could not be analysed. Please try again later." };
  }
}

export async function setAnalysisPausedAction(paused: boolean): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  await updateAnalysisState({ paused });
  await writeAnalysisLog({ kind: "settings", startedAt: new Date(), detail: `${user.name} ${paused ? "paused" : "resumed"} AI analysis` });
  await audit(user.id, paused ? "ai_analysis.paused" : "ai_analysis.resumed");
  refresh();
  return { ok: true, message: paused ? "AI analysis paused." : "AI analysis resumed." };
}

export async function retryFailedAnalysesAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  const reset = await getDb().update(callAnalyses).set({ attempts: 0, nextAttemptAt: null }).where(eq(callAnalyses.status, "failed")).returning({ id: callAnalyses.id });
  await updateAnalysisState({ lastError: null, lastErrorAt: null, consecutiveErrors: 0 });
  await writeAnalysisLog({ kind: "settings", startedAt: new Date(), detail: `${user.name} asked to retry ${reset.length} failed analyses` });
  await audit(user.id, "ai_analysis.retry_failed", { calls: reset.length });
  refresh();
  return { ok: true, message: reset.length ? `${reset.length} call(s) will be analysed again on the next round.` : "Errors cleared." };
}

/** Approve or suspend Grok as an external processor (Super Admin). Approval means the privacy review is done. */
export async function setGrokApprovalAction(approve: boolean): Promise<FormState> {
  const user = await userWith("processors.approve");
  if (!user) return NOT_ALLOWED;
  await getDb().transaction(async (tx) => {
    const [before] = await tx.select().from(externalProcessors).where(eq(externalProcessors.key, XAI_PROCESSOR));
    if (!before) throw new Error("Grok processor record missing – run the database seed.");
    const after = approve
      ? { status: "approved" as const, approvedBy: user.id, approvedAt: new Date() }
      : { status: "suspended" as const, approvedBy: null, approvedAt: null };
    await tx.update(externalProcessors).set(after).where(eq(externalProcessors.key, XAI_PROCESSOR));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: approve ? "processor.approved" : "processor.suspended",
      entityType: "external_processor",
      entityId: XAI_PROCESSOR,
      before: { status: before.status },
      after: { status: after.status },
      ...(await getRequestMeta()),
    });
  });
  await writeAnalysisLog({ kind: "settings", startedAt: new Date(), detail: `${user.name} ${approve ? "approved" : "suspended"} Grok` });
  refresh();
  return { ok: true, message: approve ? "Grok approved. New transcripts are analysed within a minute or two." : "Grok suspended. No more transcripts are sent." };
}
