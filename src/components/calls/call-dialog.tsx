import clsx from "clsx";
import { ScrollIntoView } from "@/components/ui/scroll-into-view";
import { ArrowDownLeft, ArrowUpRight, FileText, MapPin } from "lucide-react";
import { DialogShell } from "@/components/semble/dialog-shell";
import { callWait } from "@/lib/call-wait";
import { WaitBreakdown } from "./wait-breakdown";
import { WaitTime } from "./wait-time";
import { waitBenchmarks } from "@/modules/calls/waiting";
import type { CurrentUser } from "@/lib/auth/dal";
import { formatDateTime, formatGbp } from "@/lib/format";
import { callbackThreads } from "@/modules/calls/callbacks";
import { callsScope, getCallDetailForUser, OUTCOMES } from "@/modules/calls/service";
import { redact, SENSITIVE_ENTITY_TYPES, sensitiveTexts } from "@/modules/transcripts/redact";
import { getTranscript, type CallTranscript } from "@/modules/transcripts/service";
import { ActionButton } from "@/components/ui/action-button";
import { resolveScope } from "@/lib/rbac/permissions";
import { getAnalysis } from "@/modules/analysis/service";
import { createLeadFromCallAction } from "@/modules/leads/actions";
import { leadForNumber } from "@/modules/leads/service";
import { CompetitorLabel } from "@/components/competitors/competitor-label";
import { can } from "@/lib/auth/dal";
import { scanCallCompetitorsAction } from "@/modules/competitors/actions";
import { COMPETITOR_KINDS, SAID_BY } from "@/modules/competitors/contract";
import { getCallCompetitors, type CallCompetitor } from "@/modules/competitors/service";
import { BookingComparison } from "@/components/appointments/booking-comparison";
import { checkCallAppointmentsAction } from "@/modules/appointments/actions";
import { getCallBookingComparison, type CallComparison } from "@/modules/appointments/service";
import { CallAnalysisPanel } from "./call-analysis-panel";
import { CoachingNotes } from "@/components/coaching/coaching-notes";
import { coachCallAction } from "@/modules/coaching/actions";
import { getCallCoaching } from "@/modules/coaching/service";
import Link from "next/link";
import { CallbackBadge, CallbackDetails } from "./callback-log";
import { RecordingPlayer } from "./recording-player";
import { TranscribeButton } from "./transcribe-button";
import { PhoneNumber } from "./click-to-call";
import { getCallBookingFields } from "@/modules/calls/booking-fields";
import { BookingSourceBadge } from "@/components/semble/booking-source-badge";
import { CallBookingDetails } from "./call-booking-details";

/** Call details popup (?call=<id>): the call, its recording and its transcript. */

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const ROLE = { staff: "Staff", caller: "Caller", unknown: "Speaker" } as const;

/** Details AssemblyAI found in the conversation, in the order they are shown. */
const ENTITY_LABEL: Record<string, string> = {
  person_name: "Names",
  date_of_birth: "Date of birth",
  person_age: "Age",
  phone_number: "Phone numbers",
  email_address: "Email addresses",
  healthcare_number: "Healthcare number",
  passport_number: "Passport number",
  vehicle_id: "Vehicle",
  location: "Places",
  organization_medical_facility: "Medical facilities",
  organization: "Organisations",
  medical_condition: "Conditions",
  injury: "Injuries",
  medical_process: "Procedures & tests",
  drug: "Medicines",
  date: "Dates",
  time: "Times",
  money_amount: "Amounts",
  occupation: "Occupation",
  language: "Language",
};

