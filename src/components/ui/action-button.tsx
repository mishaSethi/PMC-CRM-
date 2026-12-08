"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import type { ButtonVariant } from "@/components/ui/styles";
import { INITIAL_FORM_STATE, type FormState } from "@/lib/form-state";

/** A single button that runs a (bound) Server Action and shows its result. */
export function ActionButton({ action, label, pendingText, variant = "primary" }: { action: () => Promise<FormState>; label: string; pendingText?: string; variant?: ButtonVariant }) {
  const [state, run] = useActionState(action, INITIAL_FORM_STATE);
  return (
    <div className="space-y-2">
      <ActionForm action={run}>
        <SubmitButton variant={variant} pendingText={pendingText}>
          {label}
        </SubmitButton>
      </ActionForm>
      {(state.error || state.ok) && state.message !== undefined && <FormMessage state={state} />}
      {state.error && state.message === undefined && <FormMessage state={state} />}
    </div>
  );
}
