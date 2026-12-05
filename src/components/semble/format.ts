/** Shared wording for Semble screens (patients, bookings, patient popup). */

/** "1980-12-04" → "4 Dec 1980" (a calendar date, so no time-zone shift). */
export function formatDob(v: string | null): string {
  if (!v) return "—";
  const [y, m, d] = v.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}

/** Age in whole years on `today` ("YYYY-MM-DD"), or null. */
export function ageOn(dob: string | null, today: string): number | null {
  if (!dob) return null;
  const [by, bm, bd] = dob.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  let age = ty! - by!;
  if (tm! < bm! || (tm === bm && td! < bd!)) age--;
  return age >= 0 && age < 130 ? age : null;
}

export type BookingStatusInput = { deleted: boolean; status: string | null };

/** Plain label and colours for a booking's status. */
export function bookingStatus(b: BookingStatusInput): { label: string; className: string } {
  if (b.deleted) return { label: "Cancelled", className: "bg-slate-100 text-slate-600 ring-slate-200" };
  switch (b.status) {
    case "pending":
    case "processing":
      return { label: "Awaiting payment", className: "bg-amber-50 text-amber-800 ring-amber-200" };
    case "failed":
      return { label: "Payment failed", className: "bg-rose-50 text-rose-700 ring-rose-200" };
    default:
      return { label: "Confirmed", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" };
  }
}

/** Adds/replaces/removes query parameters on a path. undefined or "" removes the parameter. */
export function withParams(path: string, current: Record<string, string | undefined>, changes: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...current, ...changes })) {
    if (v !== undefined && v !== "" && !(k === "page" && String(v) === "1")) p.set(k, String(v));
  }
  const q = p.toString();
  return q ? `${path}?${q}` : path;
}
