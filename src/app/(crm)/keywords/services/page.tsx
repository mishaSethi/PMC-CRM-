import { Stethoscope } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { PageLoader } from "@/components/ui/page-loader";
import { can, requireUser } from "@/lib/auth/dal";
import { listServices } from "@/modules/keywords/service";

export const metadata: Metadata = { title: "Services" };

/** Keywords → Services: the clinic's services (names, as listed on privatemedicalclinic.com). */
export default function ServicesPage() {
  return (
    <>
      <PageHeader title="Services" description="The services the clinic offers, as listed on privatemedicalclinic.com." icon={Stethoscope} />
      <Suspense fallback={<PageLoader />}>
        <ServiceList />
      </Suspense>
    </>
  );
}

async function ServiceList() {
  const user = await requireUser();
  if (!can(user, "keywords.read")) return <AccessDenied />;
  const groups = await listServices();
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  if (groups.length === 0) {
    return <p className="rounded-2xl border border-slate-200 bg-white px-5 py-10 text-center text-sm text-slate-500 shadow-sm">No services yet.</p>;
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        {groups.length} categories · {total} services
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {groups.map((g, i) => (
          <section key={g.id} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-xs font-semibold tabular-nums text-brand-700">{i + 1}</span>
              <h2 className="flex-1 text-sm font-semibold text-slate-900">{g.name}</h2>
              <span className="text-xs text-slate-500">{g.items.length}</span>
            </div>
            {g.items.length === 0 ? (
              <p className="px-5 py-4 text-sm text-slate-500">No services listed.</p>
            ) : (
              <ul className="flex flex-wrap gap-2 px-5 py-4">
                {g.items.map((s) => (
                  <li key={s.id} className="rounded-lg bg-slate-50 px-2.5 py-1 text-sm text-slate-700 ring-1 ring-slate-200">
                    {s.name}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
