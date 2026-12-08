"use client";

import { useState } from "react";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { NOT_BOOKED_REASONS } from "@/modules/analysis/contract";

/** Asks why a lead was lost (the same reasons the AI uses, so reports line up). */
export function LostReasonDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div role="dialog" aria-modal="true" aria-labelledby="lost-title" className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-slate-200">
        <h2 id="lost-title" className="text-base font-semibold text-slate-900">
          Why was this lead lost?
        </h2>
        <select autoFocus className={`${inputClass} mt-4`} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason">
          <option value="">Choose a reason…</option>
          {Object.entries(NOT_BOOKED_REASONS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={buttonClass("secondary")} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={buttonClass("danger")} disabled={!reason} onClick={() => onConfirm(reason)}>
            Mark as lost
          </button>
        </div>
      </div>
    </div>
  );
}
