import { Lock } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Two columns shared by every settings section: title and explanation on the
 * left, one card on the right. Every card on every settings page therefore
 * starts on the same line and has the same width.
 */
export const SETTINGS_COLUMNS = "grid grid-cols-1 gap-x-10 gap-y-4 lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[16rem_minmax(0,1fr)]";

/** A settings section: its title on the left, its content in one card on the right. Used by every settings page. */
export function SettingsPanel({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className={SETTINGS_COLUMNS}>
      <div className="min-w-0 lg:pt-1">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {description && <div className="mt-1.5 text-sm leading-6 text-slate-600">{description}</div>}
      </div>
      <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="px-6 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 bg-slate-50/60 px-6 py-3">{footer}</div>
        )}
      </div>
    </section>
  );
}

export function PanelSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm" aria-hidden>
      <div className="h-5 w-40 animate-pulse rounded bg-slate-200" />
      <div className="mt-2 h-4 w-64 animate-pulse rounded bg-slate-100" />
      <div className="mt-6 space-y-4">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="h-9 animate-pulse rounded-lg bg-slate-100" />
        ))}
      </div>
    </div>
  );
}

/**
 * Loading placeholder shaped like a SettingsPanel (title on the left, card on
 * the right), for Settings pages. Other pages use PanelSkeleton.
 */
export function SettingsPanelSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className={SETTINGS_COLUMNS} aria-hidden>
      <div className="space-y-2 lg:pt-1">
        <div className="h-5 w-36 animate-pulse rounded bg-slate-200" />
        <div className="h-4 w-48 animate-pulse rounded bg-slate-100" />
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="space-y-4">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="h-9 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </div>
      </div>
    </div>
  );
}

export function AccessDenied() {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center shadow-sm">
      <span className="flex size-12 items-center justify-center rounded-full bg-slate-100">
        <Lock className="size-5 text-slate-500" aria-hidden />
      </span>
      <h2 className="mt-4 text-base font-semibold text-slate-900">You do not have access to this section</h2>
      <p className="mt-1 max-w-sm text-sm text-slate-600">Ask a CRM administrator if you need to change these settings.</p>
    </div>
  );
}

/** Small labelled value row used in read-only summaries. */
export function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="text-sm text-slate-900 sm:col-span-2">{children}</dd>
    </div>
  );
}

/** A page's own buttons (Add…, Save…) under or above its sections, lined up with the cards. */
export function SettingsActions({ children }: { children: ReactNode }) {
  return (
    <div className={SETTINGS_COLUMNS}>
      <div className="hidden lg:block" />
      <div className="flex flex-wrap items-center justify-end gap-3">{children}</div>
    </div>
  );
}
