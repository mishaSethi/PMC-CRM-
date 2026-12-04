/**
 * Plain-English wording for the Xelion sync log (Settings → Xelion → Sync log),
 * written for everyone, not just technical staff: one sentence per event, with
 * runs of "nothing new" checks folded into one line. Raw figures stay in "tech".
 * Pure functions, no database or React, so they can be unit-tested.
 */

/** One sync log line as read from the database (see listSyncLog). */
export type LogRow = {
  id: number;
  kind: string;
  ok: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: number | null;
  windowFrom: Date | null;
  pages: number;
  received: number;
  inserted: number;
  updated: number;
  skipped: number;
  ignored: number;
  oldestCallAt: Date | null;
  newestCallAt: Date | null;
  detail: string | null;
  /** Time since the previous line of the same kind. */
  sincePreviousMs: number | null;
};
export type IconKey = "CircleCheck" | "CircleDot" | "CirclePause" | "History" | "KeyRound" | "Plug" | "Power" | "TriangleAlert";
export type Tone = "good" | "quiet" | "bad" | "info" | "neutral";

export type Item = {
  key: string;
  at: Date;
  /** Set for a folded run of checks: the earliest check in the run. */
  from?: Date;
  tone: Tone;
  icon: IconKey;
  title: string;
  note?: string;
  tech: [string, string][];
};


export const num = (n: number) => n.toLocaleString("en-GB");
export const plural = (n: number, word: string) => `${num(n)} ${word}${n === 1 ? "" : "s"}`;

