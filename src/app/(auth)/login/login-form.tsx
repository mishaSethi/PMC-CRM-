"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { loginAction } from "@/modules/auth/actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action] = useActionState(loginAction, INITIAL_FORM_STATE);

  return (
    <ActionForm action={action} className="space-y-5">
      <input type="hidden" name="next" value={next} />
      <FormMessage state={state} />
      <Field label="Email address" name="email" type="email" autoComplete="username" required autoFocus />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      <SubmitButton pendingText="Signing in…" className="w-full">
        Sign in
      </SubmitButton>
      <p className="text-center text-xs text-slate-500">
        Forgotten your password? Ask a CRM administrator to reset it.
      </p>
    </ActionForm>
  );
}
