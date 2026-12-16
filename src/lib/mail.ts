import "server-only";

import nodemailer, { type Transporter } from "nodemailer";
import { getEnv } from "@/lib/env";

/**
 * Outgoing email over SMTP (password reset links and notices). Configured with
 * SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD and MAIL_FROM.
 * The connection is always encrypted (TLS, or STARTTLS required), unless
 * SMTP_ALLOW_INSECURE is set for a local test mail catcher.
 */

export type Mail = { to: string; subject: string; text: string; html: string };

export function mailConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.SMTP_HOST && env.MAIL_FROM);
}

let transport: Transporter | undefined;

function getTransport(): Transporter {
  if (transport) return transport;
  const env = getEnv();
  const insecure = env.SMTP_ALLOW_INSECURE;
  if (insecure) console.warn("[mail] SMTP_ALLOW_INSECURE is set: email is sent WITHOUT encryption. Use only with a local test mail catcher.");
  transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    requireTLS: !env.SMTP_SECURE && !insecure,
    ignoreTLS: insecure,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? "" } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return transport;
}

/** Sends one email. Throws if email is not configured or the server refuses it. */
export async function sendMail(mail: Mail): Promise<void> {
  if (!mailConfigured()) throw new Error("Email is not configured (SMTP_HOST and MAIL_FROM)");
  await getTransport().sendMail({ from: getEnv().MAIL_FROM, ...mail });
}

/** Escapes text for use inside an HTML email. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
