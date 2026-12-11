import "server-only";

import { cookies } from "next/headers";
import { DATE_RANGE_COOKIE, decodeRange, rangeFromParams, withRange, type RangeValue } from "./date-range";

type SP = Record<string, string | string[] | undefined>;

/** The date range last chosen anywhere in the CRM (see proxy.ts), or null. */
export async function storedRange(): Promise<RangeValue | null> {
  return decodeRange((await cookies()).get(DATE_RANGE_COOKIE)?.value);
}

/** The page's search parameters, with the CRM-wide date range filled in when the URL has none. */
export async function withStoredRange(sp: SP): Promise<SP> {
  return rangeFromParams(sp) ? sp : withRange(sp, await storedRange());
}

/** The range for a page: from the URL, else the stored one, else `fallback`. */
export async function pageRange(sp: SP, fallback: RangeValue): Promise<RangeValue> {
  return rangeFromParams(sp) ?? (await storedRange()) ?? fallback;
}
