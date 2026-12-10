import { describe, expect, it } from "vitest";
import { dialUrl, normalisePhone, validDialTemplate } from "@/lib/dial";

describe("normalisePhone", () => {
  it("turns UK formats into +44", () => {
    expect(normalisePhone("07700 900123")).toBe("+447700900123");
    expect(normalisePhone("+44 (0)20 7946 0000".replace("(0)", ""))).toBe("+442079460000");
    expect(normalisePhone("0044 7700 900123")).toBe("+447700900123");
    expect(normalisePhone("447700900123")).toBe("+447700900123");
  });
  it("rejects what cannot be dialled", () => {
    expect(normalisePhone(null)).toBeNull();
    expect(normalisePhone("Withheld")).toBeNull();
    expect(normalisePhone("123")).toBeNull();
    expect(normalisePhone("+44 7700 900123; drop")).toBeNull();
  });
});

describe("dialUrl", () => {
  it("fills in the number in each form", () => {
    expect(dialUrl("tel:{number}", "07700 900123")).toBe("tel:+447700900123");
    expect(dialUrl("callto:{national}", "+447700900123")).toBe("callto:07700900123");
    expect(dialUrl("https://example.test/dial?n={digits}", "+447700900123")).toBe("https://example.test/dial?n=447700900123");
  });
  it("makes no link when switched off or the number is not dialable", () => {
    expect(dialUrl(null, "07700900123")).toBeNull();
    expect(dialUrl("off", "07700900123")).toBeNull();
    expect(dialUrl("tel:{number}", "Withheld")).toBeNull();
  });
});

describe("validDialTemplate", () => {
  it("accepts only safe link types with a number placeholder", () => {
    expect(validDialTemplate("tel:{number}")).toBe(true);
    expect(validDialTemplate("off")).toBe(true);
    expect(validDialTemplate("javascript:alert({number})")).toBe(false);
    expect(validDialTemplate("https://example.test/dial")).toBe(false);
  });
});
