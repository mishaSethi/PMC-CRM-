import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import { parseSetting, SETTING_DEFINITIONS, type SettingKey } from "@/modules/settings/definitions";

const base = { DATABASE_URL: "postgres://u:p@localhost:5432/db" };

describe("parseEnv", () => {
  it("defaults every integration kill-switch to off", () => {
    const env = parseEnv(base);
    expect(env.XELION_ENABLED).toBe(false);
    expect(env.SEMBLE_ENABLED).toBe(false);
    expect(env.TRANSCRIPTION_ENABLED).toBe(false);
    expect(env.AI_ANALYSIS_ENABLED).toBe(false);
  });

  it("parses switch values", () => {
    expect(parseEnv({ ...base, XELION_ENABLED: "true" }).XELION_ENABLED).toBe(true);
    expect(parseEnv({ ...base, XELION_ENABLED: "0" }).XELION_ENABLED).toBe(false);
  });

  it("rejects a missing or non-postgres DATABASE_URL", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ DATABASE_URL: "mysql://x" })).toThrow(/postgres/);
  });

  it("rejects an unrecognised switch value instead of guessing", () => {
    expect(() => parseEnv({ ...base, SEMBLE_ENABLED: "yes" })).toThrow();
  });
});

describe("settings definitions", () => {
  it("every default passes its own schema", () => {
    for (const key of Object.keys(SETTING_DEFINITIONS) as SettingKey[]) {
      expect(() => parseSetting(key, SETTING_DEFINITIONS[key].default)).not.toThrow();
    }
  });

  it("transcripts are not stored by default", () => {
    expect(SETTING_DEFINITIONS["transcripts.storage_mode"].default).toBe("none");
  });
});
