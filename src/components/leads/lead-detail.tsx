import clsx from "clsx";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, CalendarCheck, FileText, PhoneMissed, Sparkles } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { CallDialog } from "@/components/calls/call-dialog";
import { LeadDetailsForm, NoteForm, StageBar } from "@/components/leads/lead-controls";
import { ScoreBadge } from "@/components/leads/score-badge";
import { DialogLoading } from "@/components/semble/patient-dialog";
import { PatientId } from "@/components/semble/patient-id";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { resolveScope } from "@/lib/rbac/permissions";
import { BOOKING_OUTCOMES, NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import { getLeadForUser, leadActivityLog, leadCallHistory, listAssignableUsers, stageLabel, type StageKey } from "@/modules/leads/service";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { PhoneNumber } from "@/components/calls/click-to-call";

const SOURCE: Record<string, string> = { semble: "✓ Confirmed in Semble", ai: "From the AI call analysis", xelion: "From the phone system", manual: "Edited by staff" };
const OUTCOME: Record<string, string> = { answered: "Answered", missed: "Missed", voicemail: "Voicemail", outbound: "No answer", unknown: "Unknown" };

const mins = (a: Date, b: Date) => {
  const m = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000);
  return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
};

function Panel({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One lead (opened at /leads?lead=<id>): stage bar, details, AI opportunity, every call with the number, notes and history. */
export async function LeadDetail({ id, openCall, user, tz }: { id: string; openCall?: string; user: CurrentUser; tz: string }) {
  const lead = await getLeadForUser(user, id);
  if (!lead) notFound();
  const [history, activity, owners] = await Promise.all([leadCallHistory(user, lead.phoneTail), leadActivityLog(lead.id), listAssignableUsers()]);
  const canEdit = resolveScope(user.permissions, "leads.update") !== null;
  const at = (d: Date | null) => formatDateTime(d, tz);
  const missed = history.filter((c) => c.direction === "inbound" && (c.outcome === "missed" || c.outcome === "voicemail"));
  const unanswered = lead.stage === "won" ? 0 : missed.filter((c) => !c.next_at).length;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/leads" className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-brand-700">
          <ArrowLeft className="size-4" aria-hidden /> Leads
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{lead.name ?? lead.phone}</h1>
            <p className="mt-1 text-sm text-slate-600">
              <PhoneNumber number={lead.phone} label={lead.phone} />
              {lead.detailsSource && <span className="ml-2 text-xs text-slate-500">· {SOURCE[lead.detailsSource] ?? lead.detailsSource}</span>}
            </p>
            {lead.patientSembleId && can(user, "semble.read") && (
              <p className="mt-1 flex flex-wrap items-center gap-2">
                <PatientId id={lead.patientSembleId} />
                <Link href={`/semble/patients?view=${lead.patientSembleId}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                  Open patient →
                </Link>
                <SembleProfileLink patientId={lead.patientSembleId} />
              </p>
            )}
            {!lead.patientSembleId && can(user, "semble.read") && (
              <p className="mt-1">
                <SembleProfileLink patientId={null} />
              </p>
            )}
            <p className="mt-1 text-xs text-slate-500">
              Lead since {at(lead.createdAt)} · {lead.source === "missed_call" ? "from a missed call" : lead.source === "answered_call" ? "added from a call" : "added by hand"} · {lead.missedCount} missed call
              {lead.missedCount === 1 ? "" : "s"}
            </p>
          </div>
          <div className="text-right">
            <ScoreBadge score={lead.stage === "won" ? null : lead.opportunityScore} summary={lead.aiSummary} size="md" />
          </div>
        </div>
      </div>

      <StageBar leadId={lead.id} stage={lead.stage as StageKey} canEdit={canEdit} />

      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="space-y-6">
          {(lead.stage === "won" || lead.stage === "lost" || lead.aiSummary) && (
            <Panel title={lead.stage === "won" ? "Booked" : lead.stage === "lost" ? "Lost" : "AI opportunity"}>
              {lead.stage === "won" ? (
                <div className="space-y-1 text-sm">
                  <p className="flex items-center gap-1.5 font-medium text-emerald-800">
                    <CalendarCheck className="size-4" aria-hidden /> {lead.bookedService ?? "Booking in Semble"}
                  </p>
                  {lead.bookedLocation && <p className="text-slate-700">Location: {lead.bookedLocation}</p>}
                  {lead.bookedFor && <p className="text-slate-700">Appointment: {at(lead.bookedFor)}</p>}
                  {lead.patientSembleId && can(user, "semble.read") && (
                    <Link href={`/semble/patients?view=${lead.patientSembleId}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                      Open patient in CRM →
                    </Link>
                  )}
                </div>
              ) : lead.stage === "lost" ? (
                <p className="text-sm text-slate-700">{NOT_BOOKED_REASONS[lead.lostReason as keyof typeof NOT_BOOKED_REASONS] ?? lead.lostReason ?? "No reason given"}</p>
              ) : null}
              {lead.aiSummary && lead.stage !== "won" && (
                <div className={clsx("text-sm", lead.stage === "lost" && "mt-3")}>
                  <p className="flex gap-1.5 text-slate-800">
                    <Sparkles className="mt-0.5 size-4 shrink-0 text-brand-500" aria-hidden />
                    {lead.aiSummary}
                  </p>
                  {lead.nextAction && <p className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-xs font-medium text-brand-800">Next step: {lead.nextAction}</p>}
                </div>
              )}
            </Panel>
          )}

          <Panel title="Lead details">
            <LeadDetailsForm
              leadId={lead.id}
              canEdit={canEdit}
              canAssign={can(user, "leads.assign")}
              owners={owners}
              d={{ name: lead.name, dob: lead.dob, email: lead.email, serviceInterest: lead.serviceInterest, locationInterest: lead.locationInterest, followUpAt: lead.followUpAt, ownerId: lead.ownerId }}
            />
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel
            title={`Calls with this number (${history.length})`}
            action={
              missed.length > 0 && (
                <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", unanswered ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>
                  {unanswered ? `${unanswered} missed call${unanswered === 1 ? "" : "s"} not followed up` : "Every missed call followed up"}
                </span>
              )
            }
          >
            <ol className="divide-y divide-slate-100">
              {history.map((c) => {
                const isMissed = c.direction === "inbound" && (c.outcome === "missed" || c.outcome === "voicemail");
                return (
                  <li key={c.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      {c.direction === "inbound" ? (
                        isMissed ? (
                          <PhoneMissed className="size-4 text-rose-500" aria-label="Missed incoming call" />
                        ) : (
                          <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" />
                        )
                      ) : (
                        <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />
                      )}
                      <span className="tabular-nums text-slate-700">{at(c.started_at)}</span>
                      <span className={clsx("font-medium", isMissed ? "text-rose-700" : c.outcome === "answered" ? "text-emerald-700" : "text-slate-600")}>
                        {c.direction === "outbound" ? (c.outcome === "answered" ? "Call-back answered" : "Call-back, no answer") : OUTCOME[c.outcome] ?? c.outcome}
                      </span>
                      {c.duration_sec ? <span className="text-xs text-slate-500">{Math.floor(c.duration_sec / 60)}m {String(c.duration_sec % 60).padStart(2, "0")}s</span> : null}
                      {c.xelion_user_name && <span className="text-xs text-slate-500">· {c.xelion_user_name}</span>}
                      {c.phone_line_name && <span className="text-xs text-slate-500">· {c.phone_line_name}</span>}
                      {c.booked && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                          <CalendarCheck className="size-3" aria-hidden /> Booking followed
                        </span>
                      )}
                      <Link
                        href={`/leads?lead=${lead.id}&call=${c.id}`}
                        scroll={false}
                        className="ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-100"
                      >
                        <FileText className="size-3" aria-hidden />
                        {c.transcript_status === "completed" ? "Transcript" : "Details"}
                      </Link>
                    </div>
                    {isMissed && (
                      <p className={clsx("mt-1 pl-7 text-xs", c.next_at || lead.stage === "won" ? "text-slate-600" : "text-rose-700")}>
                        {c.next_at
                          ? c.next_direction === "outbound"
                            ? `Called back ${mins(c.started_at, c.next_at)} later${c.next_user ? ` by ${c.next_user}` : ""} – ${c.next_outcome === "answered" ? "reached" : "no answer"}`
                            : `Caller rang again ${mins(c.started_at, c.next_at)} later and was answered${c.next_user ? ` by ${c.next_user}` : ""}`
                          : lead.stage === "won"
                            ? "No call-back – the caller booked in Semble afterwards"
                            : "Not called back yet"}
                      </p>
                    )}
                    {c.ai_summary && (
                      <div className="mt-1.5 flex items-start gap-2 pl-7 text-xs text-slate-700">
                        <ScoreBadge score={c.booked ? null : c.opportunity_score} summary={c.ai_summary} />
                        <span>
                          {c.ai_summary}
                          {c.booking_outcome && <span className="text-slate-500"> · {BOOKING_OUTCOMES[c.booking_outcome as keyof typeof BOOKING_OUTCOMES] ?? c.booking_outcome}</span>}
                          {c.primary_reason && !c.booked && <span className="text-slate-500"> · {NOT_BOOKED_REASONS[c.primary_reason as keyof typeof NOT_BOOKED_REASONS] ?? c.primary_reason}</span>}
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </Panel>

          <Panel title="Notes & history">
            {canEdit && <NoteForm leadId={lead.id} />}
            <ol className="mt-4 space-y-3">
              {activity.map((a) => (
                <li key={a.id} className="flex gap-3 text-sm">
                  <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", a.kind === "note" ? "bg-brand-500" : a.kind === "booking" ? "bg-emerald-500" : a.kind === "stage" ? "bg-violet-500" : "bg-slate-300")} aria-hidden />
                  <div className="min-w-0">
                    <p className={clsx(a.kind === "note" ? "whitespace-pre-wrap text-slate-900" : "text-slate-700")}>{a.text}</p>
                    <p className="text-xs text-slate-500">
                      {at(a.createdAt)} · {a.userName ?? "Automatic"}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>

      {openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallDialog callId={openCall} user={user} timeZone={tz} closeHref={`/leads?lead=${lead.id}`} />
        </Suspense>
      )}
      <p className="sr-only">Current stage: {stageLabel(lead.stage)}</p>
    </div>
  );
}
