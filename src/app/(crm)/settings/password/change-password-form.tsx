"use client";

import { useActionState, useEffect, useRef } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { SettingsPanel } from "@/components/settings/panel";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { changePasswordAction } from "@/modules/account/actions";

export function ChangePasswordForm() {
  const [state, action] = useActionState(changePasswordAction, INITIAL_FORM_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  const err = state.fieldErrors ?? {};

  // Clear the password boxes after a successful change.
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  return (
    <ActionForm ref={formRef} action={action}>
      <SettingsPanel
        title="Change password"
        description="Changing your password signs you out on every other device."
        footer={<SubmitButton pendingText="Changing…">Change password</SubmitButton>}
      >
        <div className="max-w-md space-y-5">
          <FormMessage state={state} />
          <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required error={err.currentPassword} />
          <Field
            label="New password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            error={err.newPassword}
            hint={`At least ${PASSWORD_MIN_LENGTH} characters. A short phrase of several words works well. Don't reuse a password from another site.`}
          />
          <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required error={err.confirmPassword} />
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}
