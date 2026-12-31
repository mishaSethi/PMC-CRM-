import { describe, expect, it, vi } from "vitest";
import { combineRequests, COMBINED_JOB, currentBundle, runCombined, type BotRequest, type BotSender } from "@/integrations/grok-bot/combine";

const req = (name: string, user = "CALL TEXT"): BotRequest => ({
  system: `instructions for ${name}`,
  user,
  schemaName: name,
  schema: { type: "object", properties: { [`${name}_field`]: { type: "string" } } },
});
const answer = (data: unknown) => ({ data, model: "grok-bot", usage: { inputTokens: 0, outputTokens: 0, costUsd: null }, responseId: "run-1" });
/** A job that asks the Bot through the current combined run, like generateJson does. */
const ask = (r: BotRequest) => async () => (await currentBundle()!.request(r)).data;

describe("one Grok Bot run per call", () => {
  it("sends all jobs' requests as one run and gives each job its own part", async () => {
    const send = vi.fn<BotSender>(async () => answer({ a: { a_field: "A" }, b: { b_field: "B" } }));
    const results = await runCombined([ask(req("a")), ask(req("b"))], send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].schemaName).toBe(COMBINED_JOB);
    expect(results).toEqual([
      { status: "fulfilled", value: { a_field: "A" } },
      { status: "fulfilled", value: { b_field: "B" } },
    ]);
  });

  it("waits for jobs that finish without asking, then sends the rest", async () => {
    const send = vi.fn<BotSender>(async () => answer({ a: { a_field: "A" }, c: { c_field: "C" } }));
    const skip = async () => {
      await new Promise((r) => setTimeout(r, 5));
      return "skipped";
    };
    const results = await runCombined([ask(req("a")), skip, ask(req("c"))], send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(results.map((r) => (r.status === "fulfilled" ? r.value : r.reason))).toEqual([{ a_field: "A" }, "skipped", { c_field: "C" }]);
  });

  it("sends a single remaining job as a normal run", async () => {
    const send = vi.fn<BotSender>(async (r) => answer({ only: r.schemaName }));
    const results = await runCombined([ask(req("a")), async () => "skipped"], send);
    expect(send.mock.calls[0]![0].schemaName).toBe("a");
    expect(results[0]).toEqual({ status: "fulfilled", value: { only: "a" } });
  });

  it("fails only the job whose part is missing", async () => {
    const send = vi.fn<BotSender>(async () => answer({ a: { a_field: "A" } }));
    const results = await runCombined([ask(req("a")), ask(req("b"))], send);
    expect(results[0]!.status).toBe("fulfilled");
    expect(results[1]).toMatchObject({ status: "rejected", reason: { name: "XaiError", message: expect.stringMatching(/valid JSON/) } });
  });

  it("passes a Bot error to every job", async () => {
    const boom = new Error("Bot switched off");
    const results = await runCombined([ask(req("a")), ask(req("b"))], async () => Promise.reject(boom));
    expect(results).toEqual([
      { status: "rejected", reason: boom },
      { status: "rejected", reason: boom },
    ]);
  });

  it("does not wait for anything when no job asks", async () => {
    const send = vi.fn<BotSender>();
    const results = await runCombined([async () => 1, async () => 2], send);
    expect(send).not.toHaveBeenCalled();
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  });
});

describe("combined request", () => {
  it("keeps each job's instructions and answer form, and sends shared call text once", () => {
    const c = combineRequests([req("a", "SAME"), req("b", "SAME"), req("c", "OTHER")]);
    expect(c.system).toContain("instructions for a");
    expect(c.system).toContain("instructions for c");
    expect(c.user.match(/SAME/g)).toHaveLength(1);
    expect(c.user).toContain("(The same input as task a.)");
    expect(c.user).toContain("OTHER");
    expect(c.schema).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["a", "b", "c"],
      properties: { a: req("a").schema, b: req("b").schema, c: req("c").schema },
    });
  });

  it("refuses two jobs with the same name", () => {
    expect(() => combineRequests([req("a"), req("a")])).toThrow();
  });
});
