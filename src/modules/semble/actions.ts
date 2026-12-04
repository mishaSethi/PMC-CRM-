"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { externalProcessors } from "@/db/schema";
import { assertProcessorApproved, ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { SembleClient } from "@/integrations/semble/client";
import { errorReason, getSyncState, recordError, testConnection, updateSyncState, writeLog } from "@/integrations/semble/sync";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { writeAudit } from "@/modules/audit/service";

/** Server Actions behind the Settings → Semble buttons. None of them changes anything in Semble. */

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
    entityId: "semble",
    after,
    ...(await getRequestMeta()),
  });
}

function gateMessage(err: ProcessorNotApprovedError): string {
  return err.reason === "disabled_by_environment"
    ? "Semble is switched off in the server configuration (SEMBLE_ENABLED=false)."
    : "Approve Semble on this page first.";
}

export async function testSembleConnectionAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  const startedAt = new Date();
  try {
    const r = await testConnection(new SembleClient());
    await writeLog({ kind: "connection_test", startedAt, detail: `Connection test by ${user.name}: OK` });
    await audit(user.id, "semble.connection_tested", { ok: true });
    refresh();
    return {
      ok: true,
      message: `Connected to Semble (read-only). Patients visible: ${r.patientsVisible ? "yes" : "none found"}. Bookings in the last/next year: ${r.bookingsVisible ? "yes" : "none found"}.`,
    };
  } catch (err) {
    if (err instanceof ProcessorNotApprovedError) return { error: gateMessage(err) };
    await recordError(err);
    await writeLog({ kind: "connection_test", ok: false, startedAt, detail: `Connection test failed: ${errorReason(err)}` });
    await audit(user.id, "semble.connection_tested", { ok: false });
    refresh();
    return { error: err instanceof Error ? err.message : "Connection failed." };
  }
}

export async function startSembleImportAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  try {
    await assertProcessorApproved("semble");
  } catch (err) {
    if (err instanceof ProcessorNotApprovedError) return { error: gateMessage(err) };
    throw err;
  }
  const state = await getSyncState();
  if (state.patientsStatus === "running" || state.bookingsStatus === "running") return { error: "The import is already running." };
  await updateSyncState({
    patientsStatus: "running",
    patientsCursor: null,
    patientsPages: 0,
    patientsCompletedAt: null,
    bookingsStatus: "running",
    bookingsWindowStart: null,
    bookingsPage: 1,
    bookingsPages: 0,
    bookingsCompletedAt: null,
    paused: false,
  });
  await audit(user.id, "semble.import_started");
  refresh();
  return { ok: true, message: "Import started: patients first, then bookings. This page shows the progress." };
}

export async function setSemblePausedAction(paused: boolean): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  await updateSyncState({ paused });
  await audit(user.id, paused ? "semble.sync_paused" : "semble.sync_resumed");
  refresh();
  return { ok: true, message: paused ? "Synchronisation paused." : "Synchronisation resumed." };
}

export async function retrySembleAction(): Promise<FormState> {
  const user = await userWith("settings.manage");
  if (!user) return NOT_ALLOWED;
  await updateSyncState({ lastError: null, lastErrorAt: null, consecutiveErrors: 0, paused: false });
  await audit(user.id, "semble.errors_cleared");
  refresh();
  return { ok: true, message: "Errors cleared. The worker retries on its next round." };
}

/** Approve or suspend Semble as an external processor (Super Admin). */
export async function setSembleApprovalAction(approve: boolean): Promise<FormState> {
  const user = await userWith("processors.approve");
  if (!user) return NOT_ALLOWED;
  await getDb().transaction(async (tx) => {
    const [before] = await tx.select().from(externalProcessors).where(eq(externalProcessors.key, "semble"));
    if (!before) throw new Error("Semble processor record missing – run the database seed.");
    const after = approve
      ? { status: "approved" as const, approvedBy: user.id, approvedAt: new Date() }
      : { status: "suspended" as const, approvedBy: null, approvedAt: null };
    await tx.update(externalProcessors).set(after).where(eq(externalProcessors.key, "semble"));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: approve ? "processor.approved" : "processor.suspended",
      entityType: "external_processor",
      entityId: "semble",
      before: { status: before.status },
      after: { status: after.status },
      ...(await getRequestMeta()),
    });
  });
  refresh();
  return { ok: true, message: approve ? "Semble approved." : "Semble suspended. The CRM stops reading from Semble." };
}
