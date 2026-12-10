import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

let template: string | undefined;
vi.mock("@/lib/env", () => ({ getEnv: () => ({ SEMBLE_PATIENT_URL: template }) }));

const { sembleProfileLink } = await import("@/lib/semble-link");

describe("sembleProfileLink", () => {
  it("puts the Patient ID into the configured address", () => {
    template = "https://example.test/patients/{id}/profile";
    expect(sembleProfileLink("66c87355d7a9a90007bddf59")).toEqual({ status: "ok", url: "https://example.test/patients/66c87355d7a9a90007bddf59/profile" });
  });
  it("makes no link without a valid Patient ID", () => {
    template = "https://example.test/patients/{id}";
    expect(sembleProfileLink(null).status).toBe("no_patient");
    expect(sembleProfileLink("").status).toBe("no_patient");
    expect(sembleProfileLink("../admin").status).toBe("no_patient");
  });
  it("makes no link when the address is not set up", () => {
    template = undefined;
    expect(sembleProfileLink("66c87355d7a9a90007bddf59").status).toBe("not_configured");
  });
});
