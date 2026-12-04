"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { externalProcessors } from "@/db/schema";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { getSyncState, recordError, testConnection, updateSyncState } from "@/integrations/xelion/sync";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { writeAudit } from "@/modules/audit/service";
import { webXelionClient } from "./web-client";

/** Server Actions behind the Settings → Xelion buttons. None of them changes anything in Xelion. */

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
    entityId: "xelion",
    after,
    ...(await getRequestMeta()),
  });
}

function gateMessage(err: ProcessorNotApprovedError): string {
  return err.reason === "disabled_by_environment"
    ? "Xelion is switched off in the server configuration (XELION_ENABLED=false)."
    : "Approve Xelion on this page first.";
}

export async function testXelionConnectionAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  try {
    // Clears a paused password login: the administrator is asking to try again now.
    await updateSyncState({ loginBlockedUntil: null });
    const r = await testConnection(webXelionClient());
    await audit(user.id, "xelion.connection_tested", { ok: true });
    refresh();
    const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "unknown");
    return { ok: true, message: `Connected to Xelion. Call history available from ${fmt(r.oldest)} to ${fmt(r.newest)}.` };
  } catch (err) {
    if (err instanceof ProcessorNotApprovedError) return { error: gateMessage(err) };
    await recordError(err);
    await audit(user.id, "xelion.connection_tested", { ok: false });
    refresh();
    return { error: err instanceof Error ? err.message : "Connection failed." };
  }
}

export async function startHistoricalSyncAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  try {
    await assertProcessorApproved("xelion");
  } catch (err) {
    if (err instanceof ProcessorNotApprovedError) return { error: gateMessage(err) };
    throw err;
  }
  const state = await getSyncState();
  if (state.historicalStatus === "running") return { error: "The historical import is already running." };
  await updateSyncState({
    historicalStatus: "running",
    historicalCursor: null,
    historicalStartedAt: new Date(),
    historicalCompletedAt: null,
    historicalPages: 0,
    paused: false,
  });
  await audit(user.id, "xelion.historical_sync_started");
  refresh();
  return { ok: true, message: "Historical import started. The worker imports about 100 calls per step; this page shows the progress." };
}

export async function setXelionPausedAction(paused: boolean): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  await updateSyncState({ paused });
  await audit(user.id, paused ? "xelion.sync_paused" : "xelion.sync_resumed");
  refresh();
  return { ok: true, message: paused ? "Synchronisation paused." : "Synchronisation resumed." };
}

export async function retryXelionAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  await updateSyncState({ lastError: null, lastErrorAt: null, consecutiveErrors: 0, loginBlockedUntil: null, paused: false });
  await audit(user.id, "xelion.errors_cleared");
  refresh();
  return { ok: true, message: "Errors cleared. The worker retries on its next round (within a few minutes)." };
}

/** Approve or suspend Xelion as an external processor (Super Admin). */
export async function setXelionApprovalAction(approve: boolean): Promise<FormState> {
  const user = await userWith("processors.approve");
  if (!user) return NOT_ALLOWED;
  const db = getDb();
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(externalProcessors).where(eq(externalProcessors.key, "xelion"));
    if (!before) throw new Error("Xelion processor record missing – run the database seed.");
    const after = approve
      ? { status: "approved" as const, approvedBy: user.id, approvedAt: new Date() }
      : { status: "suspended" as const, approvedBy: null, approvedAt: null };
    await tx.update(externalProcessors).set(after).where(eq(externalProcessors.key, "xelion"));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: approve ? "processor.approved" : "processor.suspended",
      entityType: "external_processor",
      entityId: "xelion",
      before: { status: before.status },
      after: { status: after.status },
      ...(await getRequestMeta()),
    });
  });
  refresh();
  return { ok: true, message: approve ? "Xelion approved." : "Xelion suspended. The CRM stops reading from Xelion." };
}
