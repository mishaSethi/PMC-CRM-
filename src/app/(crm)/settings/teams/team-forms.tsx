"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { SelectField, TextareaField } from "@/components/settings/fields";
import { SettingsPanel } from "@/components/settings/panel";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { Toggle } from "@/components/ui/toggle";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { createTeamAction, saveTeamMemberAction, updateTeamAction } from "@/modules/access/team-actions";

const ROLE_OPTIONS = [
  { value: "member", label: "Member" },
  { value: "manager", label: "Manager" },
];

export function NewTeamForm() {
  const [state, action] = useActionState(createTeamAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};
  return (
    <ActionForm action={action}>
      <SettingsPanel
        title="New team"
        description="You add its members and managers on the next page."
        footer={
          <>
            <Link href="/settings/teams" className={buttonClass("secondary")}>
              Cancel
            </Link>
            <SubmitButton pendingText="Creating…">Create team</SubmitButton>
          </>
        }
      >
        <div className="space-y-5">
          <FormMessage state={state} />
          <Field label="Name" name="name" required maxLength={60} placeholder="e.g. Reception – Harley Street" error={err.name} />
          <TextareaField label="Description" name="description" maxLength={200} hint="Optional." error={err.description} />
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}

export function TeamDetailsForm({ team }: { team: { id: string; name: string; description: string | null; isActive: boolean } }) {
  const [state, action] = useActionState(updateTeamAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};
  return (
    <ActionForm action={action}>
      <input type="hidden" name="id" value={team.id} />
      <SettingsPanel
        title="Team details"
        description="An inactive team is kept with its members but hidden from new choices."
        footer={<SubmitButton pendingText="Saving…">Save team</SubmitButton>}
      >
        <div className="space-y-5">
          <FormMessage state={state} />
          <Field label="Name" name="name" required maxLength={60} defaultValue={team.name} error={err.name} />
          <TextareaField label="Description" name="description" maxLength={200} defaultValue={team.description ?? ""} error={err.description} />
          <Toggle name="isActive" label="Active" description="Switch off to retire the team without losing its history." defaultChecked={team.isActive} />
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}

/** Add a person to the team. */
export function AddMemberForm({ teamId, people }: { teamId: string; people: { id: string; name: string; email: string }[] }) {
  const [state, action] = useActionState(saveTeamMemberAction, INITIAL_FORM_STATE);
  if (people.length === 0) return <p className="text-sm text-slate-600">Every active user is already in this team.</p>;
  return (
    <ActionForm action={action} className="space-y-4" key={state.ok ? state.message : "add"}>
      <input type="hidden" name="teamId" value={teamId} />
      <FormMessage state={state} />
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          label="Person"
          name="userId"
          required
          defaultValue=""
          options={[{ value: "", label: "Choose…" }, ...people.map((p) => ({ value: p.id, label: `${p.name} (${p.email})` }))]}
          className="min-w-64 flex-1"
          error={state.fieldErrors?.userId}
        />
        <SelectField label="As" name="memberRole" defaultValue="member" options={ROLE_OPTIONS} className="w-36" />
        <SubmitButton pendingText="Adding…">Add to team</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** Manager / Member for one person; saves as soon as it is changed. */
export function MemberRoleSelect({ teamId, userId, memberRole, label }: { teamId: string; userId: string; memberRole: string; label: string }) {
  const [state, action] = useActionState(saveTeamMemberAction, INITIAL_FORM_STATE);
  const form = useRef<HTMLFormElement>(null);
  return (
    <ActionForm action={action} ref={form} className="space-y-1">
      <input type="hidden" name="teamId" value={teamId} />
      <input type="hidden" name="userId" value={userId} />
      <select
        name="memberRole"
        aria-label={label}
        defaultValue={memberRole}
        onChange={() => form.current?.requestSubmit()}
        className={`${inputClass} w-32 py-1.5`}
      >
        {ROLE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {state.error && <p className="text-xs font-medium text-rose-600">{state.error}</p>}
    </ActionForm>
  );
}
