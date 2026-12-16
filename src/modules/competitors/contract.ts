import { z } from "zod";

/**
 * Other clinics named on calls: what Grok is asked to return, the checks run
 * on its answer, and the words the CRM uses. Shared by the worker, the server
 * and the browser (no secrets, no database).
 */

export const COMPETITOR_KINDS = {
  competitor: "Competitor",
  own_gp: "Caller's own GP / NHS",
  caller_organisation: "Caller's workplace",
  other: "Other clinic",
} as const;
export type CompetitorKind = keyof typeof COMPETITOR_KINDS;

export const SAID_BY = { caller: "Caller", staff: "Staff" } as const;

export const COMPETITOR_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["clinics"],
  properties: {
    clinics: {
      type: "array",
      description: "Every clinic or healthcare provider named on the call other than Private Medical Clinic, once each. Empty when none was named.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "mentioned_as", "kind", "said_by", "context", "quote"],
        properties: {
          name: { type: "string", description: "The clinic's proper name, spelled correctly. Use the exact name from the known clinics list when it is the same clinic." },
          mentioned_as: { type: "string", description: "The words used for it, copied exactly from the transcript (same spelling, even if misheard)." },
          kind: {
            type: "string",
            enum: Object.keys(COMPETITOR_KINDS),
            description:
              "competitor = another private clinic or provider the caller used, is using, was quoted by, is comparing or could go to instead. " +
              "own_gp = the caller's own NHS GP surgery, NHS hospital or NHS service. " +
              "caller_organisation = the organisation the caller works for or is calling from. " +
              "other = any other named clinic.",
          },
          said_by: { type: "string", enum: Object.keys(SAID_BY) },
          context: { type: "string", description: "One short sentence in plain British English: why this clinic came up." },
          quote: { type: "string", description: "The transcript sentence that names it, copied exactly." },
        },
      },
    },
  },
} as const;

const answerSchema = z.object({
  clinics: z.array(
    z.object({
      name: z.string(),
      mentioned_as: z.string(),
      kind: z.string(),
      said_by: z.string(),
      context: z.string(),
      quote: z.string(),
    }),
  ),
});

export type FoundClinic = {
  name: string;
  nameKey: string;
  mentionedAs: string;
  kind: CompetitorKind;
  saidBy: "caller" | "staff" | null;
  context: string | null;
  quote: string | null;
};

const STOP_WORDS = new Set(["the", "ltd", "limited", "uk", "plc", "llp"]);

/** Lower-case letters and digits only, so spelling variants of one clinic match ("Brown's Dental-Surgery" = "browns dental surgery"). */
export function clinicKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP_WORDS.has(w))
    .join("");
}

/** Private Medical Clinic itself, under any of its names. */
export function isPmc(name: string): boolean {
  const k = clinicKey(name);
  return k === "pmc" || k.startsWith("pmc") || k.includes("privatemedicalclinic") || k === "privatemedical";
}

/** Words that are not a clinic's name on their own ("my GP", "the hospital", "NHS"). */
const GENERIC = new Set(
  [
    "nhs", "gp", "mygp", "doctor", "doctors", "thedoctors", "hospital", "thehospital", "pharmacy", "chemist", "surgery", "clinic", "theclinic",
    "medicalcentre", "medicalcenter", "healthcentre", "ae", "aande", "walkin", "walkincentre", "urgentcare", "111", "nhs111", "privateclinic",
    "anotherclinic", "otherclinic", "dentist", "optician", "lab", "laboratory", "gpsurgery", "localgp", "nhsgp", "nhshospital",
  ].map((w) => w),
);

const collapse = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Checks Grok's answer: drops Private Medical Clinic and its own sites,
 * generic words, and any name whose words do not actually appear in the
 * transcript (so nothing is made up); one entry per clinic.
 */
export function parseClinics(raw: unknown, opts: { transcript: string; pmcSites: string[] }): FoundClinic[] {
  const a = answerSchema.parse(raw);
  const text = collapse(opts.transcript);
  const siteKeys = new Set(opts.pmcSites.flatMap((s) => [clinicKey(s), clinicKey(`${s} clinic`), clinicKey(`pmc ${s}`)]));
  const out = new Map<string, FoundClinic>();
  for (const c of a.clinics) {
    const name = c.name.replace(/\s+/g, " ").trim().slice(0, 120);
    const mentionedAs = c.mentioned_as.replace(/\s+/g, " ").trim().slice(0, 200);
    const nameKey = clinicKey(name);
    if (nameKey.length < 3 || GENERIC.has(nameKey) || GENERIC.has(clinicKey(mentionedAs))) continue;
    if (isPmc(name) || isPmc(mentionedAs) || siteKeys.has(nameKey)) continue;
    if (!mentionedAs || !text.includes(collapse(mentionedAs))) continue;
    if (out.has(nameKey)) continue;
    const quote = c.quote.replace(/\s+/g, " ").trim().slice(0, 400);
    out.set(nameKey, {
      name,
      nameKey,
      mentionedAs,
      kind: (Object.hasOwn(COMPETITOR_KINDS, c.kind) ? c.kind : "other") as CompetitorKind,
      saidBy: c.said_by === "caller" || c.said_by === "staff" ? c.said_by : null,
      context: c.context.replace(/\s+/g, " ").trim().slice(0, 300) || null,
      quote: quote && text.includes(collapse(quote)) ? quote : null,
    });
  }
  return [...out.values()];
}
