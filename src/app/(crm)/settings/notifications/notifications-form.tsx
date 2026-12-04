"use client";

import { Info } from "lucide-react";
import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { Toggle } from "@/components/ui/toggle";
import { SettingsPanel } from "@/components/settings/panel";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { saveNotificationPrefsAction } from "@/modules/account/actions";

export function NotificationsForm({ options }: { options: { key: string; label: string; enabled: boolean }[] }) {
  const [state, action] = useActionState(saveNotificationPrefsAction, INITIAL_FORM_STATE);

  return (
    <ActionForm action={action}>
      <SettingsPanel
        title="Notification preferences"
        description="Choose what you want to be told about. Only events relevant to your role are listed."
        footer={<SubmitButton pendingText="Saving…">Save preferences</SubmitButton>}
      >
        <div className="space-y-5">
          <FormMessage state={state} />
          <p className="flex gap-2 rounded-lg bg-sky-50 px-3 py-2.5 text-sm text-sky-900 ring-1 ring-inset ring-sky-200">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            In-CRM notifications are switched on as each module goes live. Your choices are saved now and used from then on.
          </p>
          {options.length === 0 ? (
            <p className="text-sm text-slate-500">There are no notifications for your role yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {options.map((o) => (
                <li key={o.key} className="py-3 first:pt-0 last:pb-0">
                  <Toggle name={o.key} label={o.label} defaultChecked={o.enabled} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}
