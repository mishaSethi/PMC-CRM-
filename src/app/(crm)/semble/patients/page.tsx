import clsx from "clsx";
import { Users } from "lucide-react";
import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { AccessDenied, PanelSkeleton } from "@/components/settings/panel";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDate } from "@/lib/format";
import { listPatients, PAGE_SIZE, parsePatientFilters, type PatientFilters } from "@/modules/semble/service";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Semble Patients" };

export default function Page({ searchParams }: PageProps<"/semble/patients">) {
  return (
    <>
      <PageHeader
        title="Semble Patients"
        description="Read-only copy of the patients in Semble. The CRM never changes anything in Semble; edit patients in Semble itself."
        icon={Users}
      />
      <Suspense fallback={<PanelSkeleton rows={8} />}>
        <PatientsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** "1980-12-04" → "4 Dec 1980" (a calendar date, so no time-zone shift). */
function dob(v: string | null): string {
  if (!v) return "—";
  const [y, m, d] = v.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}

async function PatientsSection({ searchParams }: { searchParams: PageProps<"/semble/patients">["searchParams"] }) {
  const user = await requireUser();
  // Cache Components: this section reads the current time ("in 3 min", upcoming bookings), so render it per request.
  await io();
  if (!can(user, "semble.read")) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const tz = settings["general.timezone"];
  const f = parsePatientFilters(sp);
  const { rows, total } = await listPatients(f);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (extra: Partial<PatientFilters>) => {
    const p = new URLSearchParams();
    const v = { q: f.q, ...extra };
    if (v.q) p.set("q", v.q);
    if (v.page && v.page > 1) p.set("page", String(v.page));
    return `/semble/patients?${p}`;
  };

  return (
    <div className="space-y-6">
      <form method="get" action="/semble/patients" className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label className="min-w-64 flex-1">
          <span className="block text-xs font-medium text-slate-600">Search name, phone, email, postcode or date of birth</span>
          <input name="q" defaultValue={f.q} placeholder="e.g. Smith, 07700 900123 or 04/12/1980" className={clsx(inputClass, "mt-1")} />
        </label>
        <button type="submit" className={buttonClass("primary")}>
          Search
        </button>
        <Link href="/semble/patients" className={buttonClass("secondary")}>
          Reset
        </Link>
      </form>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {rows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-semibold text-slate-900">No patients found</p>
            <p className="mt-1 text-sm text-slate-600">
              {f.q ? "Try a different search." : "No patients imported yet. Start the import in Settings → Semble integration."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Date of birth</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Postcode</th>
                  <th className="px-4 py-3">Bookings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((p) => (
                  <tr key={p.sembleId} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{[p.title, p.fullName].filter(Boolean).join(" ") || "—"}</p>
                      <p className="text-xs text-slate-500">
                        {p.gender ?? ""}
                        {p.archived && <span className="ml-1 text-amber-700">Archived</span>}
                        {p.deceased && <span className="ml-1 text-slate-600">Deceased</span>}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{dob(p.dob)}</td>
                    <td className="px-4 py-3 tabular-nums text-slate-700">
                      {p.phones.length === 0
                        ? "—"
                        : p.phones.map((ph, i) => (
                            <p key={i}>
                              {ph.number}
                              {ph.type && <span className="ml-1 text-xs text-slate-500">{ph.type}</span>}
                            </p>
                          ))}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{p.email ?? "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-700">{p.postcode ?? "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {p.bookings > 0 ? (
                        <Link href={`/semble/bookings?patient=${encodeURIComponent(p.sembleId)}`} className="font-medium text-brand-700 hover:text-brand-800">
                          {p.bookings} booking{p.bookings === 1 ? "" : "s"}
                        </Link>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                      {p.lastBooking && <p className="text-xs text-slate-500">Latest {formatDate(new Date(p.lastBooking), tz)}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
            <span>
              {((f.page - 1) * PAGE_SIZE + 1).toLocaleString("en-GB")}–{Math.min(f.page * PAGE_SIZE, total).toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} patients
            </span>
            <div className="flex gap-2">
              {f.page > 1 && (
                <Link href={href({ page: f.page - 1 })} className={buttonClass("secondary")}>
                  Previous
                </Link>
              )}
              {f.page < pages && (
                <Link href={href({ page: f.page + 1 })} className={buttonClass("secondary")}>
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
