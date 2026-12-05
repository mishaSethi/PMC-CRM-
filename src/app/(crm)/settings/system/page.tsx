import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { getEnv } from "@/lib/env";
import { getProcessors, getSettings } from "@/modules/settings/service";
import { SystemPreferencesForm } from "./system-form";

export const metadata: Metadata = { title: "System preferences" };

const STATUS_LABEL: Record<string, string> = {
  not_reviewed: "Not reviewed",
  approved: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
};

export default function SystemPreferencesPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={6} />}>
      <SystemSection />
    </Suspense>
  );
}

async function SystemSection() {
  const user = await requireUser();
  if (!can(user, "settings.manage")) return <AccessDenied />;
  const [settings, processors] = await Promise.all([getSettings(), getProcessors()]);
  const env = getEnv();
  const switches: Record<string, boolean> = { xelion: env.XELION_ENABLED, semble: env.SEMBLE_ENABLED, anthropic: env.AI_ANALYSIS_ENABLED };

  return (
    <>
      <SystemPreferencesForm
        values={{
          deadlineMinutes: settings["callbacks.deadline_business_minutes"],
          attachWindowDays: settings["leads.repeat_call_attach_window_days"],
          createLeadOnMissed: settings["leads.create_lead_on_missed_call_from_unknown"],
          transcriptMode: settings["transcripts.storage_mode"],
          feedbackVisibility: settings["quality.agent_feedback_visibility"],
        }}
      />

      <SettingsPanel
        title="External services"
        description="Data is exchanged with a service only when it is approved and switched on in the server configuration."
      >
        <ul className="divide-y divide-slate-100">
          {processors.map((p) => (
            <li key={p.key} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">{p.name}</p>
                <p className="text-xs text-slate-500">{p.purpose}</p>
              </div>
              <div className="flex gap-2 text-xs font-medium">
                <span className={p.status === "approved" ? "rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-700 ring-1 ring-inset ring-emerald-200" : "rounded-full bg-slate-50 px-2.5 py-0.5 text-slate-600 ring-1 ring-inset ring-slate-200"}>
                  {STATUS_LABEL[p.status] ?? p.status}
                </span>
                <span className={switches[p.key] ? "rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-700 ring-1 ring-inset ring-emerald-200" : "rounded-full bg-slate-50 px-2.5 py-0.5 text-slate-600 ring-1 ring-inset ring-slate-200"}>
                  {switches[p.key] ? "Switched on" : "Switched off"}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-slate-500">Approving a service is a Super Admin task and will be added with the compliance screens.</p>
      </SettingsPanel>
    </>
  );
}
