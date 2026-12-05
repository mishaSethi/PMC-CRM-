import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { visibleSettingsGroups } from "@/components/settings/sections";
import { SettingsJumpNav } from "@/components/settings/settings-jump-nav";
import { requireUser } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Settings" };

/**
 * Settings home page, opened from the gear icon in the header. A sticky bar
 * lists the groups; below it each group is a full-width row with its pages
 * side by side. Pages the user has no permission for are hidden, and a group
 * with none left is not shown.
 */
export default function SettingsHomePage() {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <SettingsHome />
    </Suspense>
  );
}

async function SettingsHome() {
  const user = await requireUser();
  const groups = visibleSettingsGroups((p) => user.permissions.has(p));

  return (
    <div className="space-y-6">
      {groups.length > 1 && <SettingsJumpNav ids={groups.map((g) => g.id)} />}

      {groups.map(({ id, title, description, icon: GroupIcon, sections }) => (
        <section
          key={id}
          id={id}
          tabIndex={-1}
          aria-labelledby={`${id}-title`}
          className="scroll-mt-32 rounded-2xl border border-slate-200 bg-white shadow-sm focus:outline-none"
        >
          <div className="flex items-center gap-3 border-b border-slate-100 px-6 py-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100">
              <GroupIcon className="size-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 id={`${id}-title`} className="text-sm font-semibold uppercase tracking-wide text-slate-900">
                {title}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">{description}</p>
            </div>
          </div>

          <ul className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {sections.map(({ slug, label, description: hint, icon: Icon }) => (
              <li key={slug}>
                <Link
                  href={`/settings/${slug}`}
                  className="group flex h-full items-start gap-3 rounded-xl border border-slate-200/80 px-4 py-3.5 transition hover:border-brand-200 hover:bg-brand-50/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-50 text-slate-500 ring-1 ring-inset ring-slate-200 transition group-hover:bg-white group-hover:text-brand-700 group-hover:ring-brand-200">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-slate-800 group-hover:text-brand-700">{label}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-500">{hint}</span>
                  </span>
                  <ChevronRight
                    className="mt-2.5 size-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="flex gap-2 border-b border-slate-200/80 py-2.5">
        {[28, 32, 26, 28, 36].map((w, i) => (
          <div key={i} className="h-8 animate-pulse rounded-full bg-slate-100" style={{ width: `${w * 4}px` }} />
        ))}
      </div>
      {[5, 3, 3].map((items, i) => (
        <div key={i} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-6 py-4">
            <div className="h-5 w-40 animate-pulse rounded bg-slate-200" />
          </div>
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: items }, (_, j) => (
              <div key={j} className="h-16 animate-pulse rounded-xl bg-slate-100" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
