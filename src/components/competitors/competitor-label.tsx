import clsx from "clsx";
import { Hospital } from "lucide-react";
import Link from "next/link";
import { COMPETITOR_KINDS, type CompetitorKind } from "@/modules/competitors/contract";

/** Where a "Competitor Mentioned" label leads: that clinic in Keywords → Competitors, with this call's row highlighted. */
export function competitorHref(competitorId: string, mentionId?: string) {
  return `/keywords/competitors?competitor=${competitorId}${mentionId ? `&mention=${mentionId}#m-${mentionId}` : ""}`;
}

/**
 * The "Competitor Mentioned" label shown next to another clinic's name on a
 * call. A link to Keywords → Competitors for users who can open it.
 */
export function CompetitorLabel({
  competitorId,
  mentionId,
  name,
  kind,
  linked,
  size = "sm",
}: {
  competitorId: string;
  mentionId?: string;
  name: string;
  kind: CompetitorKind;
  linked: boolean;
  size?: "xs" | "sm";
}) {
  const title = `${name} – ${COMPETITOR_KINDS[kind] ?? "Other clinic"}${linked ? ". Open in Keywords → Competitors" : ""}`;
  const className = clsx(
    "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-100 font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 align-middle",
    size === "xs" ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-xs",
    linked && "transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700",
  );
  const body = (
    <>
      <Hospital className={size === "xs" ? "size-2.5" : "size-3"} aria-hidden />
      Competitor Mentioned
    </>
  );
  return linked ? (
    <Link href={competitorHref(competitorId, mentionId)} className={className} title={title} aria-label={`Competitor mentioned: ${name}. Open in Competitors`}>
      {body}
    </Link>
  ) : (
    <span className={className} title={title}>
      {body}
    </span>
  );
}
