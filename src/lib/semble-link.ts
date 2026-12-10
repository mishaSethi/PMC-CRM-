import "server-only";

import { getEnv } from "@/lib/env";

/** Semble Patient IDs are 24 hex characters (e.g. 66c87355d7a9a90007bddf59). */
const PATIENT_ID = /^[a-f0-9]{24}$/i;

export type SembleProfileLink = { status: "ok"; url: string } | { status: "no_patient" } | { status: "not_configured" };

/**
 * The address of a patient's own profile in Semble, built from
 * SEMBLE_PATIENT_URL and the Patient ID. Never guesses: no valid Patient ID or
 * no configured address means no link.
 */
export function sembleProfileLink(patientId: string | null | undefined): SembleProfileLink {
  const id = patientId?.trim();
  if (!id || !PATIENT_ID.test(id)) return { status: "no_patient" };
  const template = getEnv().SEMBLE_PATIENT_URL;
  if (!template) return { status: "not_configured" };
  return { status: "ok", url: template.replace("{id}", encodeURIComponent(id)) };
}
