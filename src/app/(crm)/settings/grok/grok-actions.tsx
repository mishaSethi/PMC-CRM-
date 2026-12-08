"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { retryFailedAnalysesAction, setAnalysisPausedAction, setGrokApprovalAction } from "@/modules/analysis/actions";

/** The action buttons of Settings → Grok. */
export function GrokActions({ canApprove, approved, paused, hasFailures }: { canApprove: boolean; approved: boolean; paused: boolean; hasFailures: boolean }) {
  const [approveState, approve] = useActionState(setGrokApprovalAction.bind(null, !approved), INITIAL_FORM_STATE);
  const [pauseState, pause] = useActionState(setAnalysisPausedAction.bind(null, !paused), INITIAL_FORM_STATE);
  const [retryState, retry] = useActionState(retryFailedAnalysesAction, INITIAL_FORM_STATE);
  const messages = [approveState, pauseState, retryState].filter((s) => s.error || s.ok);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        {canApprove && (
          <ActionForm action={approve}>
            <SubmitButton variant={approved ? "danger" : "primary"} pendingText="Saving…">
              {approved ? "Suspend Grok" : "Approve Grok (privacy review done)"}
            </SubmitButton>
          </ActionForm>
        )}
        <ActionForm action={pause}>
          <SubmitButton variant="secondary" pendingText="Saving…">
            {paused ? "Resume AI analysis" : "Pause AI analysis"}
          </SubmitButton>
        </ActionForm>
        <ActionForm action={retry}>
          <SubmitButton variant="secondary" pendingText="Clearing…" disabled={!hasFailures}>
            Retry failed calls
          </SubmitButton>
        </ActionForm>
        <a href="/settings/grok" className="inline-flex items-center px-2 text-sm font-semibold text-brand-700 hover:text-brand-800">
          Refresh status
        </a>
      </div>
      {messages.map((m, i) => (
        <FormMessage key={i} state={m} />
      ))}
    </div>
  );
}
