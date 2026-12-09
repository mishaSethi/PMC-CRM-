import { describe, expect, it } from "vitest";
import { callBookingStatus, cleanDob, cleanEmail, cleanName, cleanPhone, parseAnswer } from "@/modules/analysis/contract";

const answer = (over: Record<string, unknown> = {}, patient: Record<string, unknown> = {}) => ({
  summary: "s",
  caller_type: "new_patient",
  intent: "book_appointment",
  service_requested: null,
  location_requested: null,
  booking_outcome: "not_booked",
  booking_status: "not_booked",
  not_booked_reasons: [],
  opportunity: { score: 50, level: "medium", summary: "x", recommended_action: "y" },
  follow_up: { needed: false, promised_by_staff: false, due: null, note: null },
  sentiment: { caller: "neutral", staff: "neutral", reason: "" },
  staff_handling: { score: 7, offered_booking: true, took_contact_details: true, notes: "" },
  patient: { name: null, date_of_birth: null, email: null, caller_relation: null, phone_number: null, address: null, other_details: [], ...patient },
  competitor_mentioned: null,
  key_quotes: [],
  ...over,
});

describe("patient details from a call are never made up", () => {
  it("keeps real names and drops placeholders, numbers and the staff member", () => {
    expect(cleanName("  Jane   Smith ")).toBe("Jane Smith");
    expect(cleanName("Unknown")).toBeNull();
    expect(cleanName("not mentioned")).toBeNull();
    expect(cleanName("N/A")).toBeNull();
    expect(cleanName("07700 900123")).toBeNull();
    expect(cleanName("Sarah Jones", "sarah  jones")).toBeNull();
    expect(cleanName("Sarah Jones", "Amy Clark")).toBe("Sarah Jones");
  });

  it("accepts only real dates of birth up to the day of the call", () => {
    const call = new Date("2026-06-01T10:00:00Z");
    expect(cleanDob("1980-04-12", call)).toBe("1980-04-12");
    expect(cleanDob("1980-02-30", call)).toBeNull();
    expect(cleanDob("0000-01-01", call)).toBeNull();
    expect(cleanDob("1899-12-31", call)).toBeNull();
    expect(cleanDob("2027-01-01", call)).toBeNull();
    expect(cleanDob("12/04/1980", call)).toBeNull();
    expect(cleanDob(null, call)).toBeNull();
  });

  it("checks phone numbers and emails", () => {
    expect(cleanPhone("07700 900123")).toBe("07700900123");
    expect(cleanPhone("+44 7700 900123")).toBe("+447700900123");
    expect(cleanPhone("12345")).toBeNull();
    expect(cleanEmail(" Jane.Smith@Example.co.uk ")).toBe("jane.smith@example.co.uk");
    expect(cleanEmail("jane at example dot com")).toBeNull();
  });

  it("applies the checks when reading Grok's answer", () => {
    const r = parseAnswer(
      answer({}, { name: "Amy Clark", date_of_birth: "1990-13-01", phone_number: "999", address: "unknown", other_details: ["Age: 42", "Age: 42", " "] }),
      { staffName: "Amy Clark", startedAt: new Date("2026-06-01") },
    );
    expect(r.patient).toEqual({ name: null, dateOfBirth: null, email: null, callerRelation: null, phoneNumber: null, address: null, otherDetails: ["Age: 42"] });
  });
});

describe("booking status: Booked, Pending or Not booked", () => {
  it("a confirmed Semble booking is always Booked", () => {
    expect(callBookingStatus({ bookingStatus: "not_booked" }, true)).toBe("booked");
    expect(callBookingStatus(null, true)).toBe("booked");
  });

  it("uses the AI's status, and is blank when the call is not analysed", () => {
    expect(callBookingStatus({ bookingStatus: "pending" }, false)).toBe("pending");
    expect(callBookingStatus(null, false)).toBeNull();
  });

  it("reads older analyses from their detailed outcome", () => {
    expect(callBookingStatus({ bookingOutcome: "booked" }, false)).toBe("booked");
    expect(callBookingStatus({ bookingOutcome: "provisional" }, false)).toBe("pending");
    expect(callBookingStatus({ bookingOutcome: "caller_will_call_back", intent: "book_appointment" }, false)).toBe("pending");
    expect(callBookingStatus({ bookingOutcome: "caller_will_call_back", intent: "price_enquiry" }, false)).toBe("not_booked");
    expect(callBookingStatus({ bookingOutcome: "not_applicable" }, false)).toBe("not_booked");
  });

  it("keeps the detailed outcome in line with the status", () => {
    expect(parseAnswer(answer({ booking_outcome: "booked", booking_status: "pending" })).bookingOutcome).toBe("provisional");
    expect(parseAnswer(answer({ booking_outcome: "booked", booking_status: "not_booked" })).bookingOutcome).toBe("not_booked");
    expect(parseAnswer(answer({ booking_outcome: "callback_promised", booking_status: "booked" })).bookingOutcome).toBe("booked");
  });
});
