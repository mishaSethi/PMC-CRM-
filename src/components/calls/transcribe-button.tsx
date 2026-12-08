"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { transcribeCallAction } from "@/modules/transcripts/actions";

/** "Transcribe call" in the call details popup (shown only while the call has no transcript). */
export function TranscribeButton({ callId, retry }: { callId: string; retry?: boolean }) {
  const [state, action] = useActionState(transcribeCallAction.bind(null, callId), INITIAL_FORM_STATE);
  return (
    <div className="space-y-3">
      <ActionForm action={action}>
        <SubmitButton pendingText="Transcribing… (usually under a minute)">{retry ? "Try transcribing again" : "Transcribe call"}</SubmitButton>
      </ActionForm>
      {(state.error || state.ok) && <FormMessage state={state} />}
    </div>
  );
}
