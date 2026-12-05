"use client";

import clsx from "clsx";
import { Check, Copy, RefreshCw } from "lucide-react";
import { useId, useState, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { inputClass } from "@/components/ui/styles";
import { generateTemporaryPassword } from "@/modules/access/temp-password";

/** Label, hint and error around one control, wired up for screen readers like <Field>. */
function FieldShell({
  id,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <div className="mt-1.5">{children}</div>
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-xs font-medium text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id: string, hint?: ReactNode, error?: string) =>
  [hint && !error ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;

export function SelectField({
  label,
  name,
  options,
  hint,
  error,
  className,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  name: string;
  options: { value: string; label: string; disabled?: boolean }[];
  hint?: ReactNode;
  error?: string;
}) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={className}>
      <select id={id} name={name} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} className={inputClass} {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export function TextareaField({
  label,
  name,
  hint,
  error,
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; name: string; hint?: ReactNode; error?: string }) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={className}>
      <textarea
        id={id}
        name={name}
        rows={2}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={inputClass}
        {...rest}
      />
    </FieldShell>
  );
}

/**
 * Password chosen by an administrator for someone else: shown in plain text so
 * it can be read out or copied, with buttons to generate a strong one and copy it.
 */
export function TemporaryPasswordField({
  label,
  name = "password",
  hint,
  error,
}: {
  label: string;
  name?: string;
  hint?: ReactNode;
  error?: string;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const [copied, setCopied] = useState(false);
  const small =
    "inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm ring-1 ring-inset ring-slate-300 transition hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600";

  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          name={name}
          type="text"
          autoComplete="off"
          spellCheck={false}
          required
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setCopied(false);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error)}
          className={clsx(inputClass, "min-w-0 flex-1 font-mono tracking-wide")}
        />
        <button
          type="button"
          className={small}
          onClick={() => {
            setValue(generateTemporaryPassword());
            setCopied(false);
          }}
        >
          <RefreshCw className="size-4" aria-hidden />
          Generate
        </button>
        <button
          type="button"
          className={small}
          disabled={!value}
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          }}
        >
          {copied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </FieldShell>
  );
}
