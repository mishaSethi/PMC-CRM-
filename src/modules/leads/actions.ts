"use server";

import { and, eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import { calls, leadActivities, leadCalls, leads, users } from "@/db/schema";
import { can, getCurrentUser, type CurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import { resolveScope } from "@/lib/rbac/permissions";
import { NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import { writeAudit } from "@/modules/audit/service";
import { getCallDetailForUser } from "@/modules/calls/service";
import { leadScopeWhere, stageLabel, STAGE_KEYS, type StageKey } from "./service";

/** Server Actions of the Leads module. Changes stay in the CRM (nothing is sent to Xelion or Semble). */

const NOT_ALLOWED: FormState = { error: "You do not have permission to change this lead." };

/** The lead, if the user may edit it (leads.update within their scope). */
async function editableLead(user: CurrentUser, id: string) {
  const scope = resolveScope(user.permissions, "leads.update");
  if (!scope || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const [row] = await getDb()
    .select({ id: leads.id, stage: leads.stage, ownerId: leads.ownerId, name: leads.name })
    .from(leads)
    .where(and(eq(leads.id, id), leadScopeWhere(user, scope)));
  return row ?? null;
}

async function log(leadId: string, userId: string, kind: string, text: string) {
  await getDb().insert(leadActivities).values({ leadId, userId, kind, text });
}

async function audit(user: CurrentUser, action: string, leadId: string, after?: unknown) {
  await writeAudit(getDb(), { actorType: "user", actorUserId: user.id, action, entityType: "lead", entityId: leadId, after, ...(await getRequestMeta()) });
}

/** Board drag-and-drop and the stage bar on the detail page. Lost needs a reason. */
export async function moveLeadAction(leadId: string, stage: StageKey, lostReason?: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return NOT_ALLOWED;
  const lead = await editableLead(user, leadId);
  if (!lead) return NOT_ALLOWED;
  if (!STAGE_KEYS.includes(stage)) return { error: "Unknown stage." };
  if (stage === "lost" && !(lostReason && Object.hasOwn(NOT_BOOKED_REASONS, lostReason))) return { error: "Choose why the lead was lost." };
  if (lead.stage === stage) return { ok: true };
  try {
    await getDb()
      .update(leads)
      .set({
        stage,
        stageSetManually: true,
        stageChangedAt: new Date(),
        lostReason: stage === "lost" ? lostReason : null,
        closedAt: stage === "won" || stage === "lost" ? new Date() : null,
        ...(stage === "contacted" ? { contactedAt: sql`coalesce(${leads.contactedAt}, now())` } : {}),
      })
      .where(eq(leads.id, leadId));
  } catch {
    // Re-opening a lead fails when the caller already has another open lead (one open lead per number).
    return { error: "This caller already has another open lead. Close that one first." };
  }
  await log(
    leadId,
    user.id,
    "stage",
    `${stageLabel(lead.stage)} → ${stageLabel(stage)}${stage === "lost" && lostReason ? ` (${NOT_BOOKED_REASONS[lostReason as keyof typeof NOT_BOOKED_REASONS]})` : ""}`,
  );
  await audit(user, "lead.stage_changed", leadId, { from: lead.stage, to: stage, lostReason });
  refresh();
  return { ok: true, message: `Moved to ${stageLabel(stage)}.` };
}

const detailsSchema = z.object({
  name: z.string().trim().max(120).optional(),
  dob: z.union([z.literal(""), z.iso.date()]).optional(),
  email: z.union([z.literal(""), z.email().max(200)]).optional(),
  serviceInterest: z.string().trim().max(200).optional(),
  locationInterest: z.string().trim().max(120).optional(),
  followUpAt: z.union([z.literal(""), z.iso.date()]).optional(),
  ownerId: z.string().optional(),
});

/** Edit the lead's details (detail page). */
export async function updateLeadAction(leadId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return NOT_ALLOWED;
  const lead = await editableLead(user, leadId);
  if (!lead) return NOT_ALLOWED;
  const parsed = detailsSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Please check the details: " + parsed.error.issues.map((i) => i.path.join(".")).join(", ") };
  const d = parsed.data;
  const empty = (v?: string) => (v ? v : null);

  let ownerId = lead.ownerId;
  if (d.ownerId !== undefined && d.ownerId !== (lead.ownerId ?? "")) {
    if (!can(user, "leads.assign")) return { error: "You do not have permission to assign leads." };
    ownerId = d.ownerId || null;
    if (ownerId) {
      const [u] = await getDb().select({ id: users.id }).from(users).where(and(eq(users.id, ownerId), eq(users.isActive, true)));
      if (!u) return { error: "That user cannot be assigned." };
    }
  }

  await getDb()
    .update(leads)
    .set({
      name: empty(d.name),
      dob: empty(d.dob),
      email: empty(d.email),
      serviceInterest: empty(d.serviceInterest),
      locationInterest: empty(d.locationInterest),
      followUpAt: empty(d.followUpAt),
      ownerId,
      detailsSource: "manual",
    })
    .where(eq(leads.id, leadId));
  await log(leadId, user.id, "details", ownerId !== lead.ownerId ? "Details updated and owner changed" : "Details updated");
  await audit(user, "lead.updated", leadId, { ...d });
  refresh();
  return { ok: true, message: "Saved." };
}

export async function addLeadNoteAction(leadId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return NOT_ALLOWED;
  const lead = await editableLead(user, leadId);
  if (!lead) return NOT_ALLOWED;
  const text = String(form.get("note") ?? "").trim();
  if (!text) return { error: "Write a note first." };
  if (text.length > 2000) return { error: "The note is too long (2,000 characters at most)." };
  await log(leadId, user.id, "note", text);
  refresh();
  return { ok: true, message: "Note added." };
}

/** "Add to leads" in the call popup, for an answered call that should be followed up. */
export async function createLeadFromCallAction(callId: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user || !resolveScope(user.permissions, "leads.update")) return NOT_ALLOWED;
  const call = await getCallDetailForUser(user, callId);
  if (!call) return { error: "Call not found." };
  const number = call.direction === "inbound" ? call.fromNumber : call.toNumber;
  const tail = (number ?? "").replace(/\D/g, "").slice(-10);
  if (tail.length !== 10) return { error: "This call has no usable phone number." };
  const db = getDb();
  const [open] = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.phoneTail, tail), sql`${leads.stage} not in ('won', 'lost')`));
  if (open) return { ok: true, message: "This caller already has an open lead." };
  const [c] = await db.select({ name: calls.fromName, line: calls.phoneLineName }).from(calls).where(eq(calls.id, callId));
  const [lead] = await db
    .insert(leads)
    .values({
      phone: number!,
      phoneTail: tail,
      name: call.direction === "inbound" && c?.name && !/^[+\d\s()-]+$/.test(c.name) ? c.name : null,
      source: "answered_call",
      stage: "contacted",
      contactedAt: call.startedAt,
      locationInterest: c?.line ?? null,
      ownerId: user.id,
      firstCallAt: call.startedAt,
      lastCallAt: call.startedAt,
    })
    .returning({ id: leads.id });
  await db.insert(leadCalls).values({ callId, leadId: lead!.id }).onConflictDoNothing();
  await log(lead!.id, user.id, "created", `Lead created by ${user.name} from a call`);
  await audit(user, "lead.created", lead!.id, { fromCall: callId });
  refresh();
  return { ok: true, message: "Lead created. The AI details are added automatically when the call has been analysed." };
}
