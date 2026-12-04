"use server";

import { eq, sql } from "drizzle-orm";
import { refresh, updateTag } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import { appSettings, businessHours, retentionPolicies } from "@/db/schema";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { SETTING_DEFINITIONS, type SettingKey } from "./definitions";
import { SETTINGS_CACHE_TAG, getBusinessHours, getSettings } from "./service";

const NOT_ALLOWED: FormState = { error: "You do not have permission to change these settings." };

async function settingsManager() {
  const user = await getCurrentUser();
  return user && can(user, "settings.manage") ? user : null;
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function saveSetting(tx: Tx, userId: string, key: SettingKey, value: unknown) {
  await tx
    .insert(appSettings)
    .values({ key, value, updatedBy: userId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: userId, updatedAt: sql`now()` } });
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

/** General settings: time zone and weekly opening hours. */
export async function saveGeneralSettingsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await settingsManager();
  if (!user) return NOT_ALLOWED;

  const timezone = String(formData.get("timezone") ?? "");
  if (!Intl.supportedValuesOf("timeZone").includes(timezone)) {
    return { error: "Choose a valid time zone.", fieldErrors: { timezone: "Not a recognised time zone" } };
  }

  const fieldErrors: Record<string, string> = {};
  const days = [0, 1, 2, 3, 4, 5, 6].map((d) => {
    const isOpen = formData.get(`day${d}_open`) === "on";
    const opens = time.safeParse(formData.get(`day${d}_opens`));
    const closes = time.safeParse(formData.get(`day${d}_closes`));
    if (isOpen && (!opens.success || !closes.success)) fieldErrors[`day${d}`] = "Enter opening and closing times";
    else if (isOpen && opens.data! >= closes.data!) fieldErrors[`day${d}`] = "Closing time must be after opening time";
    return {
      dayOfWeek: d,
      isOpen,
      opensAt: isOpen ? opens.data! : null,
      closesAt: isOpen ? closes.data! : null,
    };
  });
  if (Object.keys(fieldErrors).length > 0) return { error: "Please correct the opening hours.", fieldErrors };

  const [beforeSettings, beforeHours] = await Promise.all([getSettings(), getBusinessHours()]);
  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    await saveSetting(tx, user.id, "general.timezone", timezone);
    for (const day of days) {
      await tx
        .insert(businessHours)
        .values(day)
        .onConflictDoUpdate({
          target: businessHours.dayOfWeek,
          set: { isOpen: day.isOpen, opensAt: day.opensAt, closesAt: day.closesAt, updatedAt: sql`now()` },
        });
    }
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "settings.general_updated",
      entityType: "settings",
      entityId: "general",
      before: { timezone: beforeSettings["general.timezone"], businessHours: beforeHours },
      after: { timezone, businessHours: days },
      ...meta,
    });
  });
  updateTag(SETTINGS_CACHE_TAG);
  refresh();
  return { ok: true, message: "General settings saved." };
}

const SYSTEM_KEYS = [
  "callbacks.deadline_business_minutes",
  "leads.repeat_call_attach_window_days",
  "leads.create_lead_on_missed_call_from_unknown",
  "transcripts.storage_mode",
  "quality.agent_feedback_visibility",
] as const satisfies readonly SettingKey[];

/** System preferences: callback, lead, transcript and quality rules. */
export async function saveSystemPreferencesAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await settingsManager();
  if (!user) return NOT_ALLOWED;

  const raw: Record<(typeof SYSTEM_KEYS)[number], unknown> = {
    "callbacks.deadline_business_minutes": Number(formData.get("callbacks.deadline_business_minutes")),
    "leads.repeat_call_attach_window_days": Number(formData.get("leads.repeat_call_attach_window_days")),
    "leads.create_lead_on_missed_call_from_unknown": formData.get("leads.create_lead_on_missed_call_from_unknown") === "on",
    "transcripts.storage_mode": formData.get("transcripts.storage_mode"),
    "quality.agent_feedback_visibility": formData.get("quality.agent_feedback_visibility"),
  };

  const fieldErrors: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  for (const key of SYSTEM_KEYS) {
    const parsed = SETTING_DEFINITIONS[key].schema.safeParse(raw[key]);
    if (parsed.success) values[key] = parsed.data;
    else fieldErrors[key] = parsed.error.issues[0]?.message ?? "Invalid value";
  }
  if (Object.keys(fieldErrors).length > 0) return { error: "Please correct the highlighted fields.", fieldErrors };

  // Keeping transcripts beyond analysis needs an approved retention period first.
  if (values["transcripts.storage_mode"] === "temporary") {
    const [policy] = await getDb()
      .select({ status: retentionPolicies.status })
      .from(retentionPolicies)
      .where(eq(retentionPolicies.dataCategory, "call_transcripts"));
    if (policy?.status !== "approved") {
      return {
        error: "Please correct the highlighted fields.",
        fieldErrors: {
          "transcripts.storage_mode": "Needs an approved retention period for call transcripts first",
        },
      };
    }
  }

  const before = await getSettings();
  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    for (const key of SYSTEM_KEYS) await saveSetting(tx, user.id, key, values[key]);
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "settings.system_updated",
      entityType: "settings",
      entityId: "system",
      before: Object.fromEntries(SYSTEM_KEYS.map((k) => [k, before[k]])),
      after: values,
      ...meta,
    });
  });
  updateTag(SETTINGS_CACHE_TAG);
  refresh();
  return { ok: true, message: "System preferences saved." };
}
