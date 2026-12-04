"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import {
  retrySembleAction,
  setSembleApprovalAction,
  setSemblePausedAction,
  startSembleImportAction,
  testSembleConnectionAction,
} from "@/modules/semble/actions";

type Props = { canApprove: boolean; approved: boolean; paused: boolean; importing: boolean; imported: boolean; hasError: boolean };

/** The action buttons of Settings → Semble. */
export function SembleActions({ canApprove, approved, paused, importing, imported, hasError }: Props) {
  const [approveState, approve] = useActionState(setSembleApprovalAction.bind(null, !approved), INITIAL_FORM_STATE);
  const [testState, test] = useActionState(testSembleConnectionAction, INITIAL_FORM_STATE);
  const [startState, start] = useActionState(startSembleImportAction, INITIAL_FORM_STATE);
  const [pauseState, pause] = useActionState(setSemblePausedAction.bind(null, !paused), INITIAL_FORM_STATE);
  const [retryState, retry] = useActionState(retrySembleAction, INITIAL_FORM_STATE);
  const messages = [approveState, testState, startState, pauseState, retryState].filter((s) => s.error || s.ok);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        {canApprove && (
          <ActionForm action={approve}>
            <SubmitButton variant={approved ? "danger" : "primary"} pendingText="Saving…">
              {approved ? "Suspend Semble" : "Approve Semble"}
            </SubmitButton>
          </ActionForm>
        )}
        <ActionForm action={test}>
          <SubmitButton variant="secondary" pendingText="Testing…">
            Test connection
          </SubmitButton>
        </ActionForm>
        <ActionForm action={start}>
          <SubmitButton variant="secondary" pendingText="Starting…" disabled={!approved || importing}>
            {imported ? "Re-run full import" : "Start import"}
          </SubmitButton>
        </ActionForm>
        <ActionForm action={pause}>
          <SubmitButton variant="secondary" pendingText="Saving…">
            {paused ? "Resume synchronisation" : "Pause synchronisation"}
          </SubmitButton>
        </ActionForm>
        <ActionForm action={retry}>
          <SubmitButton variant="secondary" pendingText="Clearing…" disabled={!hasError}>
            Retry failed
          </SubmitButton>
        </ActionForm>
        <a href="/settings/semble" className="inline-flex items-center px-2 text-sm font-semibold text-brand-700 hover:text-brand-800">
          Refresh status
        </a>
      </div>
      {messages.map((m, i) => (
        <FormMessage key={i} state={m} />
      ))}
    </div>
  );
}
