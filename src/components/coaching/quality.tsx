import clsx from "clsx";
import { Check, Minus, X } from "lucide-react";
import type { QualityChecks } from "@/db/schema/coaching";
import { QUALITY_CHECKS, QUALITY_KEYS } from "@/modules/coaching/contract";

/**
 * Call quality: the clinic's five checks (pricing given proactively, booking
 * attempted, objection handled, alternative offered, professional tone),
 * judged by the AI from the transcript. Score = checks done ÷ checks that
 * applied on the call.
 */

export const QUALITY_HELP = `Quality score = checks done ÷ checks that applied on the call: ${QUALITY_KEYS.map((k) => QUALITY_CHECKS[k].label.toLowerCase()).join(", ")}.`;

export function qualityTone(score: number) {
  return score >= 80 ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : score >= 60 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-rose-50 text-rose-800 ring-rose-200";
}

export function QualityChip({ score, className, title }: { score: number | null | undefined; className?: string; title?: string }) {
  if (score === null || score === undefined) return null;
  return (
    <span className={clsx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset", qualityTone(score), className)} title={title ?? QUALITY_HELP}>
      {score}%
    </span>
  );
}

const RESULT = {
  yes: { icon: Check, text: "Yes", cls: "bg-emerald-100 text-emerald-700" },
  no: { icon: X, text: "No", cls: "bg-rose-100 text-rose-700" },
  na: { icon: Minus, text: "Not applicable", cls: "bg-slate-100 text-slate-500" },
} as const;

/** The five checks for one call, each with the AI's short reason. */
export function QualityChecklist({ checks }: { checks: QualityChecks }) {
  return (
    <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
      {QUALITY_KEYS.map((k) => {
        const c = checks[k];
        const r = RESULT[c?.result ?? "na"];
        const Icon = r.icon;
        return (
          <li key={k} className="flex items-start gap-2.5 px-2.5 py-1.5">
            <span className={clsx("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full", r.cls)} title={r.text}>
              <Icon className="size-3.5" aria-label={r.text} />
            </span>
            <div className="min-w-0">
              <p className={clsx("font-medium", c?.result === "na" ? "text-slate-500" : "text-slate-900")} title={QUALITY_CHECKS[k].question}>
                {QUALITY_CHECKS[k].label}
                <span className="ml-1.5 text-xs font-normal text-slate-500">{r.text}</span>
              </p>
              {c?.reason && <p className="text-xs text-slate-600">{c.reason}</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
