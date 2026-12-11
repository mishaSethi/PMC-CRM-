import { describe, expect, it } from "vitest";
import { decodeRange, encodeRange, rangeBounds, rangeDays, rangeFromParams, rangeLabel, withRange } from "@/lib/date-range";

const today = "2026-12-11";

describe("CRM-wide date range", () => {
  it("reads the range from the URL; dates win over a period and are put in order", () => {
    expect(rangeFromParams({ period: "7d" })).toEqual({ period: "7d" });
    expect(rangeFromParams({ from: "2026-12-05", to: "2026-12-01", period: "all" })).toEqual({ period: "custom", from: "2026-12-01", to: "2026-12-05" });
    expect(rangeFromParams({ period: "upcoming" })).toBeNull();
    expect(rangeFromParams({ from: "2026-02-30" })).toBeNull();
  });

  it("stores and restores the range", () => {
    for (const r of [{ period: "30d" }, { period: "all" }, { period: "custom", from: "2026-11-01", to: "2026-11-30" }, { period: "custom", from: "2026-11-01" }] as const)
      expect(decodeRange(encodeRange(r))).toEqual(r.period === "custom" ? { period: "custom", from: r.from, to: "to" in r ? r.to : undefined } : r);
    expect(decodeRange("rubbish")).toBeNull();
  });

  it("fills in the stored range only when the URL has none", () => {
    expect(withRange({ q: "x" }, { period: "7d" })).toEqual({ q: "x", period: "7d" });
    expect(withRange({ from: "2026-12-01" }, { period: "7d" })).toEqual({ from: "2026-12-01" });
  });

  it("turns presets into whole clinic days", () => {
    expect(rangeDays({ period: "today" }, today)).toEqual({ from: today, to: today });
    expect(rangeDays({ period: "7d" }, today)).toEqual({ from: "2026-12-05", to: today });
    expect(rangeDays({ period: "all" }, today)).toEqual({ from: null, to: null });
    const b = rangeBounds({ period: "custom", from: "2026-07-01", to: "2026-07-01" }, today, "Europe/London");
    expect(b.start?.toISOString()).toBe("2026-06-30T23:00:00.000Z"); // midnight BST
    expect(b.end?.toISOString()).toBe("2026-07-01T23:00:00.000Z");
    expect(rangeLabel({ period: "custom", from: "2026-11-01", to: "2026-11-30" })).toBe("1 – 30 Nov 2026");
  });

});
