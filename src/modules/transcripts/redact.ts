import type { TranscriptEntity } from "@/db/schema";

/**
 * Payment and security details said on a call (card numbers, security codes,
 * expiry dates, passwords, bank details) are blanked out wherever a transcript
 * is shown or sent on – AssemblyAI marks them, and long digit runs are caught
 * as a fallback (a card number split over two lines of the conversation).
 */

export const SENSITIVE_ENTITY_TYPES = new Set(["credit_card_number", "credit_card_cvv", "credit_card_expiration", "banking_information", "password"]);
export const HIDDEN_TEXT = "[hidden]";

/** 12 or more digits, optionally separated by spaces or dashes (card / account numbers). */
const LONG_DIGITS = /\b\d(?:[ -]?\d){11,}\b/g;
/** "security code / CVV / CVC … 123" */
const SECURITY_CODE = /\b(cvv|cvc|cv2|security (?:code|number)|three digits?(?: on the back)?)\b([^.\d]{0,30})\d{3,4}\b/gi;

export function sensitiveTexts(entities: TranscriptEntity[] | null | undefined): string[] {
  return (entities ?? []).filter((e) => SENSITIVE_ENTITY_TYPES.has(e.type) && e.text.trim().length >= 3).map((e) => e.text);
}

export function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join(HIDDEN_TEXT);
  return out.replace(LONG_DIGITS, HIDDEN_TEXT).replace(SECURITY_CODE, (_m, label: string, gap: string) => `${label}${gap}${HIDDEN_TEXT}`);
}
