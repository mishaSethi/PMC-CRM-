import { describe, expect, it } from "vitest";
import { bookingSource } from "@/lib/booking-source";

const PORTAL = 48;
const b = (onlineBookingPaymentStatus: string | null, cancellationNoticeHours: number | null) => ({ onlineBookingPaymentStatus, cancellationNoticeHours });

describe("bookingSource", () => {
  it("is Online when Semble has an online booking payment status", () => {
    expect(bookingSource(b("done", 24), PORTAL)).toBe("online");
    expect(bookingSource(b("processing", null), PORTAL)).toBe("online");
  });
  it("is Online when the cancellation notice came from an Online Booking configuration", () => {
    expect(bookingSource(b(null, 0), PORTAL)).toBe("online");
  });
  it("is Calendar when the notice is the patient portal setting and there is no online payment", () => {
    expect(bookingSource(b(null, 48), PORTAL)).toBe("calendar");
  });
  it("is unknown when Semble sent neither field", () => {
    expect(bookingSource(b(null, null), PORTAL)).toBeNull();
  });
});

import { formatGbp } from "@/lib/format";

describe("formatGbp", () => {
  it("shows pounds as recorded, and nothing when there is no price", () => {
    expect(formatGbp(95)).toBe("£95.00");
    expect(formatGbp(49.5)).toBe("£49.50");
    expect(formatGbp(0)).toBe("£0.00");
    expect(formatGbp(null)).toBeNull();
  });
});
