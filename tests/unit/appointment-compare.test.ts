import { describe, expect, it } from "vitest";
import type { CallAppointment } from "@/db/schema/appointments";
import { compareAppointments, compareTime, nameSimilarity, serviceSimilarity, type SembleBookingDetail } from "@/modules/appointments/compare";
import { cleanAppointmentDate, cleanAppointmentTime, parseAppointments } from "@/modules/appointments/contract";

const TZ = "Europe/London";
const callStart = new Date("2026-12-09T17:50:00Z");

const said = (over: Partial<CallAppointment> = {}): CallAppointment => ({
  status: "booked",
  patientName: null,
  date: "2026-12-10",
  dateAsSaid: "tomorrow",
  time: "12:15",
  timeAsSaid: "12:15",
  service: "Flu Vaccination",
  practitioner: null,
  location: null,
  quote: null,
  ...over,
});

const booking = (over: Partial<SembleBookingDetail> = {}): SembleBookingDetail => ({
  sembleId: "b1",
  patientSembleId: "p1",
  patientName: "Ciaran Wilkins",
  startsAt: new Date("2026-12-10T12:15:00Z"),
  endsAt: new Date("2026-12-10T12:30:00Z"),
  status: "confirmed",
  deleted: false,
  cancellationReason: null,
  doctorName: null,
  locationName: "Clinic",
  appointmentTitle: "Flu Vaccination: £35",
  appointmentDurationMin: 15,
  appointmentPrice: 35,
  reference: null,
  billed: false,
  sembleCreatedAt: new Date("2026-12-09T17:58:00Z"),
  sembleUpdatedAt: new Date("2026-12-09T17:58:00Z"),
  onlineBookingPaymentStatus: null,
  cancellationNoticeHours: null,
  ...over,
});

const ctx = { callStart, linkedBookingId: null, timeZone: TZ };

describe("matching helpers", () => {
  it("treats a time said without am/pm as matching the same clock time in the evening", () => {
    expect(compareTime("07:30", "7:30", "19:30").verdict).toBe("match");
    expect(compareTime("07:30", "7:30 in the morning", "19:30").verdict).toBe("differs");
    expect(compareTime("12:15", "12:15", "12:45").verdict).toBe("differs");
  });

  it("compares service wording, ignoring prices and filler words", () => {
    expect(serviceSimilarity("Flu Vaccination", "Flu Vaccination: £35")).toBe(1);
    expect(serviceSimilarity("free follow-up call", "GP/Clinician Tel Follow-up")).toBeGreaterThanOrEqual(0.5);
    expect(serviceSimilarity("ear wax removal", "Flu Vaccination: £35")).toBe(0);
  });

  it("allows for speech-to-text spelling of names", () => {
    expect(nameSimilarity("Kieran Wilkins", "Ciaran Wilkins")).toBe("similar");
    expect(nameSimilarity("Tiny Mararike", "Tiny Mararike")).toBe("same");
    expect(nameSimilarity("John Smith", "Priya Patel")).toBe("different");
  });

  it("keeps only real dates near the call and valid times", () => {
    expect(cleanAppointmentDate("2026-12-10", "2026-12-09")).toBe("2026-12-10");
    expect(cleanAppointmentDate("2026-02-30", "2026-12-09")).toBeNull();
    expect(cleanAppointmentDate("2020-01-01", "2026-12-09")).toBeNull();
    expect(cleanAppointmentTime("9:05")).toBe("09:05");
    expect(cleanAppointmentTime("25:00")).toBeNull();
  });
});

describe("parseAppointments", () => {
  it("drops a date or time that was not said, and duplicates", () => {
    const item = { status: "booked", patient_name: null, date: "2026-12-10", date_as_said: null, time: "10:00", time_as_said: "ten", service: "Scan", practitioner: null, location: null, quote: "not in transcript" };
    const out = parseAppointments({ appointments: [item, item] }, { transcript: "ok ten o'clock then", callDay: "2026-12-09" });
    expect(out).toHaveLength(1);
    expect(out[0]!.date).toBeNull();
    expect(out[0]!.time).toBe("10:00");
    expect(out[0]!.quote).toBeNull();
  });
});

describe("compareAppointments", () => {
  it("matches the booking made after the call and reports a full match", () => {
    const [c] = compareAppointments([said({ patientName: "Kieran Wilkins" })], [{ booking: booking(), source: "booking_match" }], ctx);
    expect(c!.booking?.sembleId).toBe("b1");
    expect(c!.overall).toBe("match");
  });

  it("highlights a different time and service", () => {
    const [c] = compareAppointments(
      [said({ time: "14:00", timeAsSaid: "2pm", service: "Ear wax removal" })],
      [{ booking: booking(), source: "booking_match" }],
      ctx,
    );
    expect(c!.overall).toBe("differs");
    expect(c!.differences).toEqual(["Appointment time", "Service / treatment"]);
  });

  it("does not use one booking for two appointments", () => {
    const out = compareAppointments([said(), said({ patientName: "Someone" })], [{ booking: booking(), source: "phone" }], ctx);
    expect(out.filter((c) => c.booking).length).toBe(1);
  });

  it("finds no booking when nothing ties a booking to what was said", () => {
    const old = booking({ startsAt: new Date("2026-12-20T09:00:00Z"), sembleCreatedAt: new Date("2026-11-01T10:00:00Z"), sembleUpdatedAt: new Date("2026-11-01T10:00:00Z") });
    const [c] = compareAppointments([said()], [{ booking: old, source: "phone" }], ctx);
    expect(c!.overall).toBe("not_found");
  });

  it("never counts details that were not said", () => {
    const [c] = compareAppointments([said({ time: null, timeAsSaid: null, service: null })], [{ booking: booking(), source: "booking_match" }], ctx);
    expect(c!.fields.find((f) => f.key === "time")!.verdict).toBe("not_said");
    expect(c!.overall).toBe("match");
  });
});
