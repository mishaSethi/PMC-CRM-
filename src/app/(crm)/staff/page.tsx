import clsx from "clsx";
import { Contact, MapPin, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { ukNumber } from "@/lib/phone";
import { searchAction } from "@/modules/search-tokens/actions";
import { pathWith, resolveSearch, tokensFor } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { listStaffDirectory, type StaffMember } from "@/modules/xelion-directory/service";
import { coachingScope } from "@/modules/coaching/service";
import { PageLoader } from "@/components/ui/page-loader";

export const metadata: Metadata = { title: "Staff" };

/** Read-only staff directory. Linking staff to CRM accounts is done in Settings → User management. */
export default function StaffPage({ searchParams }: PageProps<"/staff">) {
  return (
    <>
      <PageHeader
        title="Staff"
        description="Everyone who answers and makes calls, with the locations and clinic numbers they use. Taken from Xelion call history."
        icon={Contact}
      />
      <Suspense fallback={<PageLoader />}>
        <Directory searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const num = (v: number) => v.toLocaleString("en-GB");
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

function matches(s: StaffMember, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  const text = [s.name, s.ref, s.crmUserName, s.crmUserEmail, ...s.lines].filter(Boolean).join(" ").toLowerCase();
  if (text.includes(needle)) return true;
  if (digits.length >= 3) {
    return s.numbers.some((n) => n.replace(/\D/g, "").includes(digits) || ukNumber(n).replace(/\D/g, "").includes(digits));
  }
  return false;
}

async function Directory({ searchParams }: { searchParams: PageProps<"/staff">["searchParams"] }) {
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "users.manage")) return <AccessDenied />;
  const [raw, staff, settings] = await Promise.all([searchParams, listStaffDirectory(), getSettings()]);
  const showCoaching = coachingScope(user) !== null;
  // Search text is never kept in the URL: ?s=<code> stands for it.
  const { sp, s: code } = await resolveSearch(user.id, "/staff", raw);
  const tz = settings["general.timezone"];
  const q = one(sp.q);
  const location = one(sp.location);

  const locations = [...new Set(staff.flatMap((s) => s.lines))].sort((a, b) => a.localeCompare(b));
  const shown = staff.filter((s) => matches(s, q) && (!location || s.lines.includes(location)));
  // Each name opens that person's calls: searched by code, so the name is not in the URL.
  const callSearch = await tokensFor(user.id, shown.map((s) => s.name));
  const hrefFor = (loc: string) => {
    const p = new URLSearchParams();
    if (code) p.set("s", code);
    if (loc) p.set("location", loc);
    const s = p.toString();
    return s ? `/staff?${s}` : "/staff";
  };

  return (
    <div className="space-y-4">
      {/* Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form action={searchAction} className="flex w-full max-w-md items-center gap-2">
          <input type="hidden" name="_path" value="/staff" />
          {location && <input type="hidden" name="location" value={location} />}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search name, email, location or number"
              aria-label="Search staff"
              className={clsx(inputClass, "pl-9")}
            />
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            Search
          </button>
        </form>
      </div>

      {/* Location filter */}
      {locations.length > 0 && (
        <nav aria-label="Filter by location" className="flex flex-wrap gap-2">
          {["", ...locations].map((loc) => {
            const active = loc === location;
            return (
              <Link
                key={loc || "all"}
                href={hrefFor(loc)}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors",
                  active ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50 hover:text-slate-900",
                )}
              >
                {loc || "All locations"}
              </Link>
            );
          })}
        </nav>
      )}

      <p className="text-sm text-slate-600">
        {shown.length === staff.length ? `${num(staff.length)} staff` : `${num(shown.length)} of ${num(staff.length)} staff`}
      </p>

      {/* Directory */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {shown.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">
            {staff.length === 0 ? "No staff found in the imported calls yet." : "No staff match your search."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Xelion ID</th>
                  <th className="px-4 py-3">Staff member</th>
                  <th className="px-4 py-3">Locations</th>
                  <th className="px-4 py-3">Clinic numbers</th>
                  <th className="px-4 py-3 text-right">Answered</th>
                  <th className="px-4 py-3 text-right">Outgoing</th>
                  <th className="px-4 py-3">Last call</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((s) => {
                  const name = s.name ?? s.crmUserName ?? `Xelion user ${s.ref}`;
                  return (
                    <tr key={s.ref} className="align-top hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-5 py-3 font-mono text-xs tabular-nums text-slate-700">{s.ref}</td>
                      <td className="px-4 py-3">
                        <div className="min-w-0">
                          <Link
                            href={pathWith("/calls/analysis", { period: "all", s: callSearch.get((s.name ?? "").trim().slice(0, 100)) })}
                            className="font-medium text-slate-900 hover:text-brand-700"
                          >
                            {name}
                          </Link>
                          <p className="truncate text-xs text-slate-500">
                            {s.crmUserEmail ?? <span className="italic">Not linked to a CRM account</span>}
                          </p>
                          {showCoaching && (
                            <Link href={`/staff/coaching?staff=${encodeURIComponent(s.ref)}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                              View coaching →
                            </Link>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {s.lines.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <ul className="flex flex-wrap gap-1.5">
                            {s.lines.map((l) => (
                              <li key={l} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                                <MapPin className="size-3 text-slate-400" aria-hidden />
                                {l}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {s.numbers.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <ul className="space-y-0.5">
                            {s.numbers.map((n) => (
                              <li key={n} className="whitespace-nowrap tabular-nums text-slate-700" title={n}>
                                {ukNumber(n)}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{num(s.answered)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{num(s.outgoing)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{formatDateTime(s.lastCallAt, tz)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
