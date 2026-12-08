"use client";

import clsx from "clsx";
import { useActionState, type ReactNode } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { inputClass } from "@/components/ui/styles";
import { Toggle } from "@/components/ui/toggle";
import { SettingsPanel } from "@/components/settings/panel";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { saveSystemPreferencesAction } from "@/modules/settings/actions";

type Values = {
  deadlineMinutes: number;
  attachWindowDays: number;
  createLeadOnMissed: boolean;
  transcriptMode: "none" | "retry_only" | "temporary" | "keep";
  feedbackVisibility: "immediate" | "after_review";
};

function Row({ label, hint, error, htmlFor, children }: { label: string; hint: string; error?: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 py-4 first:pt-0 last:pb-0 sm:grid-cols-5 sm:gap-6">
      <div className="sm:col-span-3">
        <label htmlFor={htmlFor} className="text-sm font-medium text-slate-800">
          {label}
        </label>
        <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
      </div>
      <div className="sm:col-span-2">
        {children}
        {error && <p className="mt-1.5 text-xs font-medium text-rose-600">{error}</p>}
      </div>
    </div>
  );
}

export function SystemPreferencesForm({ values }: { values: Values }) {
  const [state, action] = useActionState(saveSystemPreferencesAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};

  return (
    <ActionForm action={action}>
      <SettingsPanel
        title="CRM rules"
        description="Provisional defaults are in place. Confirm each value with the clinic before go-live."
        footer={<SubmitButton pendingText="Saving…">Save system preferences</SubmitButton>}
      >
        <FormMessage state={state} />
        <div className={clsx("divide-y divide-slate-100", (state.error || state.ok) && "mt-5")}>
          <Row
            htmlFor="deadline"
            label="Callback deadline"
            hint="Business minutes after a missed call before its callback is overdue."
            error={err["callbacks.deadline_business_minutes"]}
          >
            <div className="flex items-center gap-2">
              <input id="deadline" type="number" name="callbacks.deadline_business_minutes" min={1} max={10080} required defaultValue={values.deadlineMinutes} className={clsx(inputClass, "w-28")} />
              <span className="text-sm text-slate-500">minutes</span>
            </div>
          </Row>
          <Row
            htmlFor="attach"
            label="Repeat-call window"
            hint="A new call from the same number joins the caller's open lead if that lead is newer than this."
            error={err["leads.repeat_call_attach_window_days"]}
          >
            <div className="flex items-center gap-2">
              <input id="attach" type="number" name="leads.repeat_call_attach_window_days" min={0} max={365} required defaultValue={values.attachWindowDays} className={clsx(inputClass, "w-28")} />
              <span className="text-sm text-slate-500">days</span>
            </div>
          </Row>
          <div className="py-4">
            <Toggle
              name="leads.create_lead_on_missed_call_from_unknown"
              label="Create a lead for missed calls from unknown numbers"
              description="Off: a contact and callback are created, and a lead only once the caller is reached."
              defaultChecked={values.createLeadOnMissed}
            />
          </div>
          <Row
            htmlFor="transcripts"
            label="Call transcripts"
            hint="&quot;Never stored&quot; also stops automatic transcription. Keeping them for a set period needs an approved retention period."
            error={err["transcripts.storage_mode"]}
          >
            <select id="transcripts" name="transcripts.storage_mode" defaultValue={values.transcriptMode} className={inputClass}>
              <option value="none">Never stored</option>
              <option value="retry_only">Kept only until analysis succeeds</option>
              <option value="temporary">Kept for the approved retention period</option>
              <option value="keep">Kept (until deleted by an administrator)</option>
            </select>
          </Row>
          <Row
            htmlFor="feedback"
            label="Agents see quality feedback"
            hint="When agents can see the quality feedback on their own calls."
            error={err["quality.agent_feedback_visibility"]}
          >
            <select id="feedback" name="quality.agent_feedback_visibility" defaultValue={values.feedbackVisibility} className={inputClass}>
              <option value="after_review">After a manager has reviewed it</option>
              <option value="immediate">Immediately</option>
            </select>
          </Row>
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}
