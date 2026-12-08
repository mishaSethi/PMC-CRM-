"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { findNavItem } from "./nav";
import { SidebarToggle } from "./sidebar-toggle";
import { ThemeToggle } from "./theme-toggle";

const crumbClass =
  "rounded-sm transition hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600";

/** Sticky header: menu button and breadcrumb on the left, `actions` (settings + profile) on the right. */
export function Topbar({ actions }: { actions?: ReactNode }) {
  const pathname = usePathname();
  const match = findNavItem(pathname);
  const here = (href: string) => (pathname === href ? "page" : undefined);

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-[1920px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
        <SidebarToggle />
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <Link href="/dashboard" className={`${crumbClass} text-slate-500`}>
            PMC CRM
          </Link>
          {match && (
            <>
              <ChevronRight className="size-3.5 text-slate-400" aria-hidden />
              <Link
                href={match.item.href}
                aria-current={here(match.item.href)}
                className={`${crumbClass} ${match.child ? "text-slate-500" : "font-medium text-slate-900"}`}
              >
                {match.item.label}
              </Link>
            </>
          )}
          {match?.child && (
            <>
              <ChevronRight className="size-3.5 text-slate-400" aria-hidden />
              <Link
                href={match.child.href}
                aria-current={here(match.child.href)}
                className={`${crumbClass} truncate font-medium text-slate-900`}
              >
                {match.child.label}
              </Link>
            </>
          )}
        </nav>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <ThemeToggle />
          {actions}
        </div>
      </div>
    </header>
  );
}
