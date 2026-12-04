import { describe, expect, it } from "vitest";
import { detectImageType, initialsOf } from "@/lib/auth/avatar";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { passwordContainsPersonalInfo, passwordSchema } from "@/lib/auth/password-rules";
import { generateSessionToken, hashSessionToken, isLocalhostUrl, safeEqual, safeRedirectPath } from "@/lib/auth/tokens";
import { notificationTypesFor, resolveNotificationPrefs } from "@/modules/preferences/notifications";

describe("password hashing", () => {
  it("verifies the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash.startsWith("scrypt$131072$8$1$")).toBe(true);
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("correct horse battery stapler", hash)).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("same password here")).not.toBe(await hashPassword("same password here"));
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("x", "plain-text")).toBe(false);
    expect(await verifyPassword("x", "scrypt$0$8$1$AAAA$AAAA")).toBe(false);
  });
});

describe("password rules", () => {
  it("needs 12+ characters and some variety", () => {
    expect(passwordSchema.safeParse("short").success).toBe(false);
    expect(passwordSchema.safeParse("aaaaaaaaaaaaaaa").success).toBe(false);
    expect(passwordSchema.safeParse(" leading space x").success).toBe(false);
    expect(passwordSchema.safeParse("river lamp orange sky").success).toBe(true);
  });

  it("spots the user's name or email in the password", () => {
    expect(passwordContainsPersonalInfo("JaneSmith-2026!", "jane.smith@clinic.test", "Jane Smith")).toBe(true);
    expect(passwordContainsPersonalInfo("river lamp orange sky", "jane.smith@clinic.test", "Jane Smith")).toBe(false);
  });
});

describe("session tokens", () => {
  it("are random and stored only as a hash", () => {
    const a = generateSessionToken();
    expect(a).not.toBe(generateSessionToken());
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashSessionToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(a)).toBe(hashSessionToken(a));
  });

  it("compares secrets safely", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("redirect after login", () => {
  it("allows paths inside the app only", () => {
    expect(safeRedirectPath("/leads?x=1")).toBe("/leads?x=1");
    expect(safeRedirectPath("https://evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("//evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("/\\evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("/login")).toBe("/dashboard");
    expect(safeRedirectPath(null)).toBe("/dashboard");
  });

  it("recognises localhost addresses", () => {
    expect(isLocalhostUrl("http://localhost:3000")).toBe(true);
    expect(isLocalhostUrl("http://127.0.0.1:3000")).toBe(true);
    expect(isLocalhostUrl("https://crm.clinic.example")).toBe(false);
  });
});

describe("avatars", () => {
  it("detects image type from file content, not the name", () => {
    expect(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
    expect(detectImageType(webp)).toBe("image/webp");
    expect(detectImageType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });

  it("builds initials", () => {
    expect(initialsOf("Jane Smith")).toBe("JS");
    expect(initialsOf("  priya  ")).toBe("P");
    expect(initialsOf("Mary Ann de Souza")).toBe("MS");
    expect(initialsOf("")).toBe("?");
  });
});

describe("notification preferences", () => {
  it("offers only role-relevant choices", () => {
    const agent = notificationTypesFor(new Set(["callbacks.read.own", "leads.read.own", "quality.view.own"]));
    const keys = agent.map((t) => t.key);
    expect(keys).toContain("callback_overdue");
    expect(keys).not.toContain("team_callback_overdue");
    expect(keys).not.toContain("integration_status");
  });

  it("falls back to defaults for missing or bad stored values", () => {
    const prefs = resolveNotificationPrefs({ lead_assigned: false, bogus: true, callback_overdue: "yes" });
    expect(prefs.lead_assigned).toBe(false);
    expect(prefs.callback_overdue).toBe(true);
    expect("bogus" in prefs).toBe(false);
    expect(resolveNotificationPrefs(null).quality_review_pending).toBe(false);
  });
});
