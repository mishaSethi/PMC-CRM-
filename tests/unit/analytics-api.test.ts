import { describe, expect, it } from "vitest";
import { ATTRIBUTION_MISSING, bucketOf, CLINICS, fillAttribution, fillDaily, fillHourly, parseKeywordKind, parseQuery, REASON_BUCKETS, type ApiQuery } from "@/modules/analytics-api/contract";
import { NOT_BOOKED_REASONS } from "@/modules/analysis/contract";

const p = (s: string) => new URLSearchParams(s);
const NOW = new Date("2026-12-18T10:00:00Z");

describe("analytics API parameters", () => {
  it("defaults to the 30 days ending today (UK)", () => {
    expect(parseQuery(p(""), NOW)).toEqual({ ok: true, query: { from: "2026-11-19", to: "2026-12-18", clinic: null } });
  });

  it("uses the UK date, not UTC, just after midnight in summer", () => {
    // 23:30 UTC on 30 Jun = 00:30 BST on 1 Jul
    const r = parseQuery(p(""), new Date("2026-06-30T23:30:00Z"));
    expect(r.ok && r.query.to).toBe("2026-07-01");
  });

  it("rejects bad dates, reversed and too-long ranges", () => {
    expect(parseQuery(p("from=2026-13-01"), NOW)).toMatchObject({ ok: false, message: expect.stringContaining("from") });
    expect(parseQuery(p("to=2026-02-30"), NOW)).toMatchObject({ ok: false, message: expect.stringContaining("to") });
    expect(parseQuery(p("from=2026-12-10&to=2026-12-01"), NOW)).toMatchObject({ ok: false });
    expect(parseQuery(p("from=2024-01-01&to=2026-12-01"), NOW)).toMatchObject({ ok: false, message: expect.stringContaining("366") });
    expect(parseQuery(p("from=2026-01-01&to=2026-12-31"), NOW).ok).toBe(true);
  });

  it("accepts a clinic in any letter case and refuses unknown ones", () => {
    expect(parseQuery(p("clinic=birmingham&from=2026-12-01&to=2026-12-02"), NOW)).toMatchObject({ ok: true, query: { clinic: "Birmingham" } });
    expect(parseQuery(p("clinic=All&from=2026-12-01&to=2026-12-02"), NOW)).toMatchObject({ ok: true, query: { clinic: null } });
    expect(parseQuery(p("clinic=Merima"), NOW)).toMatchObject({ ok: false });
  });

  it("reports staff lines only in All, and Manchester Clinic Room as Manchester", () => {
    expect(CLINICS).not.toContain("Merima");
    expect(CLINICS).not.toContain("Manchester Clinic Room");
    expect(CLINICS).toContain("Manchester");
  });

  it("checks the keyword kind", () => {
    expect(parseKeywordKind(p("kind=unoffered"))).toEqual({ ok: true, kind: "unoffered" });
    expect(parseKeywordKind(p(""))).toEqual({ ok: true, kind: null });
    expect(parseKeywordKind(p("kind=not_offered")).ok).toBe(false);
  });
});

describe("analytics API rows", () => {
  const q: ApiQuery = { from: "2026-12-17", to: "2026-12-18", clinic: "Derby" };

  it("fills every day and clinic with zeros, newest day first", () => {
    const rows = fillDaily(q, [{ day: "2026-12-17", clinic: "Derby", total: 3, incoming: 3, outgoing: 0, answered: 2, missed: 1, noPickup: 0, voicemail: 0, noResult: 0, booked: 1 }]);
    expect(rows.map((r) => `${r.day} ${r.clinic} ${r.total}`)).toEqual(["2026-12-18 All 0", "2026-12-18 Derby 0", "2026-12-17 All 0", "2026-12-17 Derby 3"]);
  });

  it("gives 168 weekday-hour slots per clinic", () => {
    const rows = fillHourly(q, []);
    expect(rows).toHaveLength(2 * 168);
    expect(rows[0]).toMatchObject({ clinic: "All", dayOfWeek: 0, dayName: "Sun", hour: 0, incoming: 0 });
  });

  it("fills attribution rows with source unknown and no invoiced revenue", () => {
    const rows = fillAttribution(q, []);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ day: "2026-12-18", clinic: "All", leadSource: "unknown", bookedListPriceGbp: 0, invoicedRevenueGbp: null });
    expect(ATTRIBUTION_MISSING.map((m) => m.field)).toEqual(["leadSource", "invoicedRevenueGbp"]);
  });

  it("puts every not-booked reason in a bucket", () => {
    expect(Object.keys(REASON_BUCKETS).sort()).toEqual(Object.keys(NOT_BOOKED_REASONS).sort());
    expect(bucketOf("will_call_back")).toBe("ops");
    expect(bucketOf("service_not_offered")).toBe("unoffered");
    expect(bucketOf("something_new")).toBe("other");
  });
});
