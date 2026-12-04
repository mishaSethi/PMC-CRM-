"use client";

import { CircleCheck, Clock3, Info, PlugZap, ShieldCheck } from "lucide-react";
import { usePathname } from "next/navigation";
import { findNavItem } from "./layout/nav";
import { PageHeader } from "./page-header";

type Props = {
  title: string;
  description: string;
  /** What this screen will contain. */
  planned: string[];
  /** External access needed before live data appears, if any. */
  dependsOn?: string;
};

/** Placeholder for a module that has not been built yet – describes it, shows no sample figures. */
export function ModulePlaceholder({ title, description, planned, dependsOn }: Props) {
  const pathname = usePathname();
  const icon = findNavItem(pathname)?.item.icon;

  return (
    <>
      <PageHeader title={title} description={description} icon={icon} />

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="self-start rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
          <h2 className="text-base font-semibold text-slate-900">What this module will do</h2>
          <ul className="mt-5 space-y-3.5">
            {planned.map((p) => (
              <li key={p} className="flex gap-3 text-sm text-slate-700">
                <CircleCheck className="mt-0.5 size-4.5 shrink-0 text-brand-600" aria-hidden />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </section>

        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                <Clock3 className="size-4.5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">Not built yet</p>
                <p className="text-xs text-slate-500">Planned for Phase 3</p>
              </div>
            </div>
            <ol className="mt-5 space-y-2.5 text-sm">
              <li className="flex items-center gap-2.5 text-slate-700">
                <span className="size-2 rounded-full bg-brand-500" aria-hidden /> Foundation – in progress
              </li>
              <li className="flex items-center gap-2.5 text-slate-500">
                <span className="size-2 rounded-full bg-slate-300" aria-hidden /> Module screens
              </li>
              <li className="flex items-center gap-2.5 text-slate-500">
                <span className="size-2 rounded-full bg-slate-300" aria-hidden /> Live integrations
              </li>
            </ol>
          </section>

          {dependsOn ? (
            <section className="rounded-2xl border border-sky-200 bg-sky-50 p-5">
              <div className="flex gap-3">
                <PlugZap className="mt-0.5 size-4.5 shrink-0 text-sky-600" aria-hidden />
                <div>
                  <p className="text-sm font-semibold text-sky-900">Live data needs</p>
                  <p className="mt-1 text-sm text-sky-800">{dependsOn}</p>
                </div>
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
              <div className="flex gap-3">
                <ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-emerald-600" aria-hidden />
                <div>
                  <p className="text-sm font-semibold text-emerald-900">No external access needed</p>
                  <p className="mt-1 text-sm text-emerald-800">
                    This module works entirely inside the CRM.
                  </p>
                </div>
              </div>
            </section>
          )}

          <p className="flex gap-2 px-1 text-xs text-slate-500">
            <Info className="size-3.5 shrink-0 translate-y-0.5" aria-hidden />
            No sample figures are shown – screens fill with real data once the module is built.
          </p>
        </div>
      </div>
    </>
  );
}
