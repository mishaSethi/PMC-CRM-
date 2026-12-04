"use client";

import { ChevronRight } from "lucide-react";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { findNavItem } from "./nav";

/** Sticky header: breadcrumb on the left, `actions` (settings + profile) on the right. */
export function Topbar({ actions }: { actions?: ReactNode }) {
  const pathname = usePathname();
  const match = findNavItem(pathname);

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-[1920px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <span className="text-slate-500">PMC CRM</span>
          {match && (
            <>
              <ChevronRight className="size-3.5 text-slate-400" aria-hidden />
              <span className={match.child ? "text-slate-500" : "font-medium text-slate-900"}>
                {match.item.label}
              </span>
            </>
          )}
          {match?.child && (
            <>
              <ChevronRight className="size-3.5 text-slate-400" aria-hidden />
              <span className="truncate font-medium text-slate-900">{match.child.label}</span>
            </>
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-3">
          {actions}
        </div>
      </div>
    </header>
  );
}
