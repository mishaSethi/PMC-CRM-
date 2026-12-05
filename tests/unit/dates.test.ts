import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { describe, expect, it } from "vitest";
import { addDays, addMonths, daysBetween, endOfMonth, formatDayRange, parseDay, startOfDayIn, startOfWeek, todayIn } from "../../src/lib/dates";
import { parseCallFilters, periodLabel, periodRange, periodStart } from "../../src/modules/calls/service";

describe("calendar days", () => {
  it("accepts only real days", () => {
    expect(parseDay("2026-12-05")).toBe("2026-12-05");
    expect(parseDay("2026-02-30")).toBeUndefined();
    expect(parseDay("2026-13-01")).toBeUndefined();
    expect(parseDay("5/12/2026")).toBeUndefined();
    expect(parseDay("1999-01-01")).toBeUndefined();
    expect(parseDay(undefined)).toBeUndefined();
  });

  it("does day, week and month arithmetic", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-01");
    expect(startOfWeek("2026-12-05")).toBe("2026-11-30"); // Saturday -> Monday
    expect(startOfWeek("2026-11-30")).toBe("2026-11-30");
    expect(endOfMonth("2028-02-10")).toBe("2028-02-29");
    expect(daysBetween("2026-11-01", "2026-11-30")).toBe(30);
  });

  it("finds midnight in the clinic's zone, including clock-change days", () => {
    expect(startOfDayIn("2026-12-05", "Europe/London").toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(startOfDayIn("2026-07-01", "Europe/London").toISOString()).toBe("2026-06-30T23:00:00.000Z");
    expect(startOfDayIn("2026-03-29", "Europe/London").toISOString()).toBe("2026-03-29T00:00:00.000Z"); // clocks go forward at 01:00
    expect(startOfDayIn("2026-10-25", "Europe/London").toISOString()).toBe("2026-10-24T23:00:00.000Z"); // still BST at midnight
  });

  it("uses the clinic's date, not the browser's", () => {
    // 23:30 in London on 4 Dec is already 5 Dec in India.
    expect(todayIn("Europe/London", new Date("2026-12-04T23:30:00Z"))).toBe("2026-12-04");
    expect(todayIn("Asia/Kolkata", new Date("2026-12-04T23:30:00Z"))).toBe("2026-12-05");
  });

  it("labels ranges", () => {
    expect(formatDayRange("2026-12-05", "2026-12-05")).toBe("5 Dec 2026");
    expect(formatDayRange("2026-11-01", "2026-11-30")).toBe("1 – 30 Nov 2026");
    expect(formatDayRange("2026-11-28", "2026-12-05")).toBe("28 Nov – 5 Dec 2026");
    expect(formatDayRange("2025-12-29", "2026-01-04")).toBe("29 Dec 2025 – 4 Jan 2026");
  });
});

describe("call filters with a date range", () => {
  it("turns from/to into a custom range, fixing a reversed order", () => {
    const f = parseCallFilters({ from: "2026-11-30", to: "2026-11-01", period: "7d" });
    expect(f).toMatchObject({ period: "custom", from: "2026-11-01", to: "2026-11-30" });
    expect(periodLabel(f)).toBe("1 – 30 Nov 2026");
    const { start, end } = periodRange(f, "Europe/London");
    expect(start?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(end?.toISOString()).toBe("2026-12-01T00:00:00.000Z"); // the whole of 30 Nov is included
  });

  it("counts 'last N days' as whole days in clinic time, like the Dashboard", () => {
    const now = new Date("2026-12-05T09:53:00Z");
    expect(periodStart("30d", "Europe/London", now)?.toISOString()).toBe("2026-11-06T00:00:00.000Z");
    expect(periodStart("7d", "Europe/London", now)?.toISOString()).toBe("2026-11-29T00:00:00.000Z");
    expect(periodStart("today", "Europe/London", now)?.toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(periodStart("today", "Europe/London", new Date("2026-07-01T10:00:00Z"))?.toISOString()).toBe("2026-06-30T23:00:00.000Z");
  });

  it("ignores invalid days and keeps presets", () => {
    const f = parseCallFilters({ from: "nonsense", period: "all" });
    expect(f).toMatchObject({ period: "all", from: undefined, to: undefined });
    expect(periodRange(f, "Europe/London")).toEqual({ start: null, end: null });
  });
});
