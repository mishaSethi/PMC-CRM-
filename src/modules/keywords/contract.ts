import { z } from "zod";

/**
 * Services discussed on calls: what Grok is asked to return and the checks run
 * on its answer. Shared by the worker and the server (no secrets, no database).
 *
 *   offered     – a service Private Medical Clinic provides (one of its listed services or categories)
 *   not_offered – a medical service it does not provide ("Negative services")
 */

export const SERVICE_KINDS = { offered: "Services", not_offered: "Negative services" } as const;
export type ServiceKind = keyof typeof SERVICE_KINDS;

export const SERVICE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["services"],
  properties: {
    services: {
      type: "array",
      description: "Every medical or health service discussed on the call, once each. Empty when none was discussed.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "name", "category", "clinic_provides", "mentioned_as", "said_by", "quote"],
        properties: {
          kind: {
            type: "string",
            enum: Object.keys(SERVICE_KINDS),
            description: "offered = the service is in the clinic's list below (or is clearly one of its categories), or staff on the call say the clinic provides it. not_offered = the clinic does not provide it.",
          },
          name: {
            type: "string",
            description:
              "offered: the service's name copied exactly from the list (or the category name when no single service fits). " +
              "not_offered: a short generic name in plain British English, e.g. \"MRI scan\", \"Physiotherapy\"; reuse a name from the negative services list when it is the same service.",
          },
          category: { type: ["string", "null"], description: "offered: the category it is listed under, copied exactly (null when it is not in the list). not_offered: null." },
          clinic_provides: {
            type: "boolean",
            description: "True when staff on the call say the clinic provides this service (at any of its sites), even if it is not in the list. False otherwise.",
          },
          mentioned_as: { type: "string", description: "The words used for it, copied exactly from the transcript (same spelling, even if misheard)." },
          said_by: { type: "string", enum: ["caller", "staff"] },
          quote: { type: "string", description: "The transcript sentence that mentions it, copied exactly." },
        },
      },
    },
  },
} as const;

const answerSchema = z.object({
  services: z.array(
    z.object({
      kind: z.string(),
      name: z.string(),
      category: z.string().nullable(),
      clinic_provides: z.boolean(),
      mentioned_as: z.string(),
      said_by: z.string(),
      quote: z.string(),
    }),
  ),
});

/** One of the clinic's services or categories, as offered to Grok. */
export type ListedService = { id: string; name: string; category: string | null };

export type FoundService = {
  kind: ServiceKind;
  /** The clinic's service or category; null for a negative service, or for one staff said the clinic provides that is not in the list. */
  serviceId: string | null;
  name: string;
  nameKey: string;
  mentionedAs: string;
  saidBy: "caller" | "staff" | null;
  quote: string | null;
};

/** Lower-case letters and digits only, so spelling variants match ("X-Ray" = "xray", "Blood Test's" = "bloodtests"). */
export function serviceKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/** A decision the clinic made by hand about a service (service_classifications): offered or not, whatever Grok says. */
export type ServiceDecision = { kind: ServiceKind; name: string };

/**
 * Where a service's mentions belong as `kind`: a negative service by its generic
 * name; an offered one linked to the clinic's list when exactly one listed
 * service has that name (or `prefer`, the one Grok matched), else by name.
 */
export function serviceTarget(kind: ServiceKind, name: string, listed: ListedService[], prefer?: ListedService | null): { kind: ServiceKind; serviceId: string | null; name: string; nameKey: string } {
  const key = serviceKey(name);
  if (kind === "not_offered") return { kind, serviceId: null, name, nameKey: `not_offered:${key}` };
  const hits = listed.filter((l) => serviceKey(l.name) === key);
  const hit = prefer ?? (hits.length === 1 ? hits[0]! : null);
  return hit ? { kind, serviceId: hit.id, name: hit.name, nameKey: `offered:${hit.id}` } : { kind, serviceId: null, name, nameKey: `offered:${key}` };
}

/** Topics that are not a service on their own, whatever Grok answers. */
const NOT_A_SERVICE = new Set(
  ["appointment", "appointments", "booking", "consultation", "medical consultation", "general consultation", "medical appointment", "doctors appointment", "service", "services", "treatment", "test", "tests", "results", "testresults", "payment", "refund", "prescription", "doctor", "gp", "nhs", "referral", "letter", "callback"].map(serviceKey),
);

const collapse = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Checks Grok's answer:
 * - A service in the clinic's list (by name, and by category when the name is listed twice) is offered,
 *   whatever Grok called it.
 * - One not in the list is offered only when staff said on the call that the clinic provides it (the
 *   list, from the website, is not complete); otherwise it is a negative service if Grok said so, and
 *   dropped if Grok called it offered (rather than guessed).
 * - The words quoted must appear in the transcript, so nothing is made up.
 * - A service the clinic moved by hand (`decided`, by name key) keeps that classification.
 * - One entry per service per call.
 */
export function parseServices(raw: unknown, opts: { transcript: string; listed: ListedService[]; decided?: Map<string, ServiceDecision> }): FoundService[] {
  const a = answerSchema.parse(raw);
  const text = collapse(opts.transcript);
  const byName = new Map<string, ListedService[]>();
  for (const s of opts.listed) byName.set(serviceKey(s.name), [...(byName.get(serviceKey(s.name)) ?? []), s]);
  const find = (name: string, category: string | null): ListedService | null => {
    const hits = byName.get(serviceKey(name)) ?? [];
    if (hits.length <= 1) return hits[0] ?? null;
    const cat = category ? serviceKey(category) : null;
    return hits.find((h) => h.category && serviceKey(h.category) === cat) ?? hits.find((h) => !h.category) ?? hits[0]!;
  };

  const out = new Map<string, FoundService>();
  for (const s of a.services) {
    const name = s.name.replace(/\s+/g, " ").trim().slice(0, 120);
    const mentionedAs = s.mentioned_as.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!name || !mentionedAs || !text.includes(collapse(mentionedAs))) continue;
    if (NOT_A_SERVICE.has(serviceKey(name))) continue;
    const listed = find(name, s.category);
    let found: Omit<FoundService, "mentionedAs" | "saidBy" | "quote">;
    // Moved by hand between Services and Negative services: that decision wins over Grok's.
    const decided = opts.decided?.get(serviceKey(listed?.name ?? name));
    if (decided) {
      if (!listed && serviceKey(name).length < 3) continue;
      found = serviceTarget(decided.kind, listed?.name ?? decided.name, opts.listed, listed);
    } else if (listed) found = { kind: "offered", serviceId: listed.id, name: listed.name, nameKey: `offered:${listed.id}` };
    else if (serviceKey(name).length < 3) continue;
    else if (s.clinic_provides) found = { kind: "offered", serviceId: null, name, nameKey: `offered:${serviceKey(name)}` };
    else if (s.kind === "not_offered") found = { kind: "not_offered", serviceId: null, name, nameKey: `not_offered:${serviceKey(name)}` };
    else continue; // "offered" but neither listed nor confirmed on the call: dropped rather than guessed
    if (out.has(found.nameKey)) continue;
    const quote = s.quote.replace(/\s+/g, " ").trim().slice(0, 400);
    out.set(found.nameKey, {
      ...found,
      mentionedAs,
      saidBy: s.said_by === "caller" || s.said_by === "staff" ? s.said_by : null,
      quote: quote && text.includes(collapse(quote)) ? quote : null,
    });
  }
  return [...out.values()];
}
