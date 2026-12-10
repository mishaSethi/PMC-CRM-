import { describe, expect, it } from "vitest";
import { callWait, formatWaitSeconds } from "@/lib/call-wait";

const t = (s: number) => new Date(Date.UTC(2026, 11, 9, 10, 0, s));

describe("callWait", () => {
  it("answered incoming call: time from start to pick-up, not the call duration", () => {
    expect(callWait({ direction: "inbound", outcome: "answered", startedAt: t(0), answeredAt: t(21), endedAt: t(59) })).toEqual({ kind: "answered", sec: 21 });
  });

  it("missed incoming call: how long the caller waited before the call ended", () => {
    expect(callWait({ direction: "inbound", outcome: "missed", startedAt: t(0), answeredAt: null, endedAt: t(48) })).toEqual({ kind: "abandoned", sec: 48 });
    expect(callWait({ direction: "inbound", outcome: "missed", startedAt: t(0), answeredAt: null, endedAt: null })).toEqual({ kind: "abandoned", sec: null });
  });

  it("voicemail, outgoing and unknown calls have no waiting time", () => {
    expect(callWait({ direction: "inbound", outcome: "voicemail", startedAt: t(0), answeredAt: t(1), endedAt: t(30) })).toEqual({ kind: "voicemail" });
    expect(callWait({ direction: "outbound", outcome: "answered", startedAt: t(0), answeredAt: t(9), endedAt: t(30) })).toEqual({ kind: "none" });
    expect(callWait({ direction: "inbound", outcome: "unknown", startedAt: t(0), answeredAt: null, endedAt: t(3) })).toEqual({ kind: "none" });
  });

  it("never reports a negative wait", () => {
    expect(callWait({ direction: "inbound", outcome: "answered", startedAt: t(10), answeredAt: t(5), endedAt: t(30) })).toEqual({ kind: "none" });
  });
});

describe("formatWaitSeconds", () => {
  it("shows seconds, with minutes added past one minute", () => {
    expect(formatWaitSeconds(1)).toBe("1 second");
    expect(formatWaitSeconds(15)).toBe("15 seconds");
    expect(formatWaitSeconds(125)).toBe("125 seconds (2m 05s)");
  });
});
