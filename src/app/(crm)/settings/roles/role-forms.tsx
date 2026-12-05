"use client";

import clsx from "clsx";
import Link from "next/link";
import { useActionState, useId } from "react";
import { SelectField, TextareaField } from "@/components/settings/fields";
import { SettingsActions, SettingsPanel } from "@/components/settings/panel";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { buttonClass } from "@/components/ui/styles";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { createRoleAction, updateRoleAction } from "@/modules/access/role-actions";
import {
  SCOPE_LABELS,
  permissionFieldName,
  permissionGroups,
  rowValue,
  scopeFieldName,
  type PermissionRow,
} from "@/modules/access/rules";

export function NewRoleForm({ copyOptions }: { copyOptions: { value: string; label: string; disabled?: boolean }[] }) {
  const [state, action] = useActionState(createRoleAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};
  return (
    <ActionForm action={action}>
      <SettingsPanel
        title="New role"
        description="Give it a clear name. You choose its permissions on the next page."
        footer={
          <>
            <Link href="/settings/roles" className={buttonClass("secondary")}>
              Cancel
            </Link>
            <SubmitButton pendingText="Creating…">Create role</SubmitButton>
          </>
        }
      >
        <div className="space-y-5">
          <FormMessage state={state} />
          <Field label="Name" name="name" required maxLength={60} placeholder="e.g. Front desk" error={err.name} />
          <TextareaField label="Description" name="description" maxLength={200} hint="Optional. Who this role is for." error={err.description} />
          <SelectField
            label="Start from"
            name="copyFrom"
            options={[{ value: "", label: "No permissions" }, ...copyOptions]}
            defaultValue=""
            hint="Copies that role's permissions as a starting point. Later changes to it do not affect yours."
            error={err.copyFrom}
            className="sm:max-w-sm"
          />
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}

/**
 * A role's name, description and permissions. Read-only for built-in roles and
 * for users without "Change role permissions". Permissions the signed-in user
 * does not hold cannot be ticked.
 */
export function RoleForm({
  role,
  granted,
  actorPermissions,
  readOnly,
}: {
  role: { id: string; name: string; description: string | null };
  granted: string[];
  actorPermissions: string[];
  readOnly: boolean;
}) {
  const [state, action] = useActionState(updateRoleAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};
  const has = new Set(granted);
  const mine = new Set(actorPermissions);
  const groups = permissionGroups();

  return (
    <ActionForm action={action} className="space-y-10">
      <input type="hidden" name="id" value={role.id} />
      {!readOnly && (
        <SettingsPanel title="Name and description" description="Shown when choosing a role for a user.">
          <div className="space-y-5">
            <Field label="Name" name="name" required maxLength={60} defaultValue={role.name} error={err.name} />
            <TextareaField label="Description" name="description" maxLength={200} defaultValue={role.description ?? ""} error={err.description} />
          </div>
        </SettingsPanel>
      )}

      {groups.map((group) => (
        <SettingsPanel key={group.module} title={group.label} description={`${countIn(group.rows, has)} of ${group.rows.length} allowed`}>
          <ul className="divide-y divide-slate-100">
            {group.rows.map((row) => (
              <li key={row.kind === "single" ? row.key : row.base} className="py-3 first:pt-0 last:pb-0">
                {row.kind === "single" ? (
                  <SingleRow row={row} checked={has.has(row.key)} disabled={readOnly || !mine.has(row.key)} />
                ) : (
                  <ScopedRow row={row} value={rowValue(row, has) as string | null} readOnly={readOnly} mine={mine} />
                )}
              </li>
            ))}
          </ul>
        </SettingsPanel>
      ))}

      {!readOnly && (
        <SettingsActions>
          <div className="mr-auto min-w-0">
            <FormMessage state={state} />
          </div>
          <SubmitButton pendingText="Saving…">Save role</SubmitButton>
        </SettingsActions>
      )}
    </ActionForm>
  );
}

function countIn(rows: PermissionRow[], has: Set<string>) {
  return rows.filter((r) => (r.kind === "single" ? has.has(r.key) : r.options.some((o) => has.has(o.key)))).length;
}

function SingleRow({ row, checked, disabled }: { row: Extract<PermissionRow, { kind: "single" }>; checked: boolean; disabled: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        name={permissionFieldName(row.key)}
        defaultChecked={checked}
        disabled={disabled}
        className="mt-0.5 size-4 rounded border-slate-300 text-brand-600 accent-brand-600 disabled:opacity-60"
      />
      <label htmlFor={id} className={clsx("text-sm", disabled ? "text-slate-600" : "cursor-pointer text-slate-800")}>
        {row.label}
      </label>
    </div>
  );
}

/** "View leads:  None | Own | Team | All" — only the widest scope counts, so it is one choice. */
function ScopedRow({
  row,
  value,
  readOnly,
  mine,
}: {
  row: Extract<PermissionRow, { kind: "scoped" }>;
  value: string | null;
  readOnly: boolean;
  mine: Set<string>;
}) {
  const labelId = useId();
  const choices: { scope: string; label: string; key?: PermissionKey }[] = [
    { scope: "", label: "None" },
    ...row.options.map((o) => ({ scope: o.scope, label: SCOPE_LABELS[o.scope], key: o.key })),
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <span id={labelId} className="text-sm text-slate-800">
        {row.label}
      </span>
      <div role="radiogroup" aria-labelledby={labelId} className="inline-flex rounded-lg bg-slate-100 p-0.5">
        {choices.map((c) => {
          const disabled = readOnly || (c.key !== undefined && !mine.has(c.key));
          return (
            <label
              key={c.scope}
              className={clsx(
                "relative rounded-md px-3 py-1 text-xs font-medium transition has-checked:bg-white has-checked:text-brand-700 has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-brand-600",
                disabled ? "cursor-not-allowed text-slate-400" : "cursor-pointer text-slate-600 hover:text-slate-900",
                readOnly && "has-checked:text-slate-900",
              )}
            >
              <input
                type="radio"
                name={scopeFieldName(row.base)}
                value={c.scope}
                defaultChecked={(value ?? "") === c.scope}
                disabled={disabled}
                className="sr-only"
              />
              {c.label}
            </label>
          );
        })}
      </div>
    </div>
  );
}
