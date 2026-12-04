import { z } from "zod";

/** Password rules, shared by forms (client) and Server Actions. */

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Password rules: long rather than complex (NCSC / NIST guidance). */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine((v) => v.trim().length === v.length, "Remove spaces from the start and end")
  .refine((v) => new Set(v).size >= 5, "Use a less repetitive password");

/** Extra check that the password does not contain the user's email name or own name. */
export function passwordContainsPersonalInfo(password: string, email: string, name: string): boolean {
  const pw = password.toLowerCase();
  const candidates = [email.split("@")[0], ...name.split(/\s+/)]
    .map((s) => s.toLowerCase())
    .filter((s) => s.length >= 4);
  return candidates.some((c) => pw.includes(c));
}
