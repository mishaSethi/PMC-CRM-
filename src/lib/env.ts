import { z } from "zod";
import { DEFAULT_DIAL_TEMPLATE, validDialTemplate } from "@/lib/dial";

/**
 * Server-side environment configuration, validated with Zod.
 *
 * Read lazily through getEnv() rather than at import time, so `next build`
 * (which has no runtime secrets) never fails on a missing variable.
 * Never import this from client components.
 */

const flag = z
  .enum(["true", "false", "1", "0"])
  .default("false")
  .transform((v) => v === "true" || v === "1");

/** Optional text: empty or whitespace-only counts as "not set". */
const optionalText = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

/** Optional secret: kept exactly as written (a password may start or end with a space). */
const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

/** https://, or plain http only to this computer (local tests). */
const secureOrLocal = (v: string) => v.startsWith("https://") || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(v);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .refine((v) => v.startsWith("postgres://") || v.startsWith("postgresql://"), {
      message: "DATABASE_URL must be a postgres:// connection string",
    }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  // CA certificate (PEM) of a managed database such as DigitalOcean's. When set,
  // the connection uses TLS and checks the server certificate against it.
  DATABASE_CA_CERT: optionalSecret,

  // Request header that holds the real visitor IP, set by the hosting platform's
  // edge (DigitalOcean App Platform: do-connecting-ip). Leave empty when the app
  // is not behind such a platform: a visitor could otherwise forge the header.
  CLIENT_IP_HEADER: optionalText,

  // Public address of the app. An https:// address makes the login cookie
  // "Secure" (sent over HTTPS only).
  APP_URL: z.url().default("http://localhost:3000"),
  // One-time code needed to create the first Super Admin on /setup. Required
  // whenever APP_URL is not a localhost address. Empty means "not set".
  SETUP_TOKEN: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || v.length >= 16, "SETUP_TOKEN must be at least 16 characters"),

  // Shared Bearer token for the read-only analytics API (/api/analytics/*), used by
  // other software such as the client's reporting tool. Not set = the API is off (503).
  PMC_CRM_API_TOKEN: optionalSecret.refine((v) => v === undefined || v.length >= 32, "PMC_CRM_API_TOKEN must be at least 32 characters"),

  // Integration kill-switches. All OFF by default. A processor also needs an
  // "approved" record in external_processors before any data is sent to it.
  XELION_ENABLED: flag,
  SEMBLE_ENABLED: flag,
  TRANSCRIPTION_ENABLED: flag,
  AI_ANALYSIS_ENABLED: flag,

  // AssemblyAI speech-to-text (EU endpoint only). Used when TRANSCRIPTION_ENABLED
  // is on and the "transcription:assemblyai" processor is approved.
  ASSEMBLYAI_API_KEY: optionalSecret,
  // How often the transcription worker looks for answered calls without a transcript.
  TRANSCRIPTION_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(3600).default(180),

  // Grok (xAI) call analysis. Used when AI_ANALYSIS_ENABLED is on and the "ai:xai"
  // processor is approved. The US endpoint keeps processing and retained data in the US
  // (xAI has no EU endpoint); the global endpoint (https://api.x.ai/v1) may process anywhere.
  XAI_API_KEY: optionalSecret,
  XAI_BASE_URL: z.url().default("https://us.api.x.ai/v1"),
  XAI_MODEL: z.string().min(1).default("grok-4.7"),

  // https:// only, except http://localhost or 127.0.0.1 for a local test.
  // Where the Grok jobs (analysis, coaching, services, competitors, booking check) are sent.
  // "api" = the Grok API above (default). "grok-bot" = a Grok Bot routine with a Webhook
  // trigger: the same instructions and fields are posted to the routine, and the Bot posts
  // its answer back to GROK_BOT_CALLBACK_URL. Same processor approval ("ai:xai") either way.
  AI_TRANSPORT: z.enum(["api", "grok-bot"]).default("api"),
  // The routine's webhook address and key (grok.com → Bot → routine → Webhook trigger).
  GROK_BOT_WEBHOOK_URL: optionalText.pipe(z.url().refine(secureOrLocal, "GROK_BOT_WEBHOOK_URL must start with https:// (or http://localhost for a local test)").optional()),
  GROK_BOT_WEBHOOK_KEY: optionalSecret,
  // Public address the Bot posts answers to. Default: APP_URL + /api/grok-bot/results.
  // On a local computer this is a tunnel address (e.g. https://xxxx.trycloudflare.com/api/grok-bot/results).
  GROK_BOT_CALLBACK_URL: optionalText.pipe(z.url().refine(secureOrLocal, "GROK_BOT_CALLBACK_URL must start with https:// (or http://localhost for a local test)").optional()),
  // Secret the Bot sends back (saved in the Bot's Vault). Not set = the results address is off (503).
  GROK_BOT_CALLBACK_SECRET: optionalSecret.refine((v) => v === undefined || v.length >= 32, "GROK_BOT_CALLBACK_SECRET must be at least 32 characters"),
  // How long a job waits for the Bot's answer before counting the call as failed (it is retried later).
  GROK_BOT_TIMEOUT_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  // The CRM worker sends each call's jobs to the Bot as ONE run (about 5x fewer runs).
  // true = one run per job instead, as before.
  GROK_BOT_SEPARATE_RUNS: flag,

  // Xelion telephony (read-only). Base URL form: https://<host>/api/v1/<tenant>/
  XELION_BASE_URL: optionalText.pipe(
    z
      .url()
      .refine((v) => v.startsWith("https://") && v.endsWith("/"), "XELION_BASE_URL must start with https:// and end with /")
      .optional(),
  ),
  // Preferred: a dedicated Xelion user. The CRM logs in and renews the session itself.
  XELION_USERNAME: optionalText,
  XELION_PASSWORD: optionalSecret,
  // Only needed if your Xelion provider requires one for API logins.
  XELION_APP_KEY: optionalText,
  // Session name shown in Xelion's server logs. Each CRM process appends its own suffix.
  XELION_USER_SPACE: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/).default("pmc-crm"),
  // Fallback: an existing Xelion session token. Stops working when Xelion expires it.
  XELION_SESSION_TOKEN: optionalSecret,
  // How often the worker asks Xelion for new or changed calls.
  XELION_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),

  // Semble practice system (read-only: patients and bookings).
  SEMBLE_API_URL: z
    .url()
    .refine((v) => v.startsWith("https://"), "SEMBLE_API_URL must start with https://")
    .default("https://open.semble.io/graphql"),
  // API token from Semble (Settings → Integrations → API). Give it a view-only role in Semble.
  SEMBLE_API_TOKEN: optionalSecret,
  // Web address of one patient's profile in Semble, with {id} where the Patient ID goes.
  // Default from Semble's help centre (help.semble.io/cancellation-email-and-sms-templates):
  // "app.semble.io/patient/PATIENTID/summary" opens the patient's Summary page.
  // Click-to-call: the link that opens the calling app (Xelion) with a number filled in.
  // {number} = +447700900123, {national} = 07700900123, {digits} = 447700900123.
  // Default: the standard phone link (tel:), handled by the computer's calling app. "off" = no link.
  CLICK_TO_CALL_URL: optionalText
    .transform((v) => v ?? DEFAULT_DIAL_TEMPLATE)
    .refine(validDialTemplate, "CLICK_TO_CALL_URL must be a tel:, callto:, sip: or https: link containing {number}, {national} or {digits}, or \"off\""),
  // Booking Source: the patient portal cancellation notice (hours) set in Semble. A booking whose
  // notice differs from it was created by an Online Booking configuration (see src/lib/booking-source.ts).
  SEMBLE_PORTAL_CANCEL_NOTICE_HOURS: z.coerce.number().int().min(0).max(8760).default(48),
  SEMBLE_PATIENT_URL: optionalText.transform((v) => v ?? "https://app.semble.io/patient/{id}/summary").refine(
    (v) => v === undefined || (/^https:\/\/[^/\s]+\/\S*$/.test(v) && v.split("{id}").length === 2),
    "SEMBLE_PATIENT_URL must be an https:// address containing {id} once",
  ),
  // How often the worker asks Semble for new or changed patients and bookings.
  SEMBLE_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(86400).default(300),
  // Historical booking import: bookings starting from this date …
  SEMBLE_BOOKINGS_FROM: z.iso.date().default("2020-01-01"),
  // … up to this many days in the future.
  SEMBLE_BOOKINGS_DAYS_AHEAD: z.coerce.number().int().min(0).max(1825).default(365),

  // Outgoing email (password reset links). Any SMTP service, e.g. Microsoft
  // 365 (smtp.office365.com:587) or Google Workspace (smtp.gmail.com:465).
  // Without SMTP_HOST and MAIL_FROM, "Forgot password?" tells people to ask an
  // administrator instead.
  SMTP_HOST: optionalText,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  // true = TLS from the start (port 465). false = STARTTLS, which is then required.
  SMTP_SECURE: flag,
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalSecret,
  // Sender, e.g. "PMC CRM <crm@privatemedicalclinic.co.uk>".
  MAIL_FROM: optionalText,
  // Only for a local test mail catcher without TLS. Never set this in production.
  SMTP_ALLOW_INSECURE: flag,
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
