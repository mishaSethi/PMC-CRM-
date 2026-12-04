"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";
import { setupAction } from "@/modules/auth/actions";

export function SetupForm({ tokenRequired }: { tokenRequired: boolean }) {
  const [state, action] = useActionState(setupAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};

  return (
    <ActionForm action={action} className="space-y-5">
      <FormMessage state={state} />
      {tokenRequired && (
        <Field
          label="Setup code"
          name="setupToken"
          type="password"
          autoComplete="off"
          required
          error={err.setupToken}
          hint="The SETUP_TOKEN value from the server configuration."
        />
      )}
      <Field label="Full name" name="name" autoComplete="name" required error={err.name} />
      <Field label="Email address" name="email" type="email" autoComplete="username" required error={err.email} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN_LENGTH}
        error={err.password}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters. A short phrase of several words works well.`}
      />
      <Field
        label="Confirm password"
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        required
        error={err.confirmPassword}
      />
      <SubmitButton pendingText="Creating account…" className="w-full">
        Create account and sign in
      </SubmitButton>
    </ActionForm>
  );
}
