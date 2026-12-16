"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { requestPasswordResetAction } from "@/modules/auth/reset-actions";

export function ForgotPasswordForm() {
  const [state, action] = useActionState(requestPasswordResetAction, INITIAL_FORM_STATE);

  return (
    <ActionForm action={action} className="space-y-5">
      <FormMessage state={state} />
      <Field label="Email address" name="email" type="email" autoComplete="username" required autoFocus maxLength={254} error={state.fieldErrors?.email} />
      <SubmitButton pendingText="Sending…" className="w-full">
        {state.ok ? "Send the link again" : "Send reset link"}
      </SubmitButton>
    </ActionForm>
  );
}
