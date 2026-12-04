import { describe, expect, it } from "vitest";
import { buildItems, friendlyError, type LogRow } from "@/modules/xelion/log-text";

const TZ = "Europe/London";

function row(over: Partial<LogRow>): LogRow {
  return {
    id: 1,
    kind: "poll",
    ok: true,
    startedAt: new Date("2026-12-04T12:00:00Z"),
    finishedAt: new Date("2026-12-04T12:00:01Z"),
    durationMs: 1000,
    windowFrom: null,
    pages: 1,
    received: 0,
    inserted: 0,
    updated: 0,
    skipped: 0,
    ignored: 0,
    oldestCallAt: null,
    newestCallAt: null,
    detail: null,
    sincePreviousMs: 120_000,
    ...over,
  };
}

describe("Xelion sync log wording", () => {
  it("folds back-to-back checks that found nothing into one line", () => {
    const rows = [
      row({ id: 3, startedAt: new Date("2026-12-04T12:04:00Z"), updated: 10 }),
      row({ id: 2, startedAt: new Date("2026-12-04T12:02:00Z"), updated: 11 }),
      row({ id: 1, startedAt: new Date("2026-12-04T12:00:00Z"), updated: 9 }),
    ];
    const items = buildItems(rows, TZ);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("Checked for new calls 3 times – nothing new");
    expect(items[0]!.note).toBe("About every 2 min.");
    expect(items[0]!.from).toEqual(new Date("2026-12-04T12:00:00Z"));
  });

  it("says how many new calls were found, and when they were made", () => {
    const items = buildItems(
      [row({ inserted: 2, oldestCallAt: new Date("2026-12-04T11:58:00Z"), newestCallAt: new Date("2026-12-04T11:59:30Z") })],
      TZ,
    );
    expect(items[0]!.title).toBe("Found 2 new calls");
    expect(items[0]!.note).toContain("Calls made between 11:58 and 11:59 on 4 Dec 2026.");
    expect(items[0]!.tone).toBe("good");
  });

  it("keeps a run of quiet checks apart from the lines around it", () => {
    const items = buildItems(
      [row({ id: 3 }), row({ id: 2, inserted: 1 }), row({ id: 1 })],
      TZ,
    );
    expect(items.map((i) => i.title)).toEqual(["Checked for new calls – nothing new", "Found 1 new call", "Checked for new calls – nothing new"]);
  });

  it("explains errors in plain words and when it retries", () => {
    const [item] = buildItems(
      [row({ kind: "error", ok: false, detail: "fetch failed – next attempt in 60 seconds", startedAt: new Date("2026-12-04T12:00:00Z") })],
      TZ,
    );
    expect(item!.title).toBe("Something went wrong");
    expect(item!.note).toBe("The CRM could not reach Xelion. This is usually a short internet or network problem. It will try again by itself at 12:01.");
    expect(item!.tone).toBe("bad");
  });

  it("translates the common Xelion errors", () => {
    expect(friendlyError("Xelion rejected the session token (XELION_SESSION_TOKEN) – it has probably expired.")).toMatch(/session token .* expired/);
    expect(friendlyError("worker sign-in with username/password failed: Wrong user name, password or tenant (10004)")).toBe(
      "Xelion did not accept the username or password.",
    );
    expect(friendlyError("Xelion returned 429 Too Many Requests")).toMatch(/slow down/);
    expect(friendlyError("Something unexpected")).toBe("Something unexpected");
  });

  it("describes the sync service and sign-ins", () => {
    const items = buildItems(
      [
        row({ id: 3, kind: "login", detail: "worker is using the session token from the server configuration (XELION_SESSION_TOKEN)" }),
        row({ id: 2, kind: "worker", detail: "Worker started – checks for new calls every 120 seconds" }),
      ],
      TZ,
    );
    expect(items[0]!.title).toBe("Connected to Xelion with the saved session token");
    expect(items[0]!.note).toBe("By the background sync service.");
    expect(items[1]!.title).toBe("Sync service started");
    expect(items[1]!.note).toBe("It checks Xelion for new calls every 2 minutes.");
  });

  it("shows a stop followed by a start as one restart, and hides \"Sync is running\"", () => {
    const items = buildItems(
      [
        row({ id: 4, kind: "poll", inserted: 1, startedAt: new Date("2026-12-04T12:01:05Z") }),
        row({ id: 3, kind: "worker", detail: "Running", startedAt: new Date("2026-12-04T12:01:04Z") }),
        row({ id: 2, kind: "worker", detail: "Worker started – checks for new calls every 120 seconds", startedAt: new Date("2026-12-04T12:01:04Z") }),
        row({ id: 1, kind: "worker", detail: "Worker stopped", startedAt: new Date("2026-12-04T12:00:30Z") }),
      ],
      TZ,
    );
    expect(items.map((i) => i.title)).toEqual(["Found 1 new call", "Sync service restarted"]);
  });
});
