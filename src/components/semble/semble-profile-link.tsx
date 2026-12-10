import clsx from "clsx";
import { ExternalLink } from "lucide-react";
import { sembleProfileLink } from "@/lib/semble-link";

/**
 * "View Semble Profile": opens this patient's own profile in Semble (new tab),
 * identified by their Semble Patient ID. When no patient is matched, or the
 * Semble profile address has not been set up, says so instead of linking.
 */
export function SembleProfileLink({
  patientId,
  className,
  noPatientText = "No Semble patient matched",
  button = false,
}: {
  patientId: string | null | undefined;
  className?: string;
  noPatientText?: string;
  /** A small outlined button (patient popup) instead of a text link. */
  button?: boolean;
}) {
  const link = sembleProfileLink(patientId);
  if (link.status === "ok")
    return (
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        title="Open this patient's profile in Semble (new tab)"
        className={clsx(
          "inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-brand-700",
          button ? "rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 shadow-sm transition hover:bg-brand-100" : "hover:text-brand-800 hover:underline",
          className,
        )}
      >
        <ExternalLink className="size-3" aria-hidden />
        {button ? "View profile in Semble" : "View Semble Profile"}
      </a>
    );
  return (
    <span
      className={clsx("inline-flex whitespace-nowrap text-xs text-slate-400", className)}
      title={
        link.status === "no_patient"
          ? "No Semble Patient ID is linked to this number, so there is no profile to open."
          : "The Semble profile address has not been set up yet (SEMBLE_PATIENT_URL), so no link is made."
      }
    >
      {link.status === "no_patient" ? noPatientText : "Semble profile link not set up"}
    </span>
  );
}
