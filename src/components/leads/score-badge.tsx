import clsx from "clsx";
import { scoreLevel } from "@/modules/analysis/contract";

/** AI opportunity score (0–100) as a small coloured pill; the AI's one-line reason shows on hover. */
// The same names as the Missed Opportunities filters (OPPORTUNITY_LEVELS).
const LEVEL = { high: "Priority", medium: "Medium", low: "Low" } as const;

/** withLevel: shows "82/100 · Priority" instead of just the number (no hover needed). */
export function ScoreBadge({ score, summary, size = "sm", withLevel = false }: { score: number | null; summary?: string | null; size?: "sm" | "md"; withLevel?: boolean }) {
  const level = scoreLevel(score);
  if (level === null) return null;
  return (
    <span
      title={summary ? `Opportunity ${score}/100 – ${summary}` : `Opportunity ${score}/100`}
      className={clsx(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-semibold tabular-nums ring-1 ring-inset",
        size === "sm" ? "px-1.5 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs",
        level === "high" && "bg-rose-50 text-rose-700 ring-rose-200",
        level === "medium" && "bg-amber-50 text-amber-800 ring-amber-200",
        level === "low" && "bg-slate-50 text-slate-600 ring-slate-200",
      )}
    >
      {withLevel ? (
        <>
          {score}
          <span className="font-normal opacity-70">/100</span>
          <span className="mx-1 opacity-40" aria-hidden>
            ·
          </span>
          {LEVEL[level]}
        </>
      ) : (
        score
      )}
    </span>
  );
}
