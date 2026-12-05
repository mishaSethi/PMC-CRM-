"use client";

import Link from "next/link";
import { useActionState } from "react";
import { SelectField, TemporaryPasswordField } from "@/components/settings/fields";
import { SettingsPanel } from "@/components/settings/panel";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { buttonClass } from "@/components/ui/styles";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { createAccountAction, resetAccountPasswordAction, unlockAccountAction, updateAccountAction } from "@/modules/access/user-actions";

export type RoleOption = { value: string; label: string; disabled?: boolean };

const PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters, without their name or email. Generate makes a strong one.`;

export function NewAccountForm({ roles, defaultRoleId }: { roles: RoleOption[]; defaultRoleId?: string }) {
  const [state, action] = useActionState(createAccountAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};

  return (
    <ActionForm action={action} className="space-y-10">
      <SettingsPanel title="Details" description="Their name, and the email address they sign in with.">
        <div className="space-y-5">
          <FormMessage state={state} />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Full name" name="name" required maxLength={100} autoComplete="off" error={err.name} />
            <Field label="Email address" name="email" type="email" required autoComplete="off" error={err.email} />
          </div>
        </div>
      </SettingsPanel>

      <SettingsPanel
        title="Role"
        description="Decides what they can see and do. Roles with access you do not have yourself cannot be chosen."
      >
        <SelectField label="Role" name="roleId" options={roles} defaultValue={defaultRoleId} required error={err.roleId} />
      </SettingsPanel>

      <SettingsPanel
        title="First password"
        description="Give it to them in person or by phone, not by email. They can change it in Settings › Password once signed in."
        footer={
          <>
            <Link href="/settings/accounts" className={buttonClass("secondary")}>
              Cancel
            </Link>
            <SubmitButton pendingText="Creating…">Create user</SubmitButton>
          </>
        }
      >
        <TemporaryPasswordField label="Temporary password" hint={PASSWORD_HINT} error={err.password} />
      </SettingsPanel>
    </ActionForm>
  );
}

export function EditAccountForm({
  account,
  roles,
  roleId,
  roleLocked,
  roleHint,
}: {
  account: { id: string; name: string; email: string };
  roles: RoleOption[];
  /** The user's role; empty when they have several (rare), shown as "Keep current roles". */
  roleId?: string;
  /** Why the role cannot be changed here (your own account). A disabled field is not sent, so the role is kept. */
  roleLocked?: string;
  roleHint?: string;
}) {
  const [state, action] = useActionState(updateAccountAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};
  const options = roleId ? roles : [{ value: "", label: "Keep current roles" }, ...roles];

  return (
    <ActionForm action={action}>
      <input type="hidden" name="id" value={account.id} />
      <SettingsPanel
        title="Details and role"
        description="A new role takes effect on their next page load. Their past calls and leads are not changed."
        footer={<SubmitButton pendingText="Saving…">Save changes</SubmitButton>}
      >
        <div className="space-y-5">
          <FormMessage state={state} />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Full name" name="name" required maxLength={100} defaultValue={account.name} error={err.name} />
            <Field label="Email address" name="email" type="email" required defaultValue={account.email} error={err.email} />
          </div>
          <SelectField
            label="Role"
            name="roleId"
            options={options}
            defaultValue={roleId ?? ""}
            disabled={Boolean(roleLocked)}
            hint={roleLocked ?? roleHint}
            error={err.roleId}
            className="sm:max-w-sm"
          />
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}

export function ResetPasswordForm({ accountId }: { accountId: string }) {
  const [state, action] = useActionState(resetAccountPasswordAction, INITIAL_FORM_STATE);
  return (
    <ActionForm action={action} key={state.ok ? state.message : "form"}>
      <input type="hidden" name="id" value={accountId} />
      <SettingsPanel
        title="Set a new password"
        description="For someone who has forgotten theirs. They are signed out everywhere and any lock is cleared."
        footer={<SubmitButton pendingText="Saving…">Set new password</SubmitButton>}
      >
        <div className="space-y-5">
          <FormMessage state={state} />
          <TemporaryPasswordField label="New password" hint={PASSWORD_HINT} error={state.fieldErrors?.password} />
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}

export function UnlockForm({ accountId }: { accountId: string }) {
  const [state, action] = useActionState(unlockAccountAction, INITIAL_FORM_STATE);
  return (
    <ActionForm action={action} className="space-y-3">
      <input type="hidden" name="id" value={accountId} />
      <FormMessage state={state} />
      {!state.ok && (
        <SubmitButton variant="secondary" pendingText="Unlocking…">
          Unlock now
        </SubmitButton>
      )}
    </ActionForm>
  );
}
