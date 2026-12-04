"use client";

import clsx from "clsx";
import { Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Gear icon in the header that opens the Settings area. */
export function SettingsLink() {
  const active = usePathname().startsWith("/settings");
  return (
    <Link
      href="/settings"
      aria-label="Settings"
      title="Settings"
      aria-current={active ? "page" : undefined}
      className={clsx(
        "group flex size-9 items-center justify-center rounded-lg transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
        active ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
      )}
    >
      <Settings className="size-5 transition-transform duration-300 group-hover:rotate-45" aria-hidden />
    </Link>
  );
}
