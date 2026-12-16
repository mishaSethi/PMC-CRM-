import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ APP_URL: "https://crm.example.test" }) }));
vi.mock("@/db/client", () => ({ getDb: () => ({}) }));

const { generateSessionToken, safeRedirectPath } = await import("@/lib/auth/tokens");
const { RESET_TOKEN_PATTERN, resetEmail, passwordChangedEmail, findResetTarget, RESET_TOKEN_MINUTES } = await import("@/modules/auth/password-reset");
const { escapeHtml } = await import("@/lib/mail");

describe("password reset links", () => {
  it("accepts only tokens of the shape the CRM generates", () => {
    for (let i = 0; i < 20; i++) expect(RESET_TOKEN_PATTERN.test(generateSessionToken())).toBe(true);
    for (const bad of ["", "abc", "x".repeat(42), "x".repeat(44), "a".repeat(42) + "=", "a".repeat(42) + "/", "' or 1=1 --".padEnd(43, "a")]) {
      expect(RESET_TOKEN_PATTERN.test(bad)).toBe(false);
    }
  });

  it("refuses malformed tokens without touching the database", async () => {
    const db = { select: () => { throw new Error("database used"); } };
    for (const bad of [undefined, null, 42, "", "short", "a".repeat(100)]) {
      expect(await findResetTarget(db as never, bad)).toBeNull();
    }
  });

  it("never sends people back to the reset pages after signing in", () => {
    expect(safeRedirectPath("/reset-password?token=abc")).toBe("/dashboard");
    expect(safeRedirectPath("/forgot-password")).toBe("/dashboard");
    expect(safeRedirectPath("/calls")).toBe("/calls");
  });
});

describe("reset emails", () => {
  const link = "https://crm.example.test/reset-password?token=" + "a".repeat(43);

  it("contains the link, the expiry and what to do if it was not you", () => {
    const m = resetEmail("Sam Jones", "sam@example.test", link);
    expect(m.to).toBe("sam@example.test");
    expect(m.subject).toMatch(/reset/i);
    expect(m.text).toContain(link);
    expect(m.text).toContain(`${RESET_TOKEN_MINUTES} minutes`);
    expect(m.text).toMatch(/did not ask/i);
    expect(m.html).toContain(escapeHtml(link));
    expect(m.text).toContain("Hello Sam,");
  });

  it("escapes names so an account name cannot inject HTML", () => {
    const m = resetEmail(`<img src=x onerror=alert(1)>`, "x@example.test", link);
    expect(m.html).not.toContain("<img src=x");
    expect(m.html).toContain("&lt;img");
    const c = passwordChangedEmail(`"><script>alert(1)</script>`, "x@example.test");
    expect(c.html).not.toContain("<script>alert");
    expect(c.text).toContain("https://crm.example.test/login");
  });
});
