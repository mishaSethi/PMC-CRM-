"use server";

import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { SembleClient, SembleError } from "@/integrations/semble/client";
import { upsertPatients } from "@/integrations/semble/sync";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { pathWith, tokenFor } from "@/modules/search-tokens/service";
import { PROFILE_PATH, profileTargetFor } from "./profile";

/**
 * Clicking a phone number anywhere in the CRM: the address of that person's
 * profile. A Semble patient's profile (by Semble Patient ID) when exactly one
 * Semble patient has the number, otherwise the number's own profile, with the
 * number swapped for a search code so it is not in the URL. `href: null` for
 * the clinic's own lines and anything that is not a phone number (the caller
 * then offers to call it instead).
 */
export async function patientProfileHrefAction(number: string): Promise<{ href: string | null }> {
  const user = await getCurrentUser();
  if (!user || typeof number !== "string" || number.length > 40) return { href: null };
  const target = await profileTargetFor(user, number);
  if (!target) return { href: null };
  if ("sembleId" in target) return { href: pathWith(PROFILE_PATH, { p: target.sembleId }) };
  const code = await tokenFor(user.id, target.phone);
  return { href: code ? pathWith(PROFILE_PATH, { s: code }) : null };
}

/**
 * "Refresh from Semble" on a patient profile: reads this one patient again with
 * Semble's patient(id) query (read-only; nothing is sent to Semble but the
 * query) and updates the CRM's copy. Bookings keep coming in through the
 * Semble worker, which checks for changes every minute.
 */
export async function refreshPatientFromSembleAction(sembleId: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user || !can(user, "semble.read")) return { error: "You do not have permission to do this." };
  if (typeof sembleId !== "string" || !/^[0-9a-f]{24}$/i.test(sembleId)) return { error: "This is not a Semble Patient ID." };
  try {
    const p = await new SembleClient().getPatient(sembleId);
    if (!p) return { error: "Semble did not return this patient. They may have been removed or merged in Semble." };
    const saved = (await upsertPatients([p])).saved;
    await writeAudit(getDb(), {
      actorType: "user",
      actorUserId: user.id,
      action: "patient.semble_refreshed",
      entityType: "semble_patient",
      entityId: sembleId,
      ...(await getRequestMeta()),
    });
    refresh();
    return saved > 0 ? { ok: true, message: "Patient details updated from Semble." } : { error: "Semble's answer for this patient could not be saved." };
  } catch (err) {
    if (err instanceof ProcessorNotApprovedError)
      return { error: err.reason === "disabled_by_environment" ? "Semble is switched off in the server configuration." : "Semble is not approved yet (Settings → Semble)." };
    if (err instanceof SembleError) return { error: err.message };
    return { error: "Semble could not be reached. Please try again." };
  }
}
