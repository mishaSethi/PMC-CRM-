"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { resetPasswordAction } from "@/modules/auth/reset-actions";

export function ResetPasswordForm({ token, email }: { token: string; email: string }) {
  const [state, action] = useActionState(resetPasswordAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};

  return (
    <ActionForm action={action} className="space-y-5">
      <input type="hidden" name="token" value={token} />
      {/* Lets password managers save the new password against the right account. */}
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <FormMessage state={state} />
      <Field
        label="New password"
        name="newPassword"
        type="password"
        autoComplete="new-password"
        required
        autoFocus
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        error={err.newPassword}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters. A short phrase of several words works well. Don't reuse a password from another site.`}
      />
      <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required maxLength={PASSWORD_MAX_LENGTH} error={err.confirmPassword} />
      <SubmitButton pendingText="Saving…" className="w-full">
        Set new password
      </SubmitButton>
    </ActionForm>
  );
}
