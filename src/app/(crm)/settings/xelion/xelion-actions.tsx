"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import {
  retryXelionAction,
  setXelionApprovalAction,
  setXelionPausedAction,
  startHistoricalSyncAction,
  testXelionConnectionAction,
} from "@/modules/xelion/actions";

type Props = {
  canApprove: boolean;
  approved: boolean;
  paused: boolean;
  historicalStatus: "not_started" | "running" | "completed";
  hasError: boolean;
};

/** The action buttons of Settings → Xelion. Each button has its own result message. */
export function XelionActions({ canApprove, approved, paused, historicalStatus, hasError }: Props) {
  const [testState, test] = useActionState(testXelionConnectionAction, INITIAL_FORM_STATE);
  const [startState, start] = useActionState(startHistoricalSyncAction, INITIAL_FORM_STATE);
  const [pauseState, pause] = useActionState(setXelionPausedAction.bind(null, !paused), INITIAL_FORM_STATE);
  const [retryState, retry] = useActionState(retryXelionAction, INITIAL_FORM_STATE);
  const [approveState, approve] = useActionState(setXelionApprovalAction.bind(null, !approved), INITIAL_FORM_STATE);

  const messages = [approveState, testState, startState, pauseState, retryState].filter((s) => s.error || s.ok);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        {canApprove && (
          <ActionForm action={approve}>
            <SubmitButton variant={approved ? "danger" : "primary"} pendingText="Saving…">
              {approved ? "Suspend Xelion" : "Approve Xelion"}
            </SubmitButton>
          </ActionForm>
        )}
        <ActionForm action={test}>
          <SubmitButton variant="secondary" pendingText="Testing…">
            Test connection
          </SubmitButton>
        </ActionForm>
        <ActionForm action={start}>
          <SubmitButton variant="secondary" pendingText="Starting…" disabled={!approved || historicalStatus === "running"}>
            {historicalStatus === "completed" ? "Re-run historical import" : "Start historical import"}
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
        <a href="/settings/xelion" className="inline-flex items-center px-2 text-sm font-semibold text-brand-700 hover:text-brand-800">
          Refresh status
        </a>
      </div>
      {messages.map((m, i) => (
        <FormMessage key={i} state={m} />
      ))}
    </div>
  );
}
