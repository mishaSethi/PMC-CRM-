"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SETTINGS_GROUPS } from "./sections";

/** Left-hand menu of the Settings area. Shows only the sections this user may open. */
export function SettingsNav({ allowed }: { allowed: string[] }) {
  const pathname = usePathname();
  const groups = SETTINGS_GROUPS.map((g) => ({
    ...g,
    sections: g.sections.filter((s) => allowed.includes(s.slug)),
  })).filter((g) => g.sections.length > 0);

  return (
    <nav aria-label="Settings" className="space-y-6 lg:sticky lg:top-20 lg:self-start">
      {groups.map((group) => (
        <div key={group.title}>
          <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group.title}</p>
          <ul className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-1 lg:overflow-visible lg:pb-0">
            {group.sections.map(({ slug, label, description, icon: Icon }) => {
              const href = `/settings/${slug}`;
              const active = pathname === href;
              return (
                <li key={slug} className="shrink-0">
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "group flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition",
                      active
                        ? "bg-white font-medium text-slate-900 shadow-sm ring-1 ring-slate-200"
                        : "text-slate-600 hover:bg-white/70 hover:text-slate-900",
                    )}
                  >
                    <span
                      className={clsx(
                        "flex size-8 shrink-0 items-center justify-center rounded-lg transition",
                        active ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500 group-hover:text-slate-700",
                      )}
                    >
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block whitespace-nowrap">{label}</span>
                      <span className="hidden truncate text-xs font-normal text-slate-500 lg:block">{description}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
