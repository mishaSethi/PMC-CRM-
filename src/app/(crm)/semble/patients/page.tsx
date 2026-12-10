import clsx from "clsx";
import { Users } from "lucide-react";
import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { ageOn, formatDob, withParams } from "@/components/semble/format";
import { DialogLoading, PatientDialog } from "@/components/semble/patient-dialog";
import { PatientId } from "@/components/semble/patient-id";
import { AccessDenied } from "@/components/settings/panel";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { todayIn } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import { ukNumber } from "@/lib/phone";
import { listPatients, PAGE_SIZE, PATIENT_SHOW, PATIENT_SORT, parsePatientFilters, type PatientFilters } from "@/modules/semble/service";
import { searchAction } from "@/modules/search-tokens/actions";
import { resolveSearch } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { PageLoader } from "@/components/ui/page-loader";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { PhoneNumber } from "@/components/calls/click-to-call";

export const metadata: Metadata = { title: "Semble Patients" };

export default function Page({ searchParams }: PageProps<"/semble/patients">) {
  return (
    <>
      <PageHeader
        title="Semble Patients"
        description="Read-only copy of the patients in Semble. Click a name to see the patient's full details, bookings and calls. Edit patients in Semble itself."
        icon={Users}
      />
      <Suspense fallback={<PageLoader />}>
        <PatientsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** The filters as URL parameters. The search text itself is never in the URL, only its code (s). */
function params(f: PatientFilters, s: string | undefined, view?: string): Record<string, string | undefined> {
  return {
    s,
    show: f.show === "all" ? undefined : f.show,
    sort: f.sort === "name" ? undefined : f.sort,
    page: String(f.page),
    view,
  };
}

async function PatientsSection({ searchParams }: { searchParams: PageProps<"/semble/patients">["searchParams"] }) {
  const user = await requireUser();
  // Cache Components: this section reads the current time (ages, upcoming bookings), so render it per request.
  await io();
  if (!can(user, "semble.read")) return <AccessDenied />;
  const [raw, settings] = await Promise.all([searchParams, getSettings()]);
  const { sp, s } = await resolveSearch(user.id, "/semble/patients", raw);
  const tz = settings["general.timezone"];
  const today = todayIn(tz);
  const f = parsePatientFilters(sp);
  const view = (Array.isArray(sp.view) ? sp.view[0] : sp.view)?.slice(0, 100) || undefined;
  const { rows, total } = await listPatients(f);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = params(f, s, view);
  const href = (changes: Record<string, string | number | undefined>) => withParams("/semble/patients", current, changes);

  return (
    <div className="space-y-6">
      <form action={searchAction} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <input type="hidden" name="_path" value="/semble/patients" />
        <label className="min-w-64 flex-1">
          <span className="block text-xs font-medium text-slate-600">Search name, phone, email, postcode or date of birth</span>
          <input name="q" defaultValue={f.q} placeholder="e.g. Smith, 07700 900123 or 04/12/1980" className={clsx(inputClass, "mt-1")} />
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Show</span>
          <select name="show" defaultValue={f.show} className={clsx(inputClass, "mt-1")}>
            {Object.entries(PATIENT_SHOW).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Sort by</span>
          <select name="sort" defaultValue={f.sort} className={clsx(inputClass, "mt-1")}>
            {Object.entries(PATIENT_SORT).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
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
            <p className="mt-1 text-sm text-slate-600">{f.q || f.show !== "all" ? "Try a different search or filter." : "No patients imported yet. Start the import in Settings → Semble integration."}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Gender</th>
                  <th className="px-4 py-3">Age</th>
                  <th className="px-4 py-3">Date of birth</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Postcode</th>
                  <th className="px-4 py-3">Bookings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((p) => {
                  const age = ageOn(p.dob, today);
                  return (
                    <tr key={p.sembleId} className="align-top hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <Link href={href({ view: p.sembleId })} scroll={false} className="font-medium text-brand-700 hover:underline">
                          {[p.title, p.fullName].filter(Boolean).join(" ") || "Unnamed patient"}
                        </Link>
                        <PatientId id={p.sembleId} className="mt-0.5 flex max-w-60" />
                        <SembleProfileLink patientId={p.sembleId} />
                        {(p.archived || p.deceased) && (
                          <p className="text-xs">
                            {p.archived && <span className="mr-1 text-amber-700">Archived</span>}
                            {p.deceased && <span className="text-slate-600">Deceased</span>}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{p.gender ? p.gender.charAt(0).toUpperCase() + p.gender.slice(1) : "—"}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{age ?? "—"}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{formatDob(p.dob)}</td>
                      <td className="px-4 py-3 tabular-nums text-slate-700">
                        {p.phones.length === 0
                          ? "—"
                          : p.phones.map((ph, i) => (
                              <p key={i}>
                                <PhoneNumber number={ph.number} label={ukNumber(ph.number)} />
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
                  );
                })}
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
                <Link href={href({ page: f.page - 1, view: undefined })} className={buttonClass("secondary")}>
                  Previous
                </Link>
              )}
              {f.page < pages && (
                <Link href={href({ page: f.page + 1, view: undefined })} className={buttonClass("secondary")}>
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </section>

      {view && (
        <Suspense fallback={<DialogLoading />}>
          <PatientDialog sembleId={view} user={user} timeZone={tz} closeHref={href({ view: undefined })} />
        </Suspense>
      )}
    </div>
  );
}
