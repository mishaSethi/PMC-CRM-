import { describe, expect, it } from "vitest";
import { assertReadOnly, BOOKINGS_QUERY, PATIENTS_QUERY, SembleError } from "@/integrations/semble/client";
import { mapBooking, mapPatient, parseSembleDate, phoneDigits, UnreadableRecordError } from "@/integrations/semble/mapper";

describe("Semble client is read-only", () => {
  it("accepts the CRM's fixed queries", () => {
    expect(() => assertReadOnly(PATIENTS_QUERY)).not.toThrow();
    expect(() => assertReadOnly(BOOKINGS_QUERY)).not.toThrow();
  });

  it("refuses mutations, subscriptions and anything not starting with query", () => {
    for (const doc of [
      "mutation { deletePatient(id: 1) { id } }",
      "query A { patients { data { id } } } mutation B { createBooking { id } }",
      "subscription { bookings { id } }",
      "{ patients { data { id } } }",
      "# comment\nMUTATION { x }",
    ]) {
      expect(() => assertReadOnly(doc), doc).toThrow(SembleError);
    }
  });
});

describe("Semble mapper", () => {
  it("normalises phone numbers for searching", () => {
    expect(phoneDigits("+44 7700 900123")).toBe("7700900123");
    expect(phoneDigits("07700 900123")).toBe("7700900123");
    expect(phoneDigits("0044 7700 900123")).toBe("7700900123");
    expect(phoneDigits("447700900123")).toBe("7700900123");
  });

  it("keeps only the calendar date of a date of birth", () => {
    expect(parseSembleDate("1980-12-04")).toBe("1980-12-04");
    expect(parseSembleDate("1980-12-04T00:00:00.000Z")).toBe("1980-12-04");
    expect(parseSembleDate("")).toBeNull();
  });

  it("drops impossible dates of birth instead of failing", () => {
    expect(parseSembleDate("0000-02-03T00:00:00.000Z")).toBeNull();
    expect(parseSembleDate("1990-02-30")).toBeNull();
    expect(parseSembleDate("1990-13-01")).toBeNull();
    expect(parseSembleDate("2999-01-01")).toBeNull();
    expect(parseSembleDate("1999-02-28")).toBe("1999-02-28");
  });

  it("maps a patient", () => {
    const p = mapPatient({
      id: "p1",
      firstName: " Jane ",
      lastName: "Doe",
      dob: "1980-12-04",
      email: "Jane@Example.com",
      phones: [{ phoneType: "Mobile", phoneNumber: "+44 7700 900123" }, { phoneType: "Home", phoneNumber: "" }, null],
      address: { postcode: "sw1a 1aa", city: "London" },
      updatedAt: "2026-11-01T10:00:00.000Z",
    });
    expect(p).toMatchObject({
      sembleId: "p1",
      firstName: "Jane",
      fullName: "Jane Doe",
      email: "jane@example.com",
      phones: [{ type: "Mobile", number: "+44 7700 900123" }],
      phoneSearch: "7700900123",
      postcode: "SW1A 1AA",
      archived: false,
    });
    expect(p.sembleUpdatedAt?.toISOString()).toBe("2026-11-01T10:00:00.000Z");
  });

  it("maps a cancelled booking", () => {
    const b = mapBooking({
      id: "b1",
      start: "2026-12-10T09:30:00.000Z",
      end: "2026-12-10T10:00:00.000Z",
      deleted: true,
      cancellationReason: "Patient request",
      patient: { id: "p1", firstName: "Jane", lastName: "Doe" },
      appointment: { title: "Initial consultation", duration: 30, price: 120 },
      location: { name: "London" },
      doctorName: "Dr Smith",
      status: "confirmed",
    });
    expect(b).toMatchObject({
      sembleId: "b1",
      patientSembleId: "p1",
      patientName: "Jane Doe",
      deleted: true,
      cancellationReason: "Patient request",
      appointmentTitle: "Initial consultation",
      appointmentDurationMin: 30,
      locationName: "London",
    });
    expect(b.startsAt.toISOString()).toBe("2026-12-10T09:30:00.000Z");
  });

  it("skips records without an id or start time", () => {
    expect(() => mapPatient({ id: "" })).toThrow(UnreadableRecordError);
    expect(() => mapBooking({ id: "b2", start: null })).toThrow(UnreadableRecordError);
  });
});

describe("Semble screen helpers", async () => {
  const { ageOn, bookingStatus, withParams } = await import("@/components/semble/format");

  it("works out age on a given day", () => {
    expect(ageOn("1980-12-05", "2026-12-05")).toBe(46);
    expect(ageOn("1980-12-06", "2026-12-05")).toBe(45);
    expect(ageOn(null, "2026-12-05")).toBeNull();
  });

  it("labels booking statuses in plain words", () => {
    expect(bookingStatus({ deleted: false, status: "confirmed" }).label).toBe("Confirmed");
    expect(bookingStatus({ deleted: false, status: null }).label).toBe("Confirmed");
    expect(bookingStatus({ deleted: false, status: "processing" }).label).toBe("Awaiting payment");
    expect(bookingStatus({ deleted: true, status: "confirmed" }).label).toBe("Cancelled");
  });

  it("builds links that keep filters and open/close the popup", () => {
    const current = { q: "smith", show: "upcoming", page: "2", view: undefined };
    expect(withParams("/semble/patients", current, { view: "p1" })).toBe("/semble/patients?q=smith&show=upcoming&page=2&view=p1");
    expect(withParams("/semble/patients", { ...current, view: "p1" }, { view: undefined, page: 1 })).toBe("/semble/patients?q=smith&show=upcoming");
  });
});
