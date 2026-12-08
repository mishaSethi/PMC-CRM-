"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { retryFailedTranscriptsAction, setAssemblyAIApprovalAction, setTranscriptionPausedAction } from "@/modules/transcripts/actions";

type Props = { canApprove: boolean; approved: boolean; paused: boolean; hasFailures: boolean };

/** The action buttons of Settings → AssemblyAI. */
export function AssemblyAIActions({ canApprove, approved, paused, hasFailures }: Props) {
  const [approveState, approve] = useActionState(setAssemblyAIApprovalAction.bind(null, !approved), INITIAL_FORM_STATE);
  const [pauseState, pause] = useActionState(setTranscriptionPausedAction.bind(null, !paused), INITIAL_FORM_STATE);
  const [retryState, retry] = useActionState(retryFailedTranscriptsAction, INITIAL_FORM_STATE);
  const messages = [approveState, pauseState, retryState].filter((s) => s.error || s.ok);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        {canApprove && (
          <ActionForm action={approve}>
            <SubmitButton variant={approved ? "danger" : "primary"} pendingText="Saving…">
              {approved ? "Suspend AssemblyAI" : "Approve AssemblyAI"}
            </SubmitButton>
          </ActionForm>
        )}
        <ActionForm action={pause}>
          <SubmitButton variant="secondary" pendingText="Saving…">
            {paused ? "Resume automatic transcription" : "Pause automatic transcription"}
          </SubmitButton>
        </ActionForm>
        <ActionForm action={retry}>
          <SubmitButton variant="secondary" pendingText="Clearing…" disabled={!hasFailures}>
            Retry failed calls
          </SubmitButton>
        </ActionForm>
        <a href="/settings/assemblyai" className="inline-flex items-center px-2 text-sm font-semibold text-brand-700 hover:text-brand-800">
          Refresh status
        </a>
      </div>
      {messages.map((m, i) => (
        <FormMessage key={i} state={m} />
      ))}
    </div>
  );
}
