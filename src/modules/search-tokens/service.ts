import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { searchTokens } from "@/db/schema";

/**
 * Keeps search text (names, phone numbers, emails, dates of birth) out of URLs.
 * The text is stored against the signed-in user and the URL carries only a
 * random code: ?s=<code>. A code only works for the user who made it.
 */

type SearchParams = Record<string, string | string[] | undefined>;

const MAX_TEXT = 100;
const TOKEN = /^[A-Za-z0-9_-]{12}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const newToken = () => randomBytes(9).toString("base64url");

/** Removes codes nobody has used for 30 days (run now and then, never blocks a search). */
async function prune() {
  await getDb()
    .delete(searchTokens)
    .where(lt(searchTokens.lastUsedAt, sql`now() - interval '30 days'`))
    .catch(() => undefined);
}

/** The code for this user's search text (the same text gets the same code). */
export async function tokenFor(userId: string, text: string | null | undefined): Promise<string | undefined> {
  return (await tokensFor(userId, [text ?? ""])).get((text ?? "").trim().slice(0, MAX_TEXT));
}

/** Codes for several search texts in one query (for pages with many links). Keys are the trimmed texts. */
export async function tokensFor(userId: string, texts: (string | null | undefined)[]): Promise<Map<string, string>> {
  const clean = [...new Set(texts.map((t) => (t ?? "").trim().slice(0, MAX_TEXT)).filter(Boolean))];
  if (clean.length === 0) return new Map();
  const rows = await getDb()
    .insert(searchTokens)
    .values(clean.map((text) => ({ id: newToken(), userId, text })))
    .onConflictDoUpdate({ target: [searchTokens.userId, searchTokens.text], set: { lastUsedAt: sql`now()` } })
    .returning({ id: searchTokens.id, text: searchTokens.text });
  if (Math.random() < 0.02) void prune();
  return new Map(rows.map((r) => [r.text, r.id]));
}

/** The search text behind a code, only if the code belongs to this user. */
export async function textFor(userId: string, token: string | null | undefined): Promise<string | undefined> {
  if (!token || !TOKEN.test(token)) return undefined;
  const [row] = await getDb()
    .update(searchTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(and(eq(searchTokens.id, token), eq(searchTokens.userId, userId)))
    .returning({ text: searchTokens.text });
  return row?.text;
}

/** URL parameters without empty values, as a path with query string. */
export function pathWith(path: string, params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const qs = p.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * For a page that can be searched: turns ?s=<code> back into the search text
 * (as `q`, which the page's filters already understand). A URL that still has
 * the text in it (?q=…, e.g. an old bookmark) is sent on to the same page with
 * a code instead, so the text does not stay in the address bar.
 */
export async function resolveSearch(userId: string, path: string, sp: SearchParams): Promise<{ sp: SearchParams; s?: string; q?: string }> {
  const raw = one(sp.q)?.trim();
  if (raw) {
    const token = await tokenFor(userId, raw);
    const rest: Record<string, string> = {};
    for (const [k, v] of Object.entries(sp)) {
      const val = one(v);
      if (k !== "q" && k !== "s" && val !== undefined) rest[k] = val;
    }
    redirect(pathWith(path, { ...rest, s: token }));
  }
  const s = one(sp.s);
  const q = await textFor(userId, s);
  const { s: _drop, ...others } = sp; // eslint-disable-line @typescript-eslint/no-unused-vars
  return q ? { sp: { ...others, q }, s, q } : { sp: { ...others, q: undefined } };
}
