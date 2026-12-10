import { describe, expect, it } from "vitest";
import { parseServices, serviceKey, type ListedService } from "@/modules/keywords/contract";

const listed: ListedService[] = [
  { id: "cat-gp", name: "Private GP", category: null },
  { id: "gp-video", name: "Video GP appointment", category: "Private GP" },
  { id: "cat-blood", name: "Blood Tests", category: null },
  { id: "blood-basic", name: "Basic Screen", category: "Blood Tests" },
  { id: "cat-health", name: "Health Screening", category: null },
  { id: "health-basic", name: "Basic Screen", category: "Health Screening" },
  { id: "cat-xray", name: "X-Ray", category: null },
];

const transcript = [
  "Hi, I'd like a video GP appointment please, and also a basic screen.",
  "Do you do MRI scans? And an mri scan for my knee too.",
  "We also do x ray. Can I pay by card? Physio as well?",
].join("\n");

const item = (o: Partial<{ kind: string; name: string; category: string | null; clinic_provides: boolean; mentioned_as: string; said_by: string; quote: string }>) => ({
  kind: "offered",
  name: "",
  category: null,
  clinic_provides: false,
  mentioned_as: "",
  said_by: "caller",
  quote: "",
  ...o,
});

const parse = (services: ReturnType<typeof item>[]) => parseServices({ services }, { transcript, listed });

describe("service mentions", () => {
  it("links an offered service to the clinic's list by exact name", () => {
    const [s] = parse([item({ name: "video gp appointment", mentioned_as: "video GP appointment", quote: "Hi, I'd like a video GP appointment please, and also a basic screen." })]);
    expect(s).toMatchObject({ kind: "offered", serviceId: "gp-video", name: "Video GP appointment", saidBy: "caller" });
    expect(s!.quote).toContain("video GP");
  });

  it("uses the category to tell apart services with the same name", () => {
    expect(parse([item({ name: "Basic Screen", category: "Health Screening", mentioned_as: "basic screen" })])[0]!.serviceId).toBe("health-basic");
    expect(parse([item({ name: "Basic Screen", category: "Blood Tests", mentioned_as: "basic screen" })])[0]!.serviceId).toBe("blood-basic");
  });

  it("puts services the clinic does not list under negative services, one per name", () => {
    const found = parse([
      item({ kind: "not_offered", name: "MRI scan", mentioned_as: "MRI scans" }),
      item({ kind: "not_offered", name: "MRI Scan", mentioned_as: "mri scan" }),
      item({ kind: "not_offered", name: "Physiotherapy", mentioned_as: "Physio" }),
    ]);
    expect(found.map((f) => [f.kind, f.name])).toEqual([
      ["not_offered", "MRI scan"],
      ["not_offered", "Physiotherapy"],
    ]);
    expect(found[0]!.nameKey).toBe("not_offered:mriscan");
  });

  it("counts a 'not offered' answer that is really one of the clinic's services as offered", () => {
    const [s] = parse([item({ kind: "not_offered", name: "X Ray", mentioned_as: "x ray" })]);
    expect(serviceKey("X Ray")).toBe(serviceKey("X-Ray"));
    expect(s).toMatchObject({ kind: "offered", serviceId: "cat-xray" });
  });

  it("counts a service missing from the list as offered when staff say the clinic provides it", () => {
    const found = parse([
      item({ kind: "offered", name: "Physiotherapy", clinic_provides: true, mentioned_as: "Physio", said_by: "staff" }),
      item({ kind: "not_offered", name: "MRI scan", clinic_provides: false, mentioned_as: "MRI scans" }),
    ]);
    expect(found.map((f) => [f.kind, f.name, f.serviceId])).toEqual([
      ["offered", "Physiotherapy", null],
      ["not_offered", "MRI scan", null],
    ]);
  });

  it("drops a bare consultation or appointment", () => {
    expect(parse([item({ kind: "not_offered", name: "Medical consultation", mentioned_as: "video GP appointment" })])).toEqual([]);
  });

  it("drops made-up words, unlisted 'offered' answers and admin topics", () => {
    expect(
      parse([
        item({ name: "Video GP appointment", mentioned_as: "video doctor call" }), // not in the transcript
        item({ name: "Dental check", mentioned_as: "basic screen" }), // "offered" but not listed
        item({ kind: "not_offered", name: "Payment", mentioned_as: "pay by card" }),
      ]),
    ).toEqual([]);
  });

  it("counts each service once per call however often it is listed", () => {
    const found = parse([
      item({ name: "Video GP appointment", mentioned_as: "video GP appointment" }),
      item({ name: "Video GP appointment", mentioned_as: "video GP appointment", said_by: "staff" }),
    ]);
    expect(found).toHaveLength(1);
  });

  it("refuses an answer in the wrong shape", () => {
    expect(() => parseServices({ clinics: [] }, { transcript, listed })).toThrow();
  });
});
