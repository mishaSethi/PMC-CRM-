import clsx from "clsx";
import { Check, Sparkles, X } from "lucide-react";
import { ScoreBadge } from "@/components/leads/score-badge";
import { ActionButton } from "@/components/ui/action-button";
import { formatDateTime } from "@/lib/format";
import { analyseCallAction } from "@/modules/analysis/actions";
import { BOOKING_OUTCOMES, BOOKING_STATUS, CALLER_TYPES, callBookingStatus, INTENTS, NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import type { CallAnalysisRow } from "@/modules/analysis/service";

/** The AI (Grok) analysis of a call, shown at the top of the call popup. */

const label = <T extends Record<string, string>>(map: T, k: string | null | undefined) => (k ? (map[k as keyof T] ?? k) : "—");
const NotSaid = () => <span className="text-slate-400">Not mentioned</span>;
const SENTIMENT: Record<string, string> ={ positive: "😊 Positive", neutral: "😐 Neutral", negative: "☹️ Negative" };

function Item({ label: l, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-slate-500">{l}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

export function CallAnalysisPanel({ callId, a, hasTranscript, booked, timeZone }: { callId: string; a: CallAnalysisRow | null; hasTranscript: boolean; booked: boolean; timeZone: string }) {
  if (!hasTranscript && !a) return null;
  const r = a?.status === "completed" ? a.result : null;
  return (
    <section className="rounded-xl bg-gradient-to-br from-brand-50/70 to-white p-4 ring-1 ring-inset ring-brand-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <Sparkles className="size-4 text-brand-600" aria-hidden />
          AI analysis
        </h3>
        {r && !booked && <ScoreBadge score={r.opportunity.score} summary={r.opportunity.summary} size="md" withLevel />}
      </div>

      {!r ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-slate-600">
            {a?.status === "failed" ? `The last attempt did not work (${a.lastError ?? "unknown error"}).` : "Not analysed yet. Transcribed calls are analysed automatically once Grok is approved in Settings → Grok."}
          </p>
          {hasTranscript && <ActionButton action={analyseCallAction.bind(null, callId)} label="Analyse call" pendingText="Analysing… (about 20 seconds)" />}
        </div>
      ) : (
        <div className="mt-3 space-y-4">
          <p className="text-sm text-slate-800">{r.summary}</p>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Item label="Booking status">
              {(() => {
                const s = callBookingStatus(r, booked);
                return s ? BOOKING_STATUS[s] : "—";
              })()}
              <span className="block text-xs text-slate-500">{booked ? "Confirmed in Semble" : label(BOOKING_OUTCOMES, r.bookingOutcome)}</span>
            </Item>
            <Item label="Wanted">{label(INTENTS, r.intent)}</Item>
            <Item label="Caller">{label(CALLER_TYPES, r.callerType)}</Item>
            <Item label="Service">{r.serviceRequested ?? "—"}</Item>
            <Item label="Location">{r.locationRequested ?? "—"}</Item>
            <Item label="Sentiment">
              Caller {SENTIMENT[r.sentiment.caller] ?? r.sentiment.caller}
              <span className="block text-xs text-slate-500">Staff {SENTIMENT[r.sentiment.staff] ?? r.sentiment.staff}</span>
            </Item>
          </dl>

          {!booked && r.notBookedReasons.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-500">Why it did not book</p>
              <ul className="mt-1 space-y-1">
                {r.notBookedReasons.map((x, i) => (
                  <li key={i} className="text-sm">
                    <span className={clsx("mr-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium", i === 0 ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-700")}>
                      {label(NOT_BOOKED_REASONS, x.category)}
                    </span>
                    <span className="text-slate-700">{x.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!booked && r.opportunity.score > 0 && (
            <div className="rounded-lg bg-white p-3 ring-1 ring-inset ring-slate-200">
              <p className="text-sm text-slate-800">
                <span className="font-medium">Opportunity:</span> {r.opportunity.summary}
              </p>
              <p className="mt-1 text-sm font-medium text-brand-800">Next step: {r.opportunity.recommendedAction}</p>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Item label="Follow-up">
              {r.followUp.promisedByStaff ? `Promised${r.followUp.due ? ` – ${r.followUp.due}` : ""}` : r.followUp.needed ? "Needed" : "Not needed"}
              {r.followUp.note && <span className="block text-xs text-slate-500">{r.followUp.note}</span>}
            </Item>
            <Item label="Call handling">
              {r.staffHandling.score}/10
              <span className="ml-2 inline-flex items-center gap-0.5 text-xs text-slate-600">
                {r.staffHandling.offeredBooking ? <Check className="size-3 text-emerald-600" aria-hidden /> : <X className="size-3 text-rose-600" aria-hidden />} offered booking
              </span>
              <span className="block text-xs text-slate-500">{r.staffHandling.notes}</span>
            </Item>
          </dl>

          <div className="rounded-lg bg-white p-3 ring-1 ring-inset ring-slate-200">
            <p className="text-xs font-medium text-slate-500">Patient details (only what was said on the call)</p>
            <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Item label="Full name">{r.patient.name ?? <NotSaid />}</Item>
              <Item label="Date of birth">{r.patient.dateOfBirth ? new Date(`${r.patient.dateOfBirth}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC" }) : <NotSaid />}</Item>
              <Item label="Caller">{r.patient.callerRelation ? `Not the patient – ${r.patient.callerRelation}` : "The patient (or not said)"}</Item>
              <Item label="Phone number given">{r.patient.phoneNumber ?? <NotSaid />}</Item>
              <Item label="Email">{r.patient.email ?? <NotSaid />}</Item>
              <Item label="Address / postcode">{r.patient.address ?? <NotSaid />}</Item>
            </dl>
            {(r.patient.otherDetails?.length ?? 0) > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {r.patient.otherDetails!.map((d, i) => (
                  <li key={i} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                    {d}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {r.competitorMentioned && <p className="text-sm text-slate-700">Competitor mentioned: {r.competitorMentioned}</p>}
          {r.keyQuotes.length > 0 && (
            <ul className="space-y-1 border-l-2 border-brand-200 pl-3">
              {r.keyQuotes.map((q, i) => (
                <li key={i} className="text-sm italic text-slate-600">
                  “{q}”
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              {a!.model} · {formatDateTime(a!.completedAt, timeZone)} · automatic – check against the recording before relying on it
            </span>
            <ActionButton action={analyseCallAction.bind(null, callId)} label="Analyse again" pendingText="Analysing…" variant="secondary" />
          </div>
        </div>
      )}
    </section>
  );
}
