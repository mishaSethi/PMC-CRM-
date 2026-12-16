"use client";

import { CircleCheck } from "lucide-react";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { loginAction } from "@/modules/auth/actions";

export function LoginForm({ next, passwordReset = false }: { next: string; passwordReset?: boolean }) {
  const [state, action] = useActionState(loginAction, INITIAL_FORM_STATE);

  return (
    <ActionForm action={action} className="space-y-5">
      <input type="hidden" name="next" value={next} />
      {passwordReset && !state.error && (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200">
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          Your password has been changed. Sign in with your new password.
        </p>
      )}
      <FormMessage state={state} />
      <Field label="Email address" name="email" type="email" autoComplete="username" required autoFocus />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      <SubmitButton pendingText="Signing in…" className="w-full">
        Sign in
      </SubmitButton>
    </ActionForm>
  );
}
