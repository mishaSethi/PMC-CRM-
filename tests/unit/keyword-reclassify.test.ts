import { describe, expect, it } from "vitest";
import { clinicKind } from "@/modules/competitors/detect";
import { parseServices, serviceTarget, type ListedService, type ServiceDecision } from "@/modules/keywords/contract";

const listed: ListedService[] = [
  { id: "cat-xray", name: "X-Ray", category: null },
  { id: "blood-basic", name: "Basic Screen", category: "Blood Tests" },
  { id: "health-basic", name: "Basic Screen", category: "Health Screening" },
];
const transcript = "Do you do MRI scans? We also do x ray. And a basic screen.";
const item = (o: Record<string, unknown>) => ({ kind: "offered", name: "", category: null, clinic_provides: false, mentioned_as: "", said_by: "caller", quote: "", ...o });
const decided = (entries: [string, ServiceDecision][]) => new Map(entries);

describe("moving services between Services and Negative services", () => {
  it("moves a negative service to Services by name, or links it to the clinic's list", () => {
    expect(serviceTarget("offered", "MRI scan", listed)).toEqual({ kind: "offered", serviceId: null, name: "MRI scan", nameKey: "offered:mriscan" });
    expect(serviceTarget("offered", "X Ray", listed)).toEqual({ kind: "offered", serviceId: "cat-xray", name: "X-Ray", nameKey: "offered:cat-xray" });
    // Listed twice: not linked to either guess.
    expect(serviceTarget("offered", "Basic Screen", listed).serviceId).toBeNull();
    expect(serviceTarget("not_offered", "X-Ray", listed)).toEqual({ kind: "not_offered", serviceId: null, name: "X-Ray", nameKey: "not_offered:xray" });
  });

  it("new calls follow the decision, whatever Grok says", () => {
    const opts = { transcript, listed, decided: decided([["mriscan", { kind: "offered", name: "MRI scan" }], ["xray", { kind: "not_offered", name: "X-Ray" }]]) };
    const found = parseServices(
      { services: [item({ kind: "not_offered", name: "MRI Scan", mentioned_as: "MRI scans" }), item({ name: "X-Ray", mentioned_as: "x ray" })] },
      opts,
    );
    expect(found.map((f) => [f.kind, f.name, f.nameKey])).toEqual([
      ["offered", "MRI scan", "offered:mriscan"],
      ["not_offered", "X-Ray", "not_offered:xray"],
    ]);
    // An "offered" answer for a moved service is kept even when staff did not say so on the call.
    expect(parseServices({ services: [item({ name: "MRI scan", mentioned_as: "MRI scans" })] }, opts)[0]).toMatchObject({ kind: "offered", nameKey: "offered:mriscan" });
  });

  it("keeps Grok's answer for services nobody moved", () => {
    const found = parseServices({ services: [item({ kind: "not_offered", name: "MRI scan", mentioned_as: "MRI scans" })] }, { transcript, listed, decided: decided([]) });
    expect(found[0]).toMatchObject({ kind: "not_offered", nameKey: "not_offered:mriscan" });
  });
});

describe("moving clinics between Competitors and Other clinics", () => {
  it("applies the clinic's override to new mentions", () => {
    expect(clinicKind("own_gp", "competitor")).toBe("competitor");
    expect(clinicKind("competitor", "other")).toBe("other");
    expect(clinicKind("own_gp", "other")).toBe("own_gp");
    expect(clinicKind("caller_organisation", null)).toBe("caller_organisation");
  });
});
