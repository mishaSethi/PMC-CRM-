import "server-only";

import { asc } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { getDb } from "@/db/client";
import { appSettings, businessHours, externalProcessors } from "@/db/schema";
import { SETTING_DEFINITIONS, type SettingKey, type SettingValue } from "./definitions";

export type SettingsValues = { [K in SettingKey]: SettingValue<K> };

/** Cache tag for getSettings(); the settings actions expire it after every save. */
export const SETTINGS_CACHE_TAG = "app-settings";

/** All settings, with stored values validated and invalid or missing ones replaced by defaults. */
export async function getSettings(): Promise<SettingsValues & { _updatedAt: Partial<Record<SettingKey, Date>> }> {
  "use cache";
  // Read on nearly every page but rarely changed: kept in memory and expired
  // straight away by the settings actions (updateTag) whenever a value is saved.
  cacheTag(SETTINGS_CACHE_TAG);
  cacheLife("hours");
  const rows = await getDb().select().from(appSettings);
  const stored = new Map(rows.map((r) => [r.key, r]));
  const out: Record<string, unknown> = {};
  const updatedAt: Partial<Record<SettingKey, Date>> = {};
  for (const key of Object.keys(SETTING_DEFINITIONS) as SettingKey[]) {
    const def = SETTING_DEFINITIONS[key];
    const row = stored.get(key);
    const parsed = row ? def.schema.safeParse(row.value) : undefined;
    out[key] = parsed?.success ? parsed.data : def.default;
    if (row) updatedAt[key] = row.updatedAt;
  }
  return { ...(out as SettingsValues), _updatedAt: updatedAt };
}

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export type BusinessDay = { dayOfWeek: number; isOpen: boolean; opensAt: string; closesAt: string };

/** Opening hours Monday first, times as HH:MM. Days missing from the table count as closed. */
export async function getBusinessHours(): Promise<BusinessDay[]> {
  const rows = await getDb().select().from(businessHours).orderBy(asc(businessHours.dayOfWeek));
  const byDay = new Map(rows.map((r) => [r.dayOfWeek, r]));
  return [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const r = byDay.get(d);
    return {
      dayOfWeek: d,
      isOpen: r?.isOpen ?? false,
      opensAt: r?.opensAt?.slice(0, 5) ?? "09:00",
      closesAt: r?.closesAt?.slice(0, 5) ?? "17:00",
    };
  });
}

export async function getProcessors() {
  return getDb()
    .select({
      key: externalProcessors.key,
      name: externalProcessors.name,
      purpose: externalProcessors.purpose,
      status: externalProcessors.status,
      dpaSigned: externalProcessors.dpaSigned,
      dataRegion: externalProcessors.dataRegion,
    })
    .from(externalProcessors)
    .orderBy(asc(externalProcessors.name));
}
