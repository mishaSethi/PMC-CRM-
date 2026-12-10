import clsx from "clsx";
import { Lightbulb, ThumbsUp, Target, UserRound } from "lucide-react";
import { PatientId } from "@/components/semble/patient-id";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { ukNumber } from "@/lib/phone";
import type { CoachingPatient } from "@/modules/coaching/service";
import type { CallCoachingNotes } from "@/db/schema/coaching";
import { MOMENT_TYPES, OUTCOMES, qualityScore } from "@/modules/coaching/contract";
import { QualityChecklist, QualityChip } from "./quality";
import { PhoneNumber } from "@/components/calls/click-to-call";

/**
 * Coaching notes for one call: what the staff member said, what they could
 * have said instead and why, missed booking / service opportunities, what went
 * well and tips. Quotes are the transcript's own words (checked before saving).
 */

export function ScoreChip({ score, className }: { score: number | null; className?: string }) {
  if (score === null) return null;
  const tone = score >= 8 ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : score >= 6 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-rose-50 text-rose-800 ring-rose-200";
  return (
    <span className={clsx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset", tone, className)} title="How well the call was handled, 1–10 (AI coaching)">
      {score}/10
    </span>
  );
}

export function OutcomeChip({ outcome }: { outcome: string }) {
  const label = OUTCOMES[outcome as keyof typeof OUTCOMES] ?? outcome;
  const tone =
    outcome === "booked"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : outcome === "interested_not_booked"
        ? "bg-amber-50 text-amber-800 ring-amber-200"
        : "bg-slate-50 text-slate-600 ring-slate-200";
  return <span className={clsx("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", tone)}>{label}</span>;
}


/** Who the call was with: Semble patient name and Patient ID (when the number matches), the name said on the call, and the number. */
export function CoachingPatientLine({ patient }: { patient: CoachingPatient }) {
  const s = patient.semble;
  const found = s?.status === "found" ? s.patients : [];
  return (
    <div className="flex flex-wrap items-start gap-x-5 gap-y-1.5 rounded-xl bg-slate-50 px-3 py-2 text-sm ring-1 ring-inset ring-slate-200">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Patient</p>
        {found.length > 0 ? (
          <ul className="space-y-0.5">
            {found.map((p) => (
              <li key={p.id}>
                <span className="inline-flex items-center gap-1 font-medium text-slate-900">
                  <UserRound className="size-3.5 text-slate-400" aria-hidden />
                  {p.name}
                </span>
                <span className="ml-5 flex flex-wrap items-center gap-x-3">
                  <PatientId id={p.id} label={false} />
                  <SembleProfileLink patientId={p.id} />
                </span>
              </li>
            ))}
          </ul>
        ) : patient.saidName ? (
          <p className="inline-flex items-center gap-1 font-medium text-slate-900">
            <UserRound className="size-3.5 text-slate-400" aria-hidden />
            {patient.saidName}
          </p>
        ) : (
          <p className="text-slate-400">Name not known</p>
        )}
        {found.length > 0 && patient.saidName && !found.some((p) => p.name.toLowerCase().includes(patient.saidName!.toLowerCase().split(" ")[0]!)) && (
          <p className="text-xs text-slate-500">Name said on the call: {patient.saidName}</p>
        )}
        {found.length === 0 && patient.saidName && <p className="text-xs text-slate-500">As said on the call{s?.status === "not_found" ? " · not found in Semble" : ""}</p>}
        {s?.status === "several" && <p className="text-xs text-amber-700">{s.count} Semble patients share this number</p>}
      </div>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Patient number</p>
        {patient.number ? (
          <p className="inline-flex items-center gap-1 font-medium tabular-nums text-slate-900" title={patient.number}>
            <PhoneNumber number={patient.number} label={ukNumber(patient.number)} className="font-medium" />
          </p>
        ) : (
          <p className="text-slate-400">Not known</p>
        )}
      </div>
    </div>
  );
}

export function CoachingNotes({ notes, patient }: { notes: CallCoachingNotes; patient?: CoachingPatient }) {
  if (!notes.coachable)
    return (
      <div className="space-y-3">
        {patient && <CoachingPatientLine patient={patient} />}
        <p className="text-sm text-slate-600">
          <span className="font-medium">Not coached:</span> {notes.notCoachableReason}
        </p>
      </div>
    );
  return (
    <div className="space-y-3 text-sm">
      {patient && <CoachingPatientLine patient={patient} />}
      <div className="flex flex-wrap items-center gap-2">
        <ScoreChip score={notes.score} />
        <OutcomeChip outcome={notes.outcome} />
        {notes.callerInterest && <span className="text-xs text-slate-600">Interested in: {notes.callerInterest}</span>}
      </div>
      <p className="text-slate-800">
        <span className="font-medium text-slate-500">What happened: </span>
        {notes.summary}
      </p>

      {notes.quality && (
        <div>
          <p className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Call quality <QualityChip score={qualityScore(notes.quality)} />
          </p>
          <QualityChecklist checks={notes.quality} />
        </div>
      )}

      {notes.moments.length > 0 && (
        <ul className="space-y-2">
          {notes.moments.map((m, i) => (
            <li key={i} className="rounded-lg border border-slate-200 p-2.5">
              <p className="mb-1.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">{MOMENT_TYPES[m.type]}</span>
                {m.callerSaid && (
                  <span>
                    Caller: <span className="italic">“{m.callerSaid}”</span>
                  </span>
                )}
              </p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                <p>
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Staff said</span>
                  {m.staffSaid ? <span className="italic text-slate-800">“{m.staffSaid}”</span> : <span className="text-xs text-slate-400">Nothing said here</span>}
                </p>
                <p>
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Could say</span>
                  <span className="text-slate-900">“{m.couldSay}”</span>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {(notes.missedOpportunity || notes.wentWell || notes.tip) && (
        <dl className="space-y-1">
          {notes.missedOpportunity && (
            <Line icon={Target} label="Missed" tone="text-amber-700">
              {notes.missedOpportunity.what} <span className="text-xs italic text-slate-500">(caller: “{notes.missedOpportunity.callerSaid}”)</span>
            </Line>
          )}
          {notes.wentWell && (
            <Line icon={ThumbsUp} label="Went well" tone="text-emerald-700">
              {notes.wentWell}
            </Line>
          )}
          {notes.tip && (
            <Line icon={Lightbulb} label="Tip" tone="text-brand-700">
              {notes.tip}
            </Line>
          )}
        </dl>
      )}
    </div>
  );
}

function Line({ icon: Icon, label, tone, children }: { icon: typeof Target; label: string; tone: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-1.5">
      <dt className={clsx("flex shrink-0 items-center gap-1 font-medium", tone)}>
        <Icon className="size-3.5" aria-hidden />
        {label}:
      </dt>
      <dd className="text-slate-800">{children}</dd>
    </div>
  );
}
