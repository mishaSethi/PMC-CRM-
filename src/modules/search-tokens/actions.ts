"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/dal";
import { pathWith, tokenFor } from "./service";

/**
 * Filter forms with a search box post here instead of putting the search text
 * in the URL. The text is swapped for a code (?s=…), empty fields and default
 * values are left out, and the browser is sent to the clean URL.
 */

/** Pages that may be searched, and filter values that are their default anyway. */
const PAGES: Record<string, Record<string, string>> = {
  "/calls": { period: "30d" },
  "/calls/analysis": { period: "30d" },
  "/calls/missed": { period: "7d" },
  "/leads": { view: "board" },
  "/staff": {},
  "/semble/patients": { show: "all", sort: "name" },
  "/semble/bookings": { state: "active" },
};

export async function searchAction(formData: FormData) {
  const user = await requireUser();
  const path = String(formData.get("_path") ?? "");
  const defaults = PAGES[path];
  // Only our own pages: never an open redirect.
  if (!defaults) redirect("/");

  const params: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    // Next.js action fields, our own "_" fields and the page number (a new search starts on page 1).
    if (key.startsWith("$") || key.startsWith("_") || key === "page" || key === "s" || typeof value !== "string") continue;
    const v = value.trim().slice(0, 200);
    if (!v || defaults[key] === v) continue;
    if (key === "q") {
      const token = await tokenFor(user.id, v);
      if (token) params.s = token;
    } else {
      params[key] = v;
    }
  }
  redirect(pathWith(path, params));
}
