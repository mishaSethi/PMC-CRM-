import { addDays, formatDayRange, parseDay, startOfDayIn } from "./dates";

/**
 * The CRM-wide date range. Every module reads the range from its URL
 * (`period=today|7d|30d|all`, or `from=YYYY-MM-DD&to=YYYY-MM-DD` in the
 * clinic's time zone). When the URL has none, the range last chosen anywhere
 * in the CRM is used: the date picker and quick period buttons keep it in the
 * DATE_RANGE_COOKIE cookie (saveRange), so it carries over between modules.
 * Safe to use in client and server code.
 */

export const DATE_RANGE_COOKIE = "crm_range";
/** Kept for a year; it holds only the chosen dates. */
export const DATE_RANGE_COOKIE_MAX_AGE = 365 * 24 * 3600;

/** Named periods that move with the clock ("last 7 days" is always the last 7 days). */
export const RANGE_PRESETS = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", all: "All time" } as const;
export type RangePreset = keyof typeof RANGE_PRESETS;

export type RangeValue = { period: RangePreset } | { period: "custom"; from?: string; to?: string };

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);

/** The range given in the URL, or null when the URL has none. */
export function rangeFromParams(sp: SP): RangeValue | null {
  let from = parseDay(one(sp, "from"));
  let to = parseDay(one(sp, "to"));
  if (from && to && from > to) [from, to] = [to, from];
  if (from || to) return { period: "custom", from, to };
  const p = one(sp, "period");
  return p && Object.hasOwn(RANGE_PRESETS, p) ? { period: p as RangePreset } : null;
}

/** Cookie form: "7d" / "all" / "2026-11-01..2026-11-30" ("..2026-11-30" and "2026-11-01.." for open ends). */
export function encodeRange(r: RangeValue): string {
  return r.period === "custom" ? `${r.from ?? ""}..${r.to ?? ""}` : r.period;
}

export function decodeRange(v: string | undefined | null): RangeValue | null {
  if (!v) return null;
  if (Object.hasOwn(RANGE_PRESETS, v)) return { period: v as RangePreset };
  const m = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/.exec(v);
  if (!m) return null;
  return rangeFromParams({ from: m[1], to: m[2] });
}

/** The range as URL parameters. */
export function rangeParams(r: RangeValue): Record<string, string | undefined> {
  return r.period === "custom" ? { from: r.from, to: r.to } : { period: r.period };
}

/**
 * The URL's parameters with the stored range added when the URL has no range
 * of its own (so a page opened from the menu shows the range chosen elsewhere).
 */
export function withRange(sp: SP, stored: RangeValue | null): SP {
  if (!stored || rangeFromParams(sp)) return sp;
  return { ...sp, ...rangeParams(stored) };
}

/** First and last day of the range (clinic days); null = open-ended. */
export function rangeDays(r: RangeValue, today: string): { from: string | null; to: string | null } {
  switch (r.period) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "all":
      return { from: null, to: null };
    default:
      return { from: r.from ?? null, to: r.to ?? null };
  }
}

/** Start (inclusive) and end (exclusive) instants of the range in the clinic's time zone; null = open-ended. */
export function rangeBounds(r: RangeValue, today: string, timeZone: string): { start: Date | null; end: Date | null } {
  const d = rangeDays(r, today);
  return { start: d.from ? startOfDayIn(d.from, timeZone) : null, end: d.to ? startOfDayIn(addDays(d.to, 1), timeZone) : null };
}

/** "Last 30 days", "1 – 30 Nov 2026", "From 1 Nov 2026" … */
export function rangeLabel(r: RangeValue): string {
  if (r.period !== "custom") return RANGE_PRESETS[r.period];
  if (r.from && r.to) return formatDayRange(r.from, r.to);
  if (r.from) return `From ${formatDayRange(r.from, r.from)}`;
  if (r.to) return `Up to ${formatDayRange(r.to, r.to)}`;
  return RANGE_PRESETS.all;
}

/** Browser only: remembers the range chosen, so other modules open with it. */
export function saveRange(r: RangeValue): void {
  if (typeof document === "undefined") return;
  document.cookie = `${DATE_RANGE_COOKIE}=${encodeURIComponent(encodeRange(r))}; path=/; max-age=${DATE_RANGE_COOKIE_MAX_AGE}; samesite=lax`;
}

/** A period as instants: start inclusive, end exclusive; null = open-ended. */
export type Bounds = { start: Date | null; end: Date | null };
