"use client";

import clsx from "clsx";
import { AlertTriangle } from "lucide-react";
import { useActionState, useEffect, useId, useRef, type ReactNode } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { buttonClass, type ButtonVariant } from "@/components/ui/styles";
import { INITIAL_FORM_STATE, type FormState } from "@/lib/form-state";

/**
 * A button that asks first, in the CRM's own window (never window.confirm),
 * then runs a Server Action with the given hidden fields. Used for every
 * delete, removal and deactivation in Settings.
 */
export function ConfirmAction({
  action,
  fields,
  label,
  title,
  message,
  confirmLabel,
  pendingText = "Working…",
  variant = "danger",
  className,
  icon,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  fields: Record<string, string>;
  label: ReactNode;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  pendingText?: string;
  variant?: ButtonVariant;
  className?: string;
  icon?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [state, dispatch] = useActionState(action, INITIAL_FORM_STATE);

  useEffect(() => {
    if (state.ok) ref.current?.close();
  }, [state]);

  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={clsx(buttonClass(variant), className)}>
        {icon}
        {label}
      </button>
      {state.ok && state.message && (
        <div className="mt-3">
          <FormMessage state={state} />
        </div>
      )}
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-0 text-left shadow-xl ring-1 ring-slate-900/10 backdrop:bg-slate-950/40 dark:backdrop:bg-black/60"
      >
        <ActionForm action={dispatch}>
          {Object.entries(fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <div className="flex gap-4 px-6 pt-6">
            <span
              className={clsx(
                "flex size-10 shrink-0 items-center justify-center rounded-full",
                variant === "danger" ? "bg-rose-50 text-rose-600" : "bg-brand-50 text-brand-700",
              )}
            >
              <AlertTriangle className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold text-slate-900">
                {title}
              </h2>
              <div className="mt-1.5 text-sm leading-6 text-slate-600">{message}</div>
            </div>
          </div>
          {state.error && (
            <div className="px-6 pt-4">
              <FormMessage state={state} />
            </div>
          )}
          <div className="mt-6 flex justify-end gap-3 rounded-b-2xl border-t border-slate-100 bg-slate-50/60 px-6 py-3">
            <button type="button" onClick={() => ref.current?.close()} className={buttonClass("secondary")}>
              Cancel
            </button>
            <SubmitButton variant={variant === "danger" ? "danger" : "primary"} pendingText={pendingText}>
              {confirmLabel}
            </SubmitButton>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}
