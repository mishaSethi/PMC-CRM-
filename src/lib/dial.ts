/**
 * Click-to-call: turns a phone number shown in the CRM into the link that opens
 * the calling app with the number filled in. Pure functions, used in the browser too.
 *
 * The link format is CLICK_TO_CALL_URL, with {number} (+447700900123),
 * {national} (07700900123) or {digits} (447700900123) where the number goes.
 * The default is the standard phone link, tel:{number} (RFC 3966): the browser
 * hands it to the computer's registered calling app (Xelion, where installed).
 */

export const DEFAULT_DIAL_TEMPLATE = "tel:{number}";

/** Schemes a dial link may use. */
const SCHEMES = /^(tel|callto|sip|https):/i;

/** Checks a CLICK_TO_CALL_URL value. "off" turns the links off. */
export function validDialTemplate(v: string): boolean {
  if (v === "off") return true;
  return SCHEMES.test(v) && /\{(number|national|digits)\}/.test(v) && !/\s/.test(v);
}

/** +447700900123 from "+44 7700 900123", "07700 900123", "0044 7700…" or "447700900123". Null when it is not a dialable number. */
export function normalisePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let n = raw.trim().replace(/[\s().-]/g, "");
  if (n.startsWith("00")) n = `+${n.slice(2)}`;
  else if (/^0\d{9,10}$/.test(n)) n = `+44${n.slice(1)}`;
  else if (/^44\d{10}$/.test(n)) n = `+${n}`;
  return /^\+[1-9]\d{6,14}$/.test(n) ? n : null;
}

/** The link that opens the calling app with this number, or null (links off / not a dialable number). */
export function dialUrl(template: string | null, raw: string | null | undefined): string | null {
  const number = normalisePhone(raw);
  if (!template || template === "off" || !number) return null;
  const national = number.startsWith("+44") ? `0${number.slice(3)}` : number;
  // The number is only "+" and digits (checked above), so it goes into the link as is: tel:+447700900123.
  return template.replace("{number}", number).replace("{national}", national).replace("{digits}", number.slice(1));
}
