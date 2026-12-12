import type { CallCoachingNotes } from "@/db/schema/coaching";
import { MOMENT_TYPES } from "@/modules/coaching/contract";
import type { CallCoachingCell } from "@/modules/coaching/service";

/**
 * What the All Calls coaching popup shows for one call: only the coaching
 * points (did well, could improve, could have said), as plain data so it can
 * be passed to the browser. No summary, patient or caller details.
 */
export type CoachingPoints =
  | { state: "pending"; staff: string }
  | { state: "not_coached"; staff: string; reason: string | null }
  | {
      state: "coached";
      staff: string;
      wentWell: string | null;
      improve: string | null;
      couldSay: { text: string; staffSaid: string | null } | null;
      tip: string | null;
    };

export function coachingPoints(cell: CallCoachingCell): CoachingPoints {
  const staff = cell.staffName ?? "the staff member";
  if (cell.state === "pending") return { state: "pending", staff };
  if (cell.state === "unavailable") return { state: "not_coached", staff, reason: cell.reason };
  const n = cell.notes;
  if (!n.coachable) return { state: "not_coached", staff, reason: n.notCoachableReason };
  return { state: "coached", staff, wentWell: n.wentWell, ...improvement(n) };
}

/**
 * The improvement points, without saying the same thing twice. Newer notes
 * have an "improve" line; on older ones it is taken from the missed
 * opportunity or the first coaching moment. A tip is kept only when it is not
 * the same as the suggested words.
 */
function improvement(n: CallCoachingNotes) {
  const m = n.moments[0];
  const improve =
    n.improve ??
    (n.missedOpportunity ? n.missedOpportunity.what : m ? `${MOMENT_TYPES[m.type] ?? "Response"}${m.callerSaid ? `, when the caller said “${m.callerSaid}”` : ""}.` : null);
  const couldSay = m ? { text: m.couldSay, staffSaid: m.staffSaid ?? null } : null;
  const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  const tip = n.tip && !same(n.tip, improve) && !same(n.tip, couldSay?.text) ? n.tip : null;
  return { improve, couldSay, tip };
}
