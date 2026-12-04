import type { XelionCommunication } from "./types";

/**
 * Converts Xelion call records to CRM call rows. Pure functions, no I/O.
 *
 * Xelion timestamps have no zone marker. They are UTC: on the clinic's tenant,
 * the morning call peak starts an hour earlier in summer than in winter, which
 * is what UTC timestamps of UK-local activity look like.
 */

const NAIVE_TS = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;

export function parseXelionTime(value: string | undefined | null): Date | null {
  if (!value) return null;
  const m = NAIVE_TS.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Formats a Date as Xelion's naive UTC timestamp, for query parameters. */
export function formatXelionTime(value: Date): string {
  return value.toISOString().slice(0, 19).replace("T", " ");
}

export type MappedCall = {
  xelionOid: string;
  xelionCallId: string | null;
  xelionCallFlowId: string | null;
  direction: "inbound" | "outbound";
  outcome: "answered" | "missed" | "voicemail" | "outbound" | "unknown";
  xelionStatus: string | null;
  isExternal: boolean | null;
  isVoicemail: boolean;
  isConference: boolean;
  fromNumber: string | null;
  fromName: string | null;
  toNumber: string | null;
  toName: string | null;
  startedAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
  durationSec: number | null;
  onHoldSec: number | null;
  wrapUpSec: number | null;
  xelionUserRef: string | null;
  xelionUserName: string | null;
  phoneLineRef: string | null;
  phoneLineName: string | null;
  trunk: string | null;
  recordingStatus: string | null;
  recordingAvailable: boolean;
  details: Record<string, unknown>;
  xelionLastModified: Date | null;
};

export class UnreadableRecordError extends Error {
  constructor(
    public readonly oid: string | undefined,
    reason: string,
  ) {
    super(`Xelion record ${oid ?? "(no id)"} skipped: ${reason}`);
    this.name = "UnreadableRecordError";
  }
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

export function isCallLog(c: Pick<XelionCommunication, "objectType">): boolean {
  return c.objectType === "CallLog";
}

export function outcomeOf(c: Pick<XelionCommunication, "status" | "incoming" | "voicemail">): MappedCall["outcome"] {
  switch (c.status) {
    case "Answer":
      return "answered";
    case "NoAnswer":
      return "missed";
    case "Voicemail":
      return "voicemail";
  }
  if (c.voicemail === true) return "voicemail";
  if (c.incoming === false) return "outbound";
  return "unknown";
}

/** Maps one Xelion CallLog. Throws UnreadableRecordError when a required value is missing. */
export function mapCall(c: XelionCommunication): MappedCall {
  const oid = text(c.oid);
  if (!oid) throw new UnreadableRecordError(undefined, "no oid");
  if (!isCallLog(c)) throw new UnreadableRecordError(oid, `not a call (${c.objectType})`);
  const startedAt = parseXelionTime(c.date);
  if (!startedAt) throw new UnreadableRecordError(oid, "missing or unreadable date");
  if (typeof c.incoming !== "boolean") throw new UnreadableRecordError(oid, "direction unknown");

  const from = c.participants?.find((p) => p.role === "rtFrom");
  const to = c.participants?.find((p) => p.role === "rtTo");
  const nameOf = (p: typeof from) => text(p?.commonName) ?? text(p?.addressable?.commonName);

  const details: Record<string, unknown> = {};
  for (const key of ["transferredFromName", "transferredToName", "afterCallType", "callbackPhoneNumber"] as const) {
    const v = text(c[key]);
    if (v) details[key] = v;
  }
  if (typeof c.callAnswerTimeSec === "number") details.answerAfterSec = c.callAnswerTimeSec;
  if (typeof c.voicemailDuration === "number") details.voicemailDurationSec = c.voicemailDuration;

  const recordingStatus = text(c.recordingStatus);

  return {
    xelionOid: oid,
    xelionCallId: text(c.callId),
    xelionCallFlowId: text(c.callFlowId),
    direction: c.incoming ? "inbound" : "outbound",
    outcome: outcomeOf(c),
    xelionStatus: text(c.status),
    isExternal: typeof c.external === "boolean" ? c.external : null,
    isVoicemail: c.voicemail === true,
    isConference: c.isConferenceCall === true,
    fromNumber: text(from?.address),
    fromName: nameOf(from),
    toNumber: text(to?.address),
    toName: nameOf(to),
    startedAt,
    answeredAt: parseXelionTime(c.callAnswerTime),
    endedAt: parseXelionTime(c.callEndTime),
    durationSec: int(c.durationSec),
    onHoldSec: int(c.onHoldDuration),
    wrapUpSec: int(c.wrapUpTime),
    xelionUserRef: text(c.userProfile?.oid),
    xelionUserName: text(c.userProfile?.commonName),
    phoneLineRef: text(c.phoneLine?.oid),
    phoneLineName: text(c.phoneLine?.commonName),
    trunk: text(c.trunk),
    recordingStatus,
    recordingAvailable: recordingStatus === "recorded",
    details,
    xelionLastModified: parseXelionTime(c.lastModified),
  };
}
