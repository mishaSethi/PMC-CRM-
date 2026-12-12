import { describe, expect, it } from "vitest";
import { parseCallCoaching, parseStaffSummary, quoteIn, squash } from "@/modules/coaching/contract";

const staff = squash("Good morning, Private Medical Clinic. How can I help? We haven't got you down in our system.");
const caller = squash("I'd like to book a blood test, how much is it? I'll think about it.");
const sides = { staff, caller, all: `${staff} ${caller}` };

const answer = (over: Record<string, unknown> = {}) => ({
  coachable: true,
  not_coachable_reason: null,
  summary: "Caller asked about a blood test.",
  outcome: "interested_not_booked",
  caller_interest: "Blood test",
  score: 12,
  went_well: "Clear greeting.",
  moments: [
    { type: "missed_booking", caller_said: "how much is it?", staff_said: "We haven't got you down in our system", could_say: "I can book that for you now." },
    { type: "bogus", caller_said: "I never said this", staff_said: "Nor this", could_say: "x" },
    { type: "closing", caller_said: null, staff_said: null, could_say: "Third moment is dropped." },
  ],
  missed_opportunity: { what: "Blood test booking", caller_said: "I'd like to book a blood test" },
  tip: "n/a",
  ...over,
});

describe("quoteIn", () => {
  it("keeps words that were said, ignoring punctuation and case", () => {
    expect(quoteIn("good morning private medical clinic", staff)).toBe("good morning private medical clinic");
  });
  it("drops words that were not said, and accepts shortened quotes", () => {
    expect(quoteIn("We can book you in today", staff)).toBeNull();
    expect(quoteIn("Good morning ... How can I help?", staff)).toBe("Good morning ... How can I help?");
  });
});

describe("parseCallCoaching", () => {
  const n = parseCallCoaching(answer(), sides);
  it("keeps quotes only from the right speaker's side", () => {
    expect(n.moments[0]!.staffSaid).toBe("We haven't got you down in our system");
    expect(n.moments[0]!.callerSaid).toBe("how much is it?");
    expect(n.moments[1]!.type).toBe("other");
    expect(n.moments[1]!.staffSaid).toBeNull();
    expect(n.moments[1]!.callerSaid).toBeNull();
  });
  it("keeps at most two moments", () => {
    expect(n.moments).toHaveLength(2);
  });
  it("keeps a missed opportunity only with the caller's own words", () => {
    expect(n.missedOpportunity).toEqual({ what: "Blood test booking", callerSaid: "I'd like to book a blood test" });
    expect(parseCallCoaching(answer({ missed_opportunity: { what: "A scan", caller_said: "I want a scan" } }), sides).missedOpportunity).toBeNull();
    expect(parseCallCoaching(answer({ missed_opportunity: { what: null, caller_said: null } }), sides).missedOpportunity).toBeNull();
  });
  it("keeps the score in 1–10, removes placeholders and cuts long text", () => {
    expect(n.score).toBe(10);
    expect(n.tip).toBeNull();
    const long = parseCallCoaching(answer({ summary: Array(80).fill("word").join(" ") }), sides);
    expect(long.summary.split(" ").length).toBeLessThanOrEqual(46);
  });
  it("clears the coaching when the call cannot be coached", () => {
    const x = parseCallCoaching(answer({ coachable: false, not_coachable_reason: "Internal call", improve: "Offer a booking." }), sides);
    expect(x).toMatchObject({ coachable: false, notCoachableReason: "Internal call", score: null, improve: null, moments: [], missedOpportunity: null, tip: null });
  });
  it("keeps what could have been handled better, dropping placeholders and older answers without it", () => {
    expect(parseCallCoaching(answer({ improve: "Offer to book the blood test once the price is given." }), sides).improve).toBe(
      "Offer to book the blood test once the price is given.",
    );
    expect(parseCallCoaching(answer({ improve: "N/A" }), sides).improve).toBeNull();
    expect(parseCallCoaching(answer({ improve: null }), sides).improve).toBeNull();
    expect(n.improve).toBeNull();
  });
});

describe("parseStaffSummary", () => {
  it("keeps examples only for real call references", () => {
    const refs = new Map([["C1", { callId: "call-1", text: squash("how much is it") }]]);
    const s = parseStaffSummary(
      {
        overview: "Polite.",
        strengths: [{ point: "Greeting", detail: "Clear.", examples: [{ call: "c1", quote: "how much is it?" }, { call: "C9", quote: null }] }],
        weaknesses: [],
        recurring: [{ area: "Closing", calls: 7, advice: "Agree a next step.", suggested_phrase: null, examples: [{ call: "C1", quote: "made up" }] }],
        focus: ["One", "Two", "Three", "Four"],
      },
      refs,
    );
    expect(s.strengths[0]!.examples).toEqual([{ callId: "call-1", quote: "how much is it?" }]);
    expect(s.recurring[0]).toMatchObject({ calls: 1, examples: [{ callId: "call-1", quote: null }] });
    expect(s.focus).toHaveLength(3);
  });
});
