"use client";

import clsx from "clsx";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

/**
 * Semble's unique Patient ID (the `id` Semble gives every patient), shown in
 * small monospace text with a copy button. The same ID links a patient to
 * their bookings, leads and calls in the CRM.
 */
export function PatientId({ id, className, label = true }: { id: string; className?: string; label?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard not available (e.g. not https): the ID can still be selected by hand.
    }
  };
  return (
    <span className={clsx("inline-flex max-w-full items-center gap-1 text-xs text-slate-500", className)}>
      {label && <span className="shrink-0">Patient ID</span>}
      <span className="truncate select-all font-mono text-slate-600" title={id}>
        {id}
      </span>
      <button
        type="button"
        onClick={copy}
        className="shrink-0 rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-brand-600"
        aria-label={copied ? "Patient ID copied" : "Copy Patient ID"}
        title={copied ? "Copied" : "Copy Patient ID"}
      >
        {copied ? <Check className="size-3 text-emerald-600" aria-hidden /> : <Copy className="size-3" aria-hidden />}
      </button>
    </span>
  );
}
