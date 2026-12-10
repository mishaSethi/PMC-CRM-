import { describe, expect, it } from "vitest";
import { parseCallCoaching, qualityScore } from "@/modules/coaching/contract";

const sides = { staff: "the price is thirty five pounds", caller: "how much is it", all: "how much is it the price is thirty five pounds" };
const base = {
  coachable: true,
  not_coachable_reason: null,
  summary: "Caller asked about a blood test.",
  outcome: "booked",
  caller_interest: "Blood test",
  score: 8,
  went_well: null,
  moments: [],
  missed_opportunity: { what: null, caller_said: null },
  tip: null,
};

describe("call quality score", () => {
  it("counts only the checks that applied", () => {
    expect(
      qualityScore({
        pricing: { result: "yes", reason: null },
        booking: { result: "yes", reason: null },
        objection: { result: "na", reason: null },
        alternative: { result: "na", reason: null },
        tone: { result: "no", reason: null },
      }),
    ).toBe(67);
  });

  it("is null when no check applied or there are no checks", () => {
    const na = { result: "na", reason: null } as const;
    expect(qualityScore({ pricing: na, booking: na, objection: na, alternative: na, tone: na })).toBeNull();
    expect(qualityScore(null)).toBeNull();
  });

  it("parses the checks; unknown or missing results count as not applicable", () => {
    const notes = parseCallCoaching(
      {
        ...base,
        quality_checks: {
          pricing: { result: "yes", reason: "Gave £35 the first time asked." },
          booking: { result: "yes", reason: null },
          objection: { result: "not_applicable", reason: null },
          tone: { result: "maybe", reason: null },
        },
      },
      sides,
    );
    expect(notes.quality?.pricing).toEqual({ result: "yes", reason: "Gave £35 the first time asked." });
    expect(notes.quality?.objection.result).toBe("na");
    expect(notes.quality?.alternative.result).toBe("na");
    expect(notes.quality?.tone.result).toBe("na");
    expect(qualityScore(notes.quality)).toBe(100);
  });

  it("has no checks on a call that cannot be coached", () => {
    const notes = parseCallCoaching({ ...base, coachable: false, not_coachable_reason: "Internal call" }, sides);
    expect(notes.quality).toBeNull();
  });
});
