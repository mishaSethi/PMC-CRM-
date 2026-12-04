"use client";

import clsx from "clsx";
import { useActionState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/form";
import { inputClass } from "@/components/ui/styles";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { linkXelionUserAction } from "@/modules/xelion-directory/actions";

/** Picks the CRM user a Xelion user's calls belong to. */
export function LinkXelionUserForm({
  xelionUserRef,
  xelionUserName,
  currentUserId,
  crmUsers,
}: {
  xelionUserRef: string;
  xelionUserName: string | null;
  currentUserId: string | null;
  crmUsers: { id: string; name: string; email: string }[];
}) {
  const [state, action] = useActionState(linkXelionUserAction, INITIAL_FORM_STATE);
  return (
    <ActionForm action={action} className="flex items-center gap-2">
      <input type="hidden" name="xelionUserRef" value={xelionUserRef} />
      <input type="hidden" name="xelionUserName" value={xelionUserName ?? ""} />
      <select name="userId" defaultValue={currentUserId ?? ""} aria-label={`CRM user for ${xelionUserName ?? xelionUserRef}`} className={clsx(inputClass, "w-48 py-1.5")}>
        <option value="">Not linked</option>
        {crmUsers.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
      <SubmitButton variant="secondary" pendingText="…" className="px-3 py-1.5">
        Save
      </SubmitButton>
      {state.error && <span className="text-xs text-rose-600">{state.error}</span>}
      {state.ok && <span className="text-xs text-emerald-700">{state.message}</span>}
    </ActionForm>
  );
}
