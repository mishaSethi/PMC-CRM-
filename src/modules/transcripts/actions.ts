"use server";

import { and, eq, gte } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { callTranscripts, externalProcessors } from "@/db/schema";
import { ASSEMBLYAI_PROCESSOR, AssemblyAIError } from "@/integrations/assemblyai/client";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XelionError } from "@/integrations/xelion/client";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import type { FormState } from "@/lib/form-state";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { writeAudit } from "@/modules/audit/service";
import { getCallForUser } from "@/modules/calls/service";
import { webXelionClient } from "@/modules/xelion/web-client";
import { MAX_ATTEMPTS, transcribeCall, transcriptStorageMode, updateTranscriptionState, writeTranscriptionLog } from "./transcribe";

/** Server Actions for call transcription: the "Transcribe call" button and Settings → AssemblyAI. */

async function userWith(permission: PermissionKey) {
  const user = await getCurrentUser();
  return user && can(user, permission) ? user : null;
}

const NOT_ALLOWED: FormState = { error: "You do not have permission to do this." };

async function audit(userId: string, action: string, after?: unknown) {
  await writeAudit(getDb(), {
    actorType: "user",
    actorUserId: userId,
    action,
    entityType: "integration",
    entityId: "assemblyai",
    after,
    ...(await getRequestMeta()),
  });
}

/** Why transcription cannot be used right now, in plain words, or null. */
async function unavailable(): Promise<string | null> {
  try {
    await assertProcessorApproved(ASSEMBLYAI_PROCESSOR);
  } catch (err) {
    if (!(err instanceof ProcessorNotApprovedError)) throw err;
    return err.reason === "disabled_by_environment"
      ? "Transcription is switched off in the server configuration (TRANSCRIPTION_ENABLED=false)."
      : "AssemblyAI is not approved (Settings → AssemblyAI).";
  }
  if (!getEnv().ASSEMBLYAI_API_KEY) return "The AssemblyAI API key is not set (ASSEMBLYAI_API_KEY).";
  if ((await transcriptStorageMode()) === "none") return "Transcripts are set to “Not stored” in Settings → System preferences.";
  return null;
}

/** The "Transcribe call" button in the call details popup. */
export async function transcribeCallAction(callId: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return NOT_ALLOWED;
  const call = await getCallForUser(user, callId);
  if (!call) return { error: "Call not found." };
  if (!call.recordingAvailable) return { error: "This call has no recording to transcribe." };
  const [existing] = await getDb().select({ status: callTranscripts.status }).from(callTranscripts).where(eq(callTranscripts.callId, callId));
  if (existing?.status === "completed") return { ok: true, message: "This call is already transcribed." };
  const reason = await unavailable();
  if (reason) return { error: reason };

  const startedAt = new Date();
  try {
    const r = await transcribeCall(webXelionClient(), callId, { source: "manual", userId: user.id });
    await writeTranscriptionLog({
      kind: "manual",
      ok: r.status === "completed",
      startedAt,
      transcribed: r.status === "completed" ? 1 : 0,
      failed: r.status === "completed" ? 0 : 1,
      audioSeconds: r.audioSeconds,
      detail: r.status === "completed" ? `${user.name} transcribed a call (${Math.round(r.audioSeconds / 60) || "<1"} min)` : `${user.name} tried to transcribe a call: ${r.error}`,
    });
    refresh();
    return r.status === "completed" ? { ok: true, message: "Transcript ready." } : { error: r.error ?? "The call could not be transcribed." };
  } catch (err) {
    const message =
      err instanceof XelionError
        ? "The recording could not be read from Xelion. Please try again later."
        : err instanceof AssemblyAIError
          ? `AssemblyAI: ${err.message}`
          : "The call could not be transcribed. Please try again later.";
    await writeTranscriptionLog({ kind: "manual", ok: false, startedAt, failed: 1, detail: `${user.name} tried to transcribe a call: ${err instanceof Error ? err.message : String(err)}` }).catch(() => undefined);
    console.error("[transcripts] manual transcription failed", err);
    return { error: message };
  }
}

export async function setTranscriptionPausedAction(paused: boolean): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  await updateTranscriptionState({ paused });
  await writeTranscriptionLog({ kind: "settings", startedAt: new Date(), detail: `${user.name} ${paused ? "paused" : "resumed"} automatic transcription` });
  await audit(user.id, paused ? "transcription.paused" : "transcription.resumed");
  refresh();
  return { ok: true, message: paused ? "Automatic transcription paused." : "Automatic transcription resumed." };
}

/** Lets calls that failed several times be tried again, and clears the last error. */
export async function retryFailedTranscriptsAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  const reset = await getDb()
    .update(callTranscripts)
    .set({ attempts: 0, nextAttemptAt: null })
    .where(and(eq(callTranscripts.status, "failed"), gte(callTranscripts.attempts, 1)))
    .returning({ id: callTranscripts.id });
  await updateTranscriptionState({ lastError: null, lastErrorAt: null, consecutiveErrors: 0 });
  await writeTranscriptionLog({ kind: "settings", startedAt: new Date(), detail: `${user.name} asked to retry ${reset.length} failed call(s)` });
  await audit(user.id, "transcription.retry_failed", { calls: reset.length, maxAttempts: MAX_ATTEMPTS });
  refresh();
  return { ok: true, message: reset.length ? `${reset.length} failed call(s) will be tried again on the next round.` : "Errors cleared. There were no failed calls." };
}

/** Approve or suspend AssemblyAI as an external processor (Super Admin). */
export async function setAssemblyAIApprovalAction(approve: boolean): Promise<FormState> {
  const user = await userWith("processors.approve");
  if (!user) return NOT_ALLOWED;
  await getDb().transaction(async (tx) => {
    const [before] = await tx.select().from(externalProcessors).where(eq(externalProcessors.key, ASSEMBLYAI_PROCESSOR));
    if (!before) throw new Error("AssemblyAI processor record missing – run the database seed.");
    const after = approve
      ? { status: "approved" as const, approvedBy: user.id, approvedAt: new Date() }
      : { status: "suspended" as const, approvedBy: null, approvedAt: null };
    await tx.update(externalProcessors).set(after).where(eq(externalProcessors.key, ASSEMBLYAI_PROCESSOR));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: approve ? "processor.approved" : "processor.suspended",
      entityType: "external_processor",
      entityId: ASSEMBLYAI_PROCESSOR,
      before: { status: before.status },
      after: { status: after.status },
      ...(await getRequestMeta()),
    });
  });
  await writeTranscriptionLog({ kind: "settings", startedAt: new Date(), detail: `${user.name} ${approve ? "approved" : "suspended"} AssemblyAI` });
  refresh();
  return { ok: true, message: approve ? "AssemblyAI approved." : "AssemblyAI suspended. No more calls are sent for transcription." };
}

