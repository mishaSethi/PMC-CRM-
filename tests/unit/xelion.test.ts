import { describe, expect, it } from "vitest";
import { formatXelionTime, mapCall, outcomeOf, parseXelionTime, UnreadableRecordError } from "@/integrations/xelion/mapper";
import { decryptToken, encryptToken } from "@/integrations/xelion/session-crypto";
import type { XelionCommunication } from "@/integrations/xelion/types";

// Shape taken from a real CallLog (with invented numbers and names).
const answered: XelionCommunication = {
  oid: "4623131",
  objectType: "CallLog",
  date: "2026-07-15 17:50:10",
  durationSec: 51,
  status: "Answer",
  incoming: true,
  external: true,
  voicemail: false,
  isConferenceCall: false,
  participants: [
    { role: "rtTo", address: "+441234567890", commonName: "Clinic reception" },
    { role: "rtFrom", address: "+447700900123", addressable: { objectType: "UnknownAddressable" } },
  ],
  callId: "",
  callFlowId: "flow-1",
  callAnswerTime: "2026-07-15 17:51:02",
  callAnswerTimeSec: 52,
  callEndTime: "2026-07-15 17:51:53",
  onHoldDuration: 0,
  wrapUpTime: 10,
  trunk: "",
  phoneLine: { oid: "100", commonName: "Reception line" },
  userProfile: { oid: "200", commonName: "Sam Agent" },
  recordingStatus: "recorded",
  transferredFromName: "",
  lastModified: "2026-07-15 20:51:00",
};

describe("Xelion time", () => {
  it("reads Xelion's zone-less timestamps as UTC", () => {
    expect(parseXelionTime("2026-07-15 17:50:10")?.toISOString()).toBe("2026-07-15T17:50:10.000Z");
    expect(parseXelionTime("not a date")).toBeNull();
    expect(parseXelionTime(undefined)).toBeNull();
  });
  it("formats query timestamps the same way", () => {
    expect(formatXelionTime(new Date("2026-12-04T07:03:36.789Z"))).toBe("2026-12-04 07:03:36");
  });
});

describe("mapCall", () => {
  it("maps an answered incoming call", () => {
    const m = mapCall(answered);
    expect(m).toMatchObject({
      xelionOid: "4623131",
      direction: "inbound",
      outcome: "answered",
      fromNumber: "+447700900123",
      fromName: null,
      toNumber: "+441234567890",
      toName: "Clinic reception",
      durationSec: 51,
      xelionUserRef: "200",
      xelionUserName: "Sam Agent",
      phoneLineName: "Reception line",
      recordingAvailable: true,
      xelionCallId: null, // empty string from Xelion is stored as "not provided"
      trunk: null,
    });
    expect(m.startedAt.toISOString()).toBe("2026-07-15T17:50:10.000Z");
    expect(m.endedAt?.toISOString()).toBe("2026-07-15T17:51:53.000Z");
    expect(m.details).toEqual({ answerAfterSec: 52 });
  });

  it("derives outcomes from Xelion's status", () => {
    expect(outcomeOf({ status: "NoAnswer", incoming: true })).toBe("missed");
    expect(outcomeOf({ status: "Voicemail", incoming: true })).toBe("voicemail");
    expect(outcomeOf({ status: undefined, incoming: false })).toBe("outbound");
    expect(outcomeOf({ status: "SomethingNew", incoming: true })).toBe("unknown");
  });

  it("does not invent a recording", () => {
    expect(mapCall({ ...answered, recordingStatus: "unknown" }).recordingAvailable).toBe(false);
    expect(mapCall({ ...answered, recordingStatus: undefined }).recordingAvailable).toBe(false);
  });

  it("rejects records it cannot read instead of guessing", () => {
    expect(() => mapCall({ ...answered, date: undefined })).toThrow(UnreadableRecordError);
    expect(() => mapCall({ ...answered, incoming: undefined })).toThrow(UnreadableRecordError);
    expect(() => mapCall({ ...answered, objectType: "XCCUserChat" })).toThrow(UnreadableRecordError);
  });
});

describe("session token encryption", () => {
  it("round-trips and fails closed with the wrong key", () => {
    const stored = encryptToken("secret-token", "password-1");
    expect(stored).not.toContain("secret-token");
    expect(decryptToken(stored, "password-1")).toBe("secret-token");
    expect(decryptToken(stored, "password-2")).toBeNull();
    expect(decryptToken("garbage", "password-1")).toBeNull();
  });
});
