"use server";

import { eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { callTranscripts, competitors } from "@/db/schema";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XAI_PROCESSOR, XaiError } from "@/integrations/xai/client";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getEnv } from "@/lib/env";
import type { FormState } from "@/lib/form-state";
import { writeAnalysisLog } from "@/modules/analysis/analyse";
import { writeAudit } from "@/modules/audit/service";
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

/**
 * Keywords → Competitors: a clinic dragged between Competitors and Other
 * clinics named. All its mentions (all dates) move in one transaction, and
 * competitors.kind_override keeps the choice for calls checked later (see
 * competitors/detect). Moving to Other clinics keeps a more specific kind
 * Grok gave (own GP / NHS, caller's workplace); competitor mentions become "other".
 */
export async function moveCompetitorAction(competitorId: string, to: "competitor" | "other"): Promise<FormState & { moveId?: string }> {
  const user = await getCurrentUser();
  if (!user || !can(user, "keywords.manage")) return { error: "You do not have permission to move clinics." };
  if ((to !== "competitor" && to !== "other") || typeof competitorId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(competitorId)) return { error: "Unknown clinic." };

  const db = getDb();
  const [clinic] = await db.select({ id: competitors.id, name: competitors.name, kindOverride: competitors.kindOverride }).from(competitors).where(eq(competitors.id, competitorId));
  if (!clinic) return { error: "This clinic is no longer on file. Refresh the page." };

  const moved = await db.transaction(async (tx) => {
    await tx.update(competitors).set({ kindOverride: to }).where(eq(competitors.id, competitorId));
    const res = await tx.execute(
      to === "competitor"
        ? sql`update competitor_mentions set kind = 'competitor' where competitor_id = ${competitorId} and kind <> 'competitor'`
        : sql`update competitor_mentions set kind = 'other' where competitor_id = ${competitorId} and kind = 'competitor'`,
    );
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "competitor.reclassify",
      entityType: "competitor",
      entityId: competitorId,
      before: { kindOverride: clinic.kindOverride },
      after: { kindOverride: to },
      metadata: { name: clinic.name, mentions: res.rowCount ?? 0 },
    });
    return res.rowCount ?? 0;
  });

  refresh();
  return {
    ok: true,
    moveId: competitorId,
    message: `“${clinic.name}” moved to ${to === "competitor" ? "Competitors" : "Other clinics named"} · ${moved.toLocaleString("en-GB")} mention${moved === 1 ? "" : "s"} updated.`,
  };
}