export function fmt(d: Date, timeZone: string, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", { hourCycle: "h23", timeZone, ...opts }).format(d);
}
export const hm = (d: Date, tz: string) => fmt(d, tz, { hour: "2-digit", minute: "2-digit" });
export const hms = (d: Date, tz: string) => fmt(d, tz, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const full = (d: Date, tz: string) => fmt(d, tz, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const shortDate = (d: Date, tz: string) => fmt(d, tz, { day: "numeric", month: "short", year: "numeric" });
export const dayKey = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** "under a second", "2 seconds", "2 min 5 s", "1 h 3 min". */
export function duration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return "under a second";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec} second${sec === 1 ? "" : "s"}`;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  if (m < 60) return s ? `${m} min ${s} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Exact duration for the technical details. */
const exact = (ms: number | null) => (ms === null ? "—" : `${ms.toLocaleString("en-GB")} ms (${duration(ms)})`);

/** Turns a technical error message into something anyone can act on. */
export function friendlyError(raw: string | null): string {
  if (!raw) return "No reason was given.";
  const msg = raw.replace(/\s*–\s*next attempt in \d+ seconds$/, "");
  if (/session token|token.*expired/i.test(msg))
    return "Xelion no longer accepts the saved session token (it has probably expired). An administrator needs to update it in the server settings.";
  if (/wrong user name|password|10004/i.test(msg)) return "Xelion did not accept the username or password.";
  if (/429|rate.?limit|too many/i.test(msg)) return "Xelion asked the CRM to slow down (too many requests at once).";
  if (/timed? ?out|timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|network/i.test(msg))
    return "The CRM could not reach Xelion. This is usually a short internet or network problem.";
  if (/\b5\d\d\b|server error|unavailable/i.test(msg)) return "Xelion's server had a temporary problem.";
  if (/not approved/i.test(msg)) return "Xelion has not been approved for use yet (see Approve in Actions below).";
  if (/XELION_ENABLED|switched off/i.test(msg)) return "Xelion is switched off in the server configuration.";
  if (/database|ECONN|postgres/i.test(msg)) return "The CRM's own database could not be reached.";
  return msg;
}

/** "the sync service" / "the website" from the "worker …" / "web …" prefix of sign-in details. */
function who(detail: string | null): string {
  if (detail?.startsWith("web")) return "By the website (for example when someone played a recording).";
  if (detail?.startsWith("worker")) return "By the background sync service.";
  return "";
}

function callRange(r: LogRow, tz: string): string | undefined {
  if (!r.oldestCallAt || !r.newestCallAt) return undefined;
  const a = r.oldestCallAt;
  const b = r.newestCallAt;
  if (dayKey(a, tz) === dayKey(b, tz)) {
    return hm(a, tz) === hm(b, tz) ? `Call made at ${hm(a, tz)} on ${shortDate(a, tz)}.` : `Calls made between ${hm(a, tz)} and ${hm(b, tz)} on ${shortDate(a, tz)}.`;
  }
  return `Calls made between ${shortDate(a, tz)} and ${shortDate(b, tz)}.`;
}

function techFor(r: LogRow, tz: string): [string, string][] {
  const t: [string, string][] = [
    ["Started", full(r.startedAt, tz)],
    ["Finished", r.finishedAt ? full(r.finishedAt, tz) : "—"],
    ["Took", exact(r.durationMs)],
  ];
  if (r.sincePreviousMs !== null) t.push(["Time since the previous one", duration(r.sincePreviousMs)]);
  if (r.windowFrom) t.push(["Asked Xelion for calls changed since", full(r.windowFrom, tz)]);
  if (r.kind === "poll" || r.kind === "history") {
    t.push(
      ["Pages read from Xelion", num(r.pages)],
      ["Items received", num(r.received)],
      ["New calls saved", num(r.inserted)],
      ["Calls already in the CRM, refreshed", num(r.updated)],
      ["Unreadable records skipped", num(r.skipped)],
      ["Non-call items ignored (chats, e-mail)", num(r.ignored)],
    );
  }
  if (r.oldestCallAt) t.push(["Oldest call in this batch", full(r.oldestCallAt, tz)]);
  if (r.newestCallAt) t.push(["Newest call in this batch", full(r.newestCallAt, tz)]);
  if (r.detail) t.push(["Original message", r.detail]);
  t.push(["Log entry number", String(r.id)]);
  return t;
}

/** One plain-English line for one log entry. */
function describe(r: LogRow, tz: string): Omit<Item, "key" | "at" | "tech"> {
  const d = r.detail ?? "";
  switch (r.kind) {
    case "poll":
      if (!r.ok) return { tone: "bad", icon: "TriangleAlert", title: "Could not check for new calls", note: friendlyError(d) };
      return {
        tone: "good",
        icon: "CircleCheck",
        title: `Found ${plural(r.inserted, "new call")}`,
        note: [callRange(r, tz), `Check took ${duration(r.durationMs)}.`].filter(Boolean).join(" "),
      };
    case "history":
      if (!r.ok) return { tone: "bad", icon: "TriangleAlert", title: "Could not import older calls", note: friendlyError(d) };
      return {
        tone: d.includes("completed") ? "good" : "info",
        icon: "History",
        title: d.includes("completed")
          ? "Import of older calls finished"
          : r.inserted > 0
            ? `Imported ${plural(r.inserted, "older call")}`
            : `Re-read ${plural(r.updated, "older call")} already in the CRM`,
        note: callRange(r, tz),
      };
    case "connection_test":
      if (!r.ok) return { tone: "bad", icon: "Plug", title: "Connection test failed", note: friendlyError(d) };
      return {
        tone: "good",
        icon: "Plug",
        title: "Connection test passed",
        note: r.oldestCallAt && r.newestCallAt ? `Xelion holds calls from ${shortDate(r.oldestCallAt, tz)} to ${shortDate(r.newestCallAt, tz)}.` : undefined,
      };
    case "login":
      if (d.includes("user space already in use"))
        return { tone: "neutral", icon: "KeyRound", title: "Started a fresh Xelion session", note: `An older session was still open, so a new one was started. ${who(d)}` };
      if (!r.ok)
        return {
          tone: "bad",
          icon: "KeyRound",
          title: "Xelion refused the sign-in",
          note: `${friendlyError(d)}${d.includes("paused for 6 hours") ? " Password sign-ins are paused for 6 hours so the account does not get locked." : ""} ${who(d)}`,
        };
      return {
        tone: "info",
        icon: "KeyRound",
        title: d.includes("session token") ? "Connected to Xelion with the saved session token" : "Signed in to Xelion with the username and password",
        note: who(d),
      };
    case "renew":
      if (!r.ok) return { tone: "bad", icon: "KeyRound", title: "Could not renew the Xelion sign-in", note: `${friendlyError(d)} ${who(d)}` };
      return { tone: "info", icon: "KeyRound", title: "Xelion sign-in renewed automatically", note: who(d) };
    case "error": {
      const retry = /next attempt in (\d+) seconds/.exec(d);
      const at = retry ? new Date(r.startedAt.getTime() + Number(retry[1]) * 1000) : null;
      return {
        tone: "bad",
        icon: "TriangleAlert",
        title: "Something went wrong",
        note: `${friendlyError(d)}${at ? ` It will try again by itself at ${hm(at, tz)}.` : ""}`,
      };
    }
    case "worker":
      if (d.startsWith("Worker started")) {
        const every = /every (\d+) seconds/.exec(d);
        const mins = every ? Number(every[1]) / 60 : null;
        return {
          tone: "neutral",
          icon: "Power",
          title: "Sync service started",
          note: mins ? `It checks Xelion for new calls every ${mins === 1 ? "minute" : `${mins} minutes`}.` : undefined,
        };
      }
      if (d === "Worker stopped") return { tone: "neutral", icon: "Power", title: "Sync service stopped", note: "No new calls arrive until it starts again." };
      if (d === "Running") return { tone: "neutral", icon: "CircleDot", title: "Sync is running" };
      if (d.startsWith("Sync paused")) return { tone: "neutral", icon: "CirclePause", title: "Sync paused by an administrator", note: "No new calls arrive until it is resumed." };
      if (d.startsWith("Waiting")) return { tone: "neutral", icon: "CirclePause", title: "Sync is waiting", note: friendlyError(d.replace(/^Waiting:\s*/, "")) };
      return { tone: "neutral", icon: "CircleDot", title: d || "Sync service" };
    default:
      return { tone: "neutral", icon: "CircleDot", title: d || r.kind };
  }
}

/** Builds the timeline, folding back-to-back "nothing new" checks into one line. */
export function buildItems(rows: LogRow[], tz: string): Item[] {
  const items: Item[] = [];
  let run: LogRow[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const newest = run[0]!;
    const oldest = run.at(-1)!;
    const refreshed = run.reduce((n, r) => n + r.updated, 0);
    if (run.length === 1) {
      items.push({
        key: String(newest.id),
        at: newest.startedAt,
        tone: "quiet",
        icon: "CircleDot",
        title: "Checked for new calls – nothing new",
        note: `Check took ${duration(newest.durationMs)}.`,
        tech: techFor(newest, tz),
      });
    } else {
      const gaps = run.map((r) => r.sincePreviousMs).filter((g): g is number => g !== null);
      const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
      items.push({
        key: `run-${newest.id}`,
        at: newest.startedAt,
        from: oldest.startedAt,
        tone: "quiet",
        icon: "CircleDot",
        title: `Checked for new calls ${run.length} times – nothing new`,
        note: avgGap ? `About every ${duration(Math.round(avgGap / 1000) * 1000)}.` : undefined,
        tech: [
          ["Checks", num(run.length)],
          ["First check", full(oldest.startedAt, tz)],
          ["Last check", full(newest.startedAt, tz)],
          ["Calls already in the CRM, refreshed", num(refreshed)],
          ["Each check (start time · took)", run.map((r) => `${hms(r.startedAt, tz)} · ${duration(r.durationMs)}`).join(",  ")],
        ],
      });
    }
    run = [];
  };

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    // "Sync is running" after every start adds nothing for the reader.
    if (r.kind === "worker" && r.detail === "Running") continue;
    // A stop followed within two minutes by a start is one restart (e.g. after an update).
    if (r.kind === "worker" && r.detail?.startsWith("Worker started")) {
      const prev = rows.slice(i + 1).find((x) => !(x.kind === "worker" && x.detail === "Running"));
      if (prev?.kind === "worker" && prev.detail === "Worker stopped" && r.startedAt.getTime() - prev.startedAt.getTime() < 120_000) {
        flush();
        items.push({
          key: String(r.id),
          at: r.startedAt,
          tone: "neutral",
          icon: "Power",
          title: "Sync service restarted",
          note: "This happens after a CRM update or a server restart. No calls are lost – it picks up where it left off.",
          tech: [["Stopped", full(prev.startedAt, tz)], ...techFor(r, tz)],
        });
        i = rows.indexOf(prev);
        continue;
      }
    }
    const quiet = r.kind === "poll" && r.ok && r.inserted === 0;
    // Runs never cross midnight, so they sit under one day heading.
    if (quiet && (run.length === 0 || dayKey(run[0]!.startedAt, tz) === dayKey(r.startedAt, tz))) {
      run.push(r);
      continue;
    }
    flush();
    if (quiet) {
      run.push(r);
      continue;
    }
    items.push({ key: String(r.id), at: r.startedAt, ...describe(r, tz), tech: techFor(r, tz) });
  }
  flush();
  return items;
}

export function dayHeading(key: string, tz: string): string {
  const today = dayKey(new Date(), tz);
  const yesterday = dayKey(new Date(Date.now() - 86_400_000), tz);
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));
}
