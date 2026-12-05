import { Info, Search } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { SettingsTable } from "@/components/settings/table";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Recycle bin" };

/*
 * Settings › Data administration › Recycle bin.
 *
 * Static for now: it shows how the page will look, but nothing is collected,
 * restored or removed yet. Making it work needs the modules that delete
 * records to keep them for a while instead (a database change), and an agreed
 * list of what can be deleted and for how long it is kept.
 */

/** Placeholder categories, to be confirmed when the recycle bin is built. */
const CATEGORIES = ["All items", "Leads", "Callbacks", "Missed opportunities"];

export default function RecycleBinPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={4} />}>
      <RecycleBin />
    </Suspense>
  );
}

async function RecycleBin() {
  const user = await requireUser();
  if (!can(user, "settings.manage")) return <AccessDenied />;

  return (
    <>
      <p role="note" className="flex items-start gap-2 rounded-xl bg-sky-50 px-4 py-3 text-sm text-sky-900 ring-1 ring-inset ring-sky-200">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        The recycle bin is not switched on yet. This page shows how it will look; nothing is kept here until it is.
      </p>

      <SettingsPanel
        title="What is kept"
        description="Anything deleted in the CRM waits here for a set time. It can be put back where it was, or removed for good. After that time it is removed automatically."
      >
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {CATEGORIES.map((c) => (
            <li key={c} className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
              <span className="block text-2xl font-semibold tabular-nums text-slate-300" aria-label="No count yet">
                —
              </span>
              <span className="mt-1 block text-sm font-medium text-slate-600">{c}</span>
            </li>
          ))}
        </ul>
      </SettingsPanel>

      <SettingsPanel title="Deleted items" description="Newest first. Open one to see what it was, then restore it or remove it for good.">
        <SettingsTable
          head={["Item", "Type", "Deleted by", "Deleted on", "Removed for good on"]}
          empty="Nothing has been deleted."
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-96">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <input
                  type="search"
                  disabled
                  aria-label="Search deleted items"
                  placeholder="Search by name, detail or who deleted it…"
                  className={`${inputClass} pl-9`}
                />
              </div>
              <button type="button" disabled className={buttonClass("secondary")}>
                Search
              </button>
            </div>
          }
        >
          {null}
        </SettingsTable>
      </SettingsPanel>
    </>
  );
}
