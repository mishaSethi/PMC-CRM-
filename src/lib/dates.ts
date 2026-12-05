/**
 * Calendar-day helpers for date ranges. Days are plain "YYYY-MM-DD" strings in
 * the clinic's time zone; turning a day into an exact instant needs the zone.
 * Safe to use in client and server code. Weeks start on Monday (UK).
 */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day between 2000 and 2100, else undefined. */
export function parseDay(v: string | undefined | null): string | undefined {
  const m = v ? ISO_DAY.exec(v) : null;
  if (!m) return undefined;
  const [y, mo, d] = [+m[1]!, +m[2]!, +m[3]!];
  if (y < 2000 || y > 2100) return undefined;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? v! : undefined;
}

const toDay = (dt: Date) => dt.toISOString().slice(0, 10);
const fromDay = (day: string) => new Date(`${day}T00:00:00Z`);

export function addDays(day: string, n: number): string {
  const dt = fromDay(day);
  dt.setUTCDate(dt.getUTCDate() + n);
  return toDay(dt);
}

export function addMonths(day: string, n: number): string {
  const dt = fromDay(day);
  return toDay(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + n, 1)));
}

/** Monday of the week containing the day. */
export function startOfWeek(day: string): string {
  const dow = (fromDay(day).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(day, -dow);
}

export function startOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function endOfMonth(day: string): string {
  return addDays(addMonths(startOfMonth(day), 1), -1);
}

/** Days from a to b, counting both ends. */
export function daysBetween(a: string, b: string): number {
  return Math.round((fromDay(b).getTime() - fromDay(a).getTime()) / 86400_000) + 1;
}

/** Today's date in the time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Milliseconds the zone is ahead of UTC at the instant. */
function zoneOffset(timeZone: string, at: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant the day starts (midnight) in the time zone, allowing for clock changes. */
export function startOfDayIn(day: string, timeZone: string): Date {
  const guess = fromDay(day).getTime();
  let t = guess - zoneOffset(timeZone, new Date(guess));
  t = guess - zoneOffset(timeZone, new Date(t));
  return new Date(t);
}

/** "5 Dec 2026", or "1 – 30 Nov 2026" / "28 Nov – 5 Dec 2026" for a range. */
export function formatDayRange(from: string, to: string): string {
  const f = fromDay(from);
  const t = fromDay(to);
  const full = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  if (from === to) return full(f);
  if (f.getUTCFullYear() !== t.getUTCFullYear()) return `${full(f)} – ${full(t)}`;
  if (f.getUTCMonth() !== t.getUTCMonth()) return `${f.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} – ${full(t)}`;
  return `${f.getUTCDate()} – ${full(t)}`;
}
