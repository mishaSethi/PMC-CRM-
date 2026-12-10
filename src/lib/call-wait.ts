/**
 * Caller waiting time: how long an incoming caller waited before a staff member
 * picked up. Worked out from the call's own Xelion timestamps:
 *
 *   startedAt  = Xelion `date`           (the call reached the clinic's phone system)
 *   answeredAt = Xelion `callAnswerTime` (a staff member picked up)
 *   endedAt    = Xelion `callEndTime`    (the call ended)
 *
 * Waiting time is answeredAt - startedAt. It is NOT the call duration: Xelion's
 * durationSec is talk time only (answer to hang-up), and is never used here.
 * On the clinic's data answeredAt - startedAt equals Xelion's own
 * `callAnswerTimeSec` on every answered call.
 *
 * Xelion has no separate "started ringing a phone" time, so the wait runs from
 * when the call reached the phone system: any greeting, menu or queue time the
 * caller sat through is included, as the caller experiences it.
 *
 * Kinds:
 *   answered  - incoming, picked up by staff: `sec` = waiting time
 *   abandoned - incoming, missed: `sec` = how long the caller waited before the call ended unanswered
 *   voicemail - incoming, went to voicemail: no staff answer, so no waiting time
 *   none      - outgoing calls, and incoming calls Xelion gave no result for
 */

export type CallWait =
  | { kind: "answered"; sec: number }
  | { kind: "abandoned"; sec: number | null }
  | { kind: "voicemail" }
  | { kind: "none" };

type WaitInput = {
  direction: "inbound" | "outbound";
  outcome: "answered" | "missed" | "voicemail" | "outbound" | "unknown";
  startedAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
};

function secondsBetween(from: Date, to: Date): number | null {
  const ms = to.getTime() - from.getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round(ms / 1000);
}

export function callWait(c: WaitInput): CallWait {
  if (c.direction !== "inbound") return { kind: "none" };
  switch (c.outcome) {
    case "answered": {
      const sec = c.answeredAt ? secondsBetween(c.startedAt, c.answeredAt) : null;
      return sec === null ? { kind: "none" } : { kind: "answered", sec };
    }
    case "missed":
      return { kind: "abandoned", sec: c.endedAt ? secondsBetween(c.startedAt, c.endedAt) : null };
    case "voicemail":
      return { kind: "voicemail" };
    default:
      return { kind: "none" };
  }
}

/** "1 second", "15 seconds", "125 seconds (2m 05s)". */
export function formatWaitSeconds(sec: number): string {
  const base = `${sec.toLocaleString("en-GB")} ${sec === 1 ? "second" : "seconds"}`;
  if (sec < 60) return base;
  return `${base} (${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s)`;
}

/** Waiting-time bands used by the report and the list filter. Upper bound inclusive, in seconds. */
export const WAIT_BANDS = [
  { key: "0-5", label: "0–5 seconds", max: 5 },
  { key: "6-10", label: "6–10 seconds", max: 10 },
  { key: "11-15", label: "11–15 seconds", max: 15 },
  { key: "16-30", label: "16–30 seconds", max: 30 },
  { key: "31-60", label: "31–60 seconds", max: 60 },
  { key: "61-120", label: "1–2 minutes", max: 120 },
  { key: "121-300", label: "2–5 minutes", max: 300 },
  { key: "300+", label: "Over 5 minutes", max: null },
] as const;

/** Usual waits at one location over the last 30 days (modules/calls/waiting waitBenchmarks). */
export type WaitBenchmark = { answered: number; medianSec: number | null; avgSec: number | null; missedMedianSec: number | null };
/** Keyed by phone line (location) name. */
export type WaitBenchmarks = Record<string, WaitBenchmark>;

/** The call fields the waiting time details need. */
export type WaitCall = {
  id: string;
  direction: "inbound" | "outbound";
  outcome: "answered" | "missed" | "voicemail" | "outbound" | "unknown";
  startedAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
  durationSec: number | null;
  xelionUserName: string | null;
  phoneLineName: string | null;
};
