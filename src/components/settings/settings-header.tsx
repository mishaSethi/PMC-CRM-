"use client";

import { ArrowLeft, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { findSettingsSectionForPath } from "./sections";

/**
 * Title of the Settings area. On the Settings home page it reads "Settings";
 * on a settings page it shows that page's name with a link back to the home page.
 */
export function SettingsHeader() {
  const section = findSettingsSectionForPath(usePathname());

  if (!section) {
    return (
      <PageHeader
        title="Settings"
        description="Manage your account and, if you are an administrator, clinic-wide settings."
        icon={Settings}
      />
    );
  }

  return (
    <div>
      <Link
        href="/settings"
        className="mb-4 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-slate-500 transition hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      >
        <ArrowLeft className="size-4" aria-hidden />
        All settings
      </Link>
      <PageHeader title={section.label} description={section.description} icon={section.icon} />
    </div>
  );
}

export function SettingsHeaderSkeleton() {
  return (
    <div className="mb-8 flex items-start gap-4" aria-hidden>
      <span className="size-11 shrink-0 animate-pulse rounded-xl bg-slate-100" />
      <div className="space-y-2 pt-1">
        <div className="h-6 w-48 animate-pulse rounded bg-slate-200" />
        <div className="h-4 w-72 animate-pulse rounded bg-slate-100" />
      </div>
    </div>
  );
}
