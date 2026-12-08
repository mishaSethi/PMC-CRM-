"use client";

import clsx from "clsx";
import { Check } from "lucide-react";
import { useActionState, useState, useTransition } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { inputClass } from "@/components/ui/styles";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { addLeadNoteAction, moveLeadAction, updateLeadAction } from "@/modules/leads/actions";
import type { StageKey } from "@/modules/leads/service";
import { LostReasonDialog } from "./lost-reason-dialog";

const ORDER: { key: StageKey; label: string }[] = [
  { key: "new", label: "New" },
  { key: "attempted", label: "Attempted" },
  { key: "contacted", label: "Contacted" },
  { key: "follow_up", label: "Follow-up" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
];

/** Zoho-style stage bar on the lead page: click a stage to move the lead there. */
export function StageBar({ leadId, stage, canEdit }: { leadId: string; stage: StageKey; canEdit: boolean }) {
  const [pending, start] = useTransition();
  const [askLost, setAskLost] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = ORDER.findIndex((s) => s.key === stage);
  const go = (to: StageKey, reason?: string) =>
    start(async () => {
      setError(null);
      const r = await moveLeadAction(leadId, to, reason);
      if (r.error) setError(r.error);
    });
  return (
    <div>
      <ol className={clsx("flex overflow-x-auto rounded-xl ring-1 ring-inset ring-slate-200", pending && "opacity-60")}>
        {ORDER.map((s, i) => {
          const done = stage !== "lost" && i < current && s.key !== "lost";
          const active = s.key === stage;
          return (
            <li key={s.key} className="min-w-28 flex-1">
              <button
                type="button"
                disabled={!canEdit || pending || active}
                onClick={() => (s.key === "lost" ? setAskLost(true) : go(s.key))}
                className={clsx(
                  "flex w-full items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-medium transition first:rounded-l-xl",
                  i === ORDER.length - 1 && "rounded-r-xl",
                  active && (s.key === "won" ? "bg-emerald-600 text-white" : s.key === "lost" ? "bg-slate-600 text-white" : "bg-brand-600 text-white"),
                  !active && done && "bg-brand-50 text-brand-800",
                  !active && !done && "bg-white text-slate-600",
                  canEdit && !active && "hover:bg-slate-100",
                )}
                aria-current={active ? "step" : undefined}
              >
                {done && <Check className="size-3.5" aria-hidden />}
                {s.label}
              </button>
            </li>
          );
        })}
      </ol>
      {error && <p className="mt-2 text-sm text-rose-700">{error}</p>}
      {askLost && (
        <LostReasonDialog
          onCancel={() => setAskLost(false)}
          onConfirm={(reason) => {
            setAskLost(false);
            go("lost", reason);
          }}
        />
      )}
    </div>
  );
}

type Details = {
  name: string | null;
  dob: string | null;
  email: string | null;
  serviceInterest: string | null;
  locationInterest: string | null;
  followUpAt: string | null;
  ownerId: string | null;
};

/** Editable lead details. */
export function LeadDetailsForm({ leadId, d, owners, canEdit, canAssign }: { leadId: string; d: Details; owners: { id: string; name: string }[]; canEdit: boolean; canAssign: boolean }) {
  const [state, action] = useActionState(updateLeadAction.bind(null, leadId), INITIAL_FORM_STATE);
  const field = (label: string, name: keyof Details, type = "text") => (
    <label className="block">
      <span className="block text-xs font-medium text-slate-600">{label}</span>
      <input name={name} type={type} defaultValue={d[name] ?? ""} disabled={!canEdit} className={clsx(inputClass, "mt-1")} />
    </label>
  );
  return (
    <ActionForm action={action} className="space-y-3">
      {field("Name", "name")}
      <div className="grid grid-cols-2 gap-3">
        {field("Date of birth", "dob", "date")}
        {field("Follow-up date", "followUpAt", "date")}
      </div>
      {field("Email", "email", "email")}
      {field("Service interested in", "serviceInterest")}
      {field("Location", "locationInterest")}
      <label className="block">
        <span className="block text-xs font-medium text-slate-600">Owner</span>
        <select name="ownerId" defaultValue={d.ownerId ?? ""} disabled={!canEdit || !canAssign} className={clsx(inputClass, "mt-1")}>
          <option value="">Unassigned</option>
          {owners.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      {canEdit && (
        <div className="flex items-center gap-3 pt-1">
          <SubmitButton pendingText="Saving…">Save details</SubmitButton>
        </div>
      )}
      {(state.error || state.ok) && <FormMessage state={state} />}
    </ActionForm>
  );
}

export function NoteForm({ leadId }: { leadId: string }) {
  const [state, action] = useActionState(addLeadNoteAction.bind(null, leadId), INITIAL_FORM_STATE);
  const [key, setKey] = useState(0);
  return (
    <ActionForm
      key={key}
      action={(fd) => {
        action(fd);
        setKey((k) => k + 1);
      }}
      className="space-y-2"
    >
      <textarea name="note" rows={2} placeholder="Add a note (e.g. 'Left voicemail, will try again tomorrow')" className={inputClass} />
      <SubmitButton variant="secondary" pendingText="Adding…">
        Add note
      </SubmitButton>
      {state.error && <FormMessage state={state} />}
    </ActionForm>
  );
}