function Entities({ t }: { t: CallTranscript }) {
  const turns = t.turns ?? [];
  const roleAt = (ms: number) => turns.find((u) => u.start <= ms && ms <= u.end)?.role ?? "unknown";
  const groups = new Map<string, Map<string, { text: string; roles: Set<string> }>>();
  let hidden = 0;
  for (const e of t.entities ?? []) {
    if (SENSITIVE_ENTITY_TYPES.has(e.type)) {
      hidden++;
      continue;
    }
    if (!ENTITY_LABEL[e.type]) continue;
    const g = groups.get(e.type) ?? new Map();
    const key = e.text.toLowerCase().replace(/[^a-z0-9@]/g, "");
    const item = g.get(key) ?? { text: e.text, roles: new Set<string>() };
    item.roles.add(roleAt(e.start));
    g.set(key, item);
    groups.set(e.type, g);
  }
  const ordered = Object.keys(ENTITY_LABEL).filter((k) => groups.has(k));
  if (!ordered.length && !hidden) return null;
  return (
    <section>
      <h3 className="text-sm font-semibold text-slate-900">Details mentioned in the call</h3>
      <p className="mt-0.5 text-xs text-slate-500">Picked out automatically from the transcript – check against the recording before relying on them. Names said by staff are often the staff member&apos;s own.</p>
      <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {ordered.map((type) => (
          <div key={type}>
            <dt className="text-xs font-medium text-slate-500">{ENTITY_LABEL[type]}</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {[...groups.get(type)!.values()].map((v) => (
                <span key={v.text} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-800">
                  {v.text}
                  <span className="text-[10px] uppercase tracking-wide text-slate-400">{[...v.roles].map((r) => ROLE[r as keyof typeof ROLE]).join("/")}</span>
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      {hidden > 0 && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-inset ring-amber-200">
          Payment or security details were said in this call. They are not shown and are blanked out in the transcript.
        </p>
      )}
    </section>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Marks other clinics' names in a transcript line; the "Competitor Mentioned" label follows the first time each is named. */
function withMentions(text: string, mentions: CallCompetitor[], labelled: Set<string>, linked: boolean): React.ReactNode {
  if (!mentions.length) return text;
  const terms = [...mentions].sort((a, b) => b.mentionedAs.length - a.mentionedAs.length);
  const re = new RegExp(`(${terms.map((m) => escapeRegExp(m.mentionedAs)).join("|")})`, "gi");
  return text.split(re).map((part, i) => {
    const m = i % 2 === 1 ? terms.find((x) => x.mentionedAs.toLowerCase() === part.toLowerCase()) : undefined;
    if (!m) return part;
    const first = !labelled.has(m.mentionId);
    labelled.add(m.mentionId);
    return (
      <span key={i}>
        <mark className="rounded bg-amber-100 px-0.5 font-medium text-amber-900">{part}</mark>
        {first && (
          <>
            {" "}
            <CompetitorLabel competitorId={m.competitorId} mentionId={m.mentionId} name={m.name} kind={m.kind} linked={linked} size="xs" />
          </>
        )}
      </span>
    );
  });
}

/** Appointment said on the call vs the Semble booking (see modules/appointments). */
function BookingCheckSection({ callId, data, timeZone }: { callId: string; data: CallComparison | null; timeZone: string }) {
  const checked = data?.checkStatus === "completed";
  return (
    <section id="booking-check" className="scroll-mt-4 rounded-2xl border border-slate-200 p-4">
      <ScrollIntoView id="booking-check" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Appointment: call vs Semble</h3>
          <p className="text-xs text-slate-500">What was said on the call about an appointment, next to the booking recorded in Semble.</p>
        </div>
        {checked && <ActionButton action={checkCallAppointmentsAction.bind(null, callId)} label="Check again" pendingText="Checking…" variant="secondary" />}
      </div>
      {!checked ? (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-slate-600">
            {data?.checkStatus === "failed" ? "The last check did not work. " : "Not checked yet. "}
            Calls where an appointment is discussed are checked automatically by Grok while AI analysis is switched on.
          </p>
          <ActionButton action={checkCallAppointmentsAction.bind(null, callId)} label="Check booking details" pendingText="Checking…" variant="secondary" />
        </div>
      ) : data!.comparisons.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">No specific appointment (day, time or service) was discussed on this call.</p>
      ) : (
        <div className="mt-3 space-y-6">
          {data!.comparisons.map((c, i) => (
            <div key={i} className={clsx(i > 0 && "border-t border-slate-200 pt-5")}>
              {data!.comparisons.length > 1 && <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Appointment {i + 1} of {data!.comparisons.length}</p>}
              <BookingComparison c={c} timeZone={timeZone} />
            </div>
          ))}
          {data!.patients.length === 0 && (
            <p className="text-xs text-slate-500">No Semble patient could be linked to this call (no Patient ID, and the caller&apos;s number is not on a Semble patient), so no booking could be looked up.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** Staff coaching for this call (Staff → Coaching): what was said, what could have been said, missed opportunities. */
function CoachingSection({ callId, data }: { callId: string; data: NonNullable<Awaited<ReturnType<typeof getCallCoaching>>> }) {
  const done = data.status === "completed" && data.notes;
  return (
    <section id="coaching" className="scroll-mt-4 rounded-2xl border border-slate-200 p-4">
      <ScrollIntoView id="coaching" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Staff coaching</h3>
          <p className="text-xs text-slate-500">
            AI coaching for {data.staffName ?? "the staff member"} from this call&apos;s transcript.{" "}
            {data.staffRef && (
              <Link href={`/staff/coaching?staff=${encodeURIComponent(data.staffRef)}`} className="font-medium text-brand-700 hover:underline">
                All their coaching →
              </Link>
            )}
          </p>
        </div>
        {done && <ActionButton action={coachCallAction.bind(null, callId)} label="Coach again" pendingText="Coaching…" variant="secondary" />}
      </div>
      {done ? (
        <div className="mt-3">
          <CoachingNotes notes={data.notes!} patient={data.patient} />
        </div>
      ) : (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-slate-600">
            {data.status === "failed" ? "The last attempt did not work. " : "Not coached yet. "}
            Answered calls are coached automatically by Grok while AI analysis is switched on.
          </p>
          <ActionButton action={coachCallAction.bind(null, callId)} label="Coach this call" pendingText="Coaching…" variant="secondary" />
        </div>
      )}
    </section>
  );
}

/** Other clinics named on the call (Keywords → Competitors), found by Grok from the transcript. */
function CompetitorsSection({ callId, data, linked }: { callId: string; data: { checked: boolean; failed: boolean; mentions: CallCompetitor[] }; linked: boolean }) {
  return (
    <section className="rounded-2xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-900">Other clinics mentioned</h3>
        {data.checked ? (
          <ActionButton action={scanCallCompetitorsAction.bind(null, callId)} label="Check again" pendingText="Checking…" variant="secondary" />
        ) : null}
      </div>
      {!data.checked ? (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-slate-600">
            {data.failed ? "The last check did not work. " : "Not checked yet. "}
            New calls are checked automatically by Grok once AI analysis is switched on.
          </p>
          <ActionButton action={scanCallCompetitorsAction.bind(null, callId)} label="Check for competitors" pendingText="Checking…" variant="secondary" />
        </div>
      ) : data.mentions.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">No other clinic was named on this call.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {data.mentions.map((m) => (
            <li key={m.mentionId} className="text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">{m.name}</span>
                <CompetitorLabel competitorId={m.competitorId} mentionId={m.mentionId} name={m.name} kind={m.kind} linked={linked} />
                {m.kind !== "competitor" && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{COMPETITOR_KINDS[m.kind]}</span>}
                {m.saidBy && <span className="text-xs text-slate-500">said by {SAID_BY[m.saidBy as keyof typeof SAID_BY]?.toLowerCase() ?? m.saidBy}</span>}
              </p>
              {m.context && <p className="mt-0.5 text-slate-700">{m.context}</p>}
              {m.quote && <p className="mt-0.5 text-xs italic text-slate-500">“{m.quote}”</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Transcript({ t, timeZone, mentions = [], linked = false }: { t: CallTranscript; timeZone: string; mentions?: CallCompetitor[]; linked?: boolean }) {
  const labelled = new Set<string>();
  const secrets = sensitiveTexts(t.entities);
  const turns = (t.turns ?? []).map((u) => ({ ...u, text: redact(u.text, secrets) }));
  // Sentences AssemblyAI marked as negative, so the reader can spot difficult moments.
  const negative = new Set((t.sentences ?? []).filter((s) => s.sentiment === "NEGATIVE" && s.confidence >= 0.6).map((s) => s.start));
  const hasNegative = (start: number, end: number) => [...negative].some((s) => s >= start && s < end);
  return (
    <div>
      <p className="text-xs text-slate-500">
        Transcribed {formatDateTime(t.completedAt, timeZone)}
        {t.source === "manual" ? " (on request)" : ""} · accuracy {t.confidence ? `${(t.confidence * 100).toFixed(0)}%` : "—"} ·{" "}
        {t.speakerMode === "channels" ? "staff and caller recorded separately" : "speakers told apart by voice"}
      </p>
      {turns.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No speech was found in the recording.</p>
      ) : (
        <ol className="mt-3 max-h-[28rem] space-y-2 overflow-y-auto pr-1">
          {turns.map((u, i) => (
            <li key={i} className={clsx("flex gap-3", u.role === "staff" && "flex-row-reverse")}>
              <div
                className={clsx(
                  "max-w-[85%] rounded-2xl px-3.5 py-2 text-sm",
                  u.role === "staff" ? "bg-brand-50 text-slate-900 ring-1 ring-inset ring-brand-100" : "bg-slate-100 text-slate-900",
                  hasNegative(u.start, u.end) && "ring-2 ring-inset ring-rose-300",
                )}
              >
                <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {ROLE[u.role]}
                  {u.role === "unknown" ? ` ${u.speaker}` : ""} · {clock(u.start)}
                </p>
                {withMentions(u.text, mentions, labelled, linked)}
              </div>
            </li>
          ))}
        </ol>
      )}
      {negative.size > 0 && <p className="mt-2 text-xs text-slate-500">Lines with a red outline sound negative (automatic guess from the words used).</p>}
    </div>
  );
}

export async function CallDialog({ callId, user, timeZone, closeHref }: { callId: string; user: CurrentUser; timeZone: string; closeHref: string }) {
  const call = await getCallDetailForUser(user, callId);
  if (!call) {
    return (
      <DialogShell title="Call" closeHref={closeHref}>
        <p className="p-8 text-sm text-slate-600">This call was not found, or you do not have access to it.</p>
      </DialogShell>
    );
  }
  const inbound = call.direction === "inbound";
  const waitKind = callWait(call).kind;
  // The usual wait at this location (last 30 days), to compare this call's wait with.
  const waitScope = callsScope(user);
  const benchmarks = inbound && waitKind !== "none" && call.phoneLineName && waitScope ? await waitBenchmarks(user, waitScope, timeZone) : null;
  const customerNumber = inbound ? call.fromNumber : call.toNumber;
  const canLeads = resolveScope(user.permissions, "leads.read") !== null;
  const [t, analysis, lead, competitorsFound, bookingCheck, coaching, bookingFields] = await Promise.all([
    getTranscript(call.id),
    getAnalysis(call.id),
    canLeads ? leadForNumber(customerNumber) : null,
    getCallCompetitors(call.id),
    // Appointment said on the call vs the Semble booking (users who may see Semble data).
    getCallBookingComparison(user, call.id, timeZone),
    getCallCoaching(user, call.id),
    // Booking Source and Appointment Price of the Semble booking linked to the call.
    getCallBookingFields(user, call.id),
  ]);
  // The "Competitor Mentioned" label links to Keywords → Competitors for users who can open it.
  const competitorLinks = can(user, "keywords.read");
  // Missed incoming call: the callbacks and later calls from the same number.
  const thread = inbound && call.outcome === "missed" ? (await callbackThreads([call.id])).get(call.id) : undefined;
  const caller = inbound ? (call.fromName ?? call.fromNumber) : (call.toName ?? call.toNumber);

  return (
    <DialogShell title="Call details" closeHref={closeHref}>
      <div className="space-y-6 p-6 sm:p-8">
        <header className="pr-10">
          <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-slate-500">
            {inbound ? <ArrowDownLeft className="size-4 text-brand-600" aria-hidden /> : <ArrowUpRight className="size-4 text-sky-600" aria-hidden />}
            {inbound ? "Incoming call" : "Outgoing call"} · {OUTCOMES[call.outcome]}
          </p>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">{caller ?? "Unknown number"}</h2>
          <p className="text-sm text-slate-600">{formatDateTime(call.startedAt, timeZone)}</p>
        </header>

        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Info label="From">{inbound ? <PhoneNumber number={call.fromNumber} label={call.fromNumber ?? "—"} /> : (call.fromNumber ?? "—")}</Info>
          <Info label="To">{inbound ? (call.toNumber ?? "—") : <PhoneNumber number={call.toNumber} label={call.toNumber ?? "—"} />}</Info>
          {inbound && (
            <Info label="Waiting time">
              <WaitTime wait={callWait(call)} long />
            </Info>
          )}
          <Info label="Duration (talk time)">{call.durationSec !== null ? `${Math.floor(call.durationSec / 60)}m ${String(call.durationSec % 60).padStart(2, "0")}s` : "—"}</Info>
          <Info label="Handled by">{call.xelionUserName ?? "—"}</Info>
          {bookingFields && (
            <>
              <Info label="Booking source">
                {bookingFields.booking ? (
                  <a href="#booking-details" title="Read the booking details" className="inline-flex rounded-full hover:opacity-80">
                    <BookingSourceBadge booking={bookingFields.booking} showUnknown unknownText="Not Available" />
                  </a>
                ) : (
                  <span className="text-slate-400">Not Available</span>
                )}
              </Info>
              <Info label="Appointment price">
                <span title={bookingFields.booking?.appointment ?? undefined}>{formatGbp(bookingFields.booking?.price) ?? <span className="text-slate-400">Not Available</span>}</span>
              </Info>
            </>
          )}
          {call.phoneLineName && (
            <Info label="Location">
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5 text-slate-400" aria-hidden />
                {call.phoneLineName}
              </span>
            </Info>
          )}
        </dl>

        {bookingFields?.booking && <CallBookingDetails b={bookingFields.booking} timeZone={timeZone} />}

        {inbound && waitKind !== "none" && (
          <section id="waiting-time" className="rounded-2xl border border-slate-200 p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Waiting time details</h3>
            <WaitBreakdown call={call} timeZone={timeZone} benchmark={call.phoneLineName ? benchmarks?.[call.phoneLineName] : null} />
          </section>
        )}

        {thread && (
          <section className="rounded-2xl border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">Callback log</h3>
              <CallbackBadge thread={thread} />
            </div>
            <div className="mt-3 text-sm">
              <CallbackDetails thread={thread} timeZone={timeZone} />
            </div>
          </section>
        )}

        {canLeads &&
          customerNumber &&
          (lead ? (
            <p className="text-sm">
              <a href={`/leads?lead=${lead.id}`} className="font-semibold text-brand-700 hover:text-brand-800">
                Open lead →
              </a>
              <span className="ml-2 text-slate-500">({lead.stageLabel})</span>
            </p>
          ) : (
            resolveScope(user.permissions, "leads.update") && <ActionButton action={createLeadFromCallAction.bind(null, call.id)} label="Add to leads" pendingText="Adding…" variant="secondary" />
          ))}

        <CallAnalysisPanel callId={call.id} a={analysis} hasTranscript={t?.status === "completed"} booked={call.booked} timeZone={timeZone} />

        {t?.status === "completed" && bookingCheck && <BookingCheckSection callId={call.id} data={bookingCheck.result} timeZone={timeZone} />}

        {t?.status === "completed" && coaching && <CoachingSection callId={call.id} data={coaching} />}
        {t?.status === "completed" && <CompetitorsSection callId={call.id} data={competitorsFound} linked={competitorLinks} />}

        <section>
          <h3 className="text-sm font-semibold text-slate-900">Recording</h3>
          <div className="mt-2">{call.recordingAvailable ? <RecordingPlayer callId={call.id} /> : <p className="text-sm text-slate-500">No recording in Xelion.</p>}</div>
        </section>

        <section>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <FileText className="size-4 text-slate-400" aria-hidden />
            Transcript
          </h3>
          <div className="mt-2">
            {t?.status === "completed" ? (
              <div className="space-y-6">
                <Entities t={t} />
                <Transcript t={t} timeZone={timeZone} mentions={competitorsFound.mentions} linked={competitorLinks} />
              </div>
            ) : call.recordingAvailable ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-600">
                  {t?.status === "failed"
                    ? `The last attempt did not work (${t.lastError ?? "unknown error"}).`
                    : call.outcome === "answered"
                      ? "Not transcribed yet. Answered calls are transcribed automatically within a few minutes; you can also do it now."
                      : "This call is not transcribed automatically. You can transcribe it now."}
                </p>
                <TranscribeButton callId={call.id} retry={t?.status === "failed"} />
              </div>
            ) : (
              <p className="text-sm text-slate-500">There is no recording, so the call cannot be transcribed.</p>
            )}
          </div>
        </section>
      </div>
    </DialogShell>
  );
}
