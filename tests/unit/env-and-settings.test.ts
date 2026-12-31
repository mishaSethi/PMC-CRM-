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

  it("sends Grok jobs to the API unless the Grok Bot is chosen", () => {
    expect(parseEnv(base).AI_TRANSPORT).toBe("api");
    expect(parseEnv({ ...base, AI_TRANSPORT: "grok-bot" }).AI_TRANSPORT).toBe("grok-bot");
    expect(() => parseEnv({ ...base, AI_TRANSPORT: "bot" })).toThrow();
  });

  it("accepts Grok Bot addresses over https, or plain http only to this computer", () => {
    expect(parseEnv({ ...base, GROK_BOT_WEBHOOK_URL: "https://grok.example/hook" }).GROK_BOT_WEBHOOK_URL).toBe("https://grok.example/hook");
    expect(parseEnv({ ...base, GROK_BOT_CALLBACK_URL: "http://localhost:3001/api/grok-bot/results" }).GROK_BOT_CALLBACK_URL).toBeDefined();
    expect(() => parseEnv({ ...base, GROK_BOT_WEBHOOK_URL: "http://grok.example/hook" })).toThrow(/GROK_BOT_WEBHOOK_URL/);
    expect(() => parseEnv({ ...base, GROK_BOT_CALLBACK_URL: "http://localhost.evil.example/x" })).toThrow(/GROK_BOT_CALLBACK_URL/);
  });

  it("sends each call's Grok Bot jobs as one run unless separate runs are asked for", () => {
    expect(parseEnv(base).GROK_BOT_SEPARATE_RUNS).toBe(false);
    expect(parseEnv({ ...base, GROK_BOT_SEPARATE_RUNS: "true" }).GROK_BOT_SEPARATE_RUNS).toBe(true);
  });

  it("requires a long Grok Bot callback secret", () => {
    expect(() => parseEnv({ ...base, GROK_BOT_CALLBACK_SECRET: "short" })).toThrow(/GROK_BOT_CALLBACK_SECRET/);
    expect(parseEnv({ ...base, GROK_BOT_CALLBACK_SECRET: "x".repeat(32) }).GROK_BOT_CALLBACK_SECRET).toHaveLength(32);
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
