import { z } from "zod";

/**
 * Administrative settings stored in app_settings. Each setting has a Zod
 * schema and a default. Defaults marked PROVISIONAL are placeholders that the
 * business must confirm in the admin settings screen before go-live.
 */
export const SETTING_DEFINITIONS = {
  "general.timezone": {
    description: "Time zone used for business hours, deadlines and reports (PROVISIONAL)",
    schema: z.string().min(1),
    default: "Europe/London",
  },
  "callbacks.deadline_business_minutes": {
    description: "Business minutes after a missed call before its callback is due (PROVISIONAL)",
    schema: z.number().int().min(1).max(60 * 24 * 7),
    default: 120,
  },
  "leads.repeat_call_attach_window_days": {
    description: "A repeat call joins the caller's open lead if it is newer than this many days",
    schema: z.number().int().min(0).max(365),
    default: 30,
  },
  "leads.create_lead_on_missed_call_from_unknown": {
    description: "Create a lead (not only a contact and callback) when an unknown number's call is missed",
    schema: z.boolean(),
    default: false,
  },
  "leads.auto_create_from": {
    description: "Missed calls from this date onwards create a lead automatically (YYYY-MM-DD)",
    schema: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    default: "2026-12-01",
  },
  "transcripts.storage_mode": {
    description:
      "none = never stored (no transcription); retry_only = kept encrypted only until analysis succeeds; temporary = kept for the approved retention period; keep = kept until deleted",
    schema: z.enum(["none", "retry_only", "temporary", "keep"]),
    default: "none",
  },
  "quality.agent_feedback_visibility": {
    description: "When agents can see quality feedback on their own calls",
    schema: z.enum(["immediate", "after_review"]),
    default: "after_review",
  },
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_DEFINITIONS)[K]["schema"]>;

export function parseSetting<K extends SettingKey>(key: K, raw: unknown): SettingValue<K> {
  return SETTING_DEFINITIONS[key].schema.parse(raw) as SettingValue<K>;
}

/** Retention categories seeded as drafts with no period until the business approves them. */
export const RETENTION_CATEGORIES = [
  { dataCategory: "call_transcripts", description: "Call transcripts (kept when transcript storage is set to keep)" },
  { dataCategory: "evidence_quotes", description: "Short supporting quotes from calls" },
  { dataCategory: "call_analysis", description: "Call summaries and AI-extracted structured fields" },
  { dataCategory: "semble_mirror", description: "Read-only copy of Semble patients and bookings used for matching" },
  { dataCategory: "audit_logs", description: "Audit trail entries" },
] as const;

/** External processors seeded as "not_reviewed". Transcription vendors are added once shortlisted. */
export const EXTERNAL_PROCESSORS = [
  {
    key: "xelion",
    name: "Xelion",
    purpose: "Telephony: call metadata and temporary access to call recordings",
    dataCategories: ["call_metadata", "call_audio"],
  },
  {
    key: "semble",
    name: "Semble",
    purpose: "Practice system: read-only patient and booking lookup for booking verification",
    dataCategories: ["patient_identifiers", "bookings"],
  },
  {
    key: "anthropic",
    name: "Anthropic (Claude)",
    purpose: "AI extraction and analysis of call transcripts",
    dataCategories: ["call_transcripts"],
  },
  {
    key: "transcription:assemblyai",
    name: "AssemblyAI (EU)",
    purpose: "Speech-to-text of call recordings, processed on AssemblyAI EU servers; transcripts are deleted there after the CRM reads them",
    dataCategories: ["call_audio", "call_transcripts"],
  },
  {
    key: "ai:xai",
    name: "Grok (xAI)",
    purpose: "AI summary and analysis of call transcripts (payment details blanked out before sending)",
    dataCategories: ["call_transcripts", "call_analysis"],
  },
] as const;
