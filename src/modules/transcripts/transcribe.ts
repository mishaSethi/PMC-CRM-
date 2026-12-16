import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { appSettings, calls, callTranscripts, transcriptionLog, transcriptionState, type TranscriptEntity, type TranscriptSentence, type TranscriptTurn } from "@/db/schema";
import { AssemblyAIError, transcribeAudio, type Transcript } from "@/integrations/assemblyai/client";
import { XelionError, type XelionClient } from "@/integrations/xelion/client";
import { writeAudit } from "@/modules/audit/service";
import { HIDDEN_TEXT, redact, SENSITIVE_ENTITY_TYPES, sensitiveTexts } from "./redact";

/**
 * Transcribing calls (shared by the transcription worker and the "Transcribe
 * call" button). No "server-only" import: the worker runs outside Next.js.
 *
 * The recording is streamed from Xelion (read-only) into memory, sent to
 * AssemblyAI (EU) and discarded; only the transcript is saved. Stereo
 * recordings carry each person on their own channel, so turns are labelled
 * Staff/Caller exactly: channel 1 is whoever placed the call.
 */

export const MAX_ATTEMPTS = 5;
/** Every answered call with a recording is transcribed, however short, so every call a staff member handles can be coached. */
export const MIN_SECONDS = 1;

export type TranscribeOutcome = { status: "completed" | "failed" | "no_recording"; audioSeconds: number; error?: string };

// ------------------------------------------------------------------ state & log

export type TranscriptionStateRow = typeof transcriptionState.$inferSelect;

export async function getTranscriptionState(): Promise<TranscriptionStateRow> {
  const db = getDb();
  const [row] = await db.select().from(transcriptionState).where(eq(transcriptionState.id, 1));
  if (row) return row;
  await db.insert(transcriptionState).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(transcriptionState).where(eq(transcriptionState.id, 1)))[0]!;
}

export async function updateTranscriptionState(values: Partial<Omit<TranscriptionStateRow, "id">>): Promise<void> {
  await getDb().update(transcriptionState).set(values).where(eq(transcriptionState.id, 1));
}

export type LogEntry = { kind: string; ok?: boolean; startedAt: Date; transcribed?: number; failed?: number; audioSeconds?: number; detail?: string };

export async function writeTranscriptionLog(e: LogEntry): Promise<void> {
  const finishedAt = new Date();
  await getDb()
    .insert(transcriptionLog)
    .values({
      kind: e.kind,
      ok: e.ok ?? true,
      startedAt: e.startedAt,
      finishedAt,
      durationMs: finishedAt.getTime() - e.startedAt.getTime(),
      transcribed: e.transcribed ?? 0,
      failed: e.failed ?? 0,
      audioSeconds: e.audioSeconds ?? 0,
      detail: e.detail?.slice(0, 2000),
    });
}

/** The log is kept for a year (it also serves as the usage history). */
export async function pruneTranscriptionLog(): Promise<void> {
  await getDb().delete(transcriptionLog).where(sql`${transcriptionLog.startedAt} < now() - interval '365 days'`);
}

/** Transcript storage setting (Settings → System preferences). "none" means: do not transcribe. */
export async function transcriptStorageMode(): Promise<string> {
  const [row] = await getDb().select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, "transcripts.storage_mode"));
  return typeof row?.value === "string" ? row.value : "none";
}

// ------------------------------------------------------------------ which calls

/** Answered calls with a recording, from the start date, that still need a transcript (newest first). */
export async function callsNeedingTranscript(limit: number): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select c.id
    from calls c
    left join call_transcripts t on t.call_id = c.id
    where c.recording_available
      and c.outcome = 'answered'
      and coalesce(c.duration_sec, 0) >= ${MIN_SECONDS}
      and c.started_at >= (select from_date from transcription_state where id = 1)
      and c.started_at <= now() - interval '2 minutes'
      and (t.id is null or (t.status = 'failed' and t.attempts < ${MAX_ATTEMPTS} and coalesce(t.next_attempt_at, now()) <= now()))
    order by c.started_at desc
    limit ${limit}
  `);
  return (rows as { id: string }[]).map((r) => r.id);
}

/** How many calls are still waiting (for the status page and the worker's log). */
export async function transcriptBacklog(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    select count(*)::int as n
    from calls c
    left join call_transcripts t on t.call_id = c.id
    where c.recording_available and c.outcome = 'answered' and coalesce(c.duration_sec, 0) >= ${MIN_SECONDS}
      and c.started_at >= (select from_date from transcription_state where id = 1)
      and (t.id is null or (t.status = 'failed' and t.attempts < ${MAX_ATTEMPTS}))
  `);
  return (rows[0] as { n: number }).n;
}

// ------------------------------------------------------------------ key terms

let keytermCache: { at: number; terms: string[] } | null = null;

/** Clinic words that improve accuracy: service names and locations (refreshed hourly). */
async function keyterms(): Promise<string[]> {
  if (keytermCache && Date.now() - keytermCache.at < 3600_000) return keytermCache.terms;
  const { rows } = await getDb().execute(sql`
    select name from services
    union select distinct phone_line_name from calls where phone_line_name is not null and started_at >= now() - interval '90 days'
  `);
  const terms = (rows as { name: string }[])
    .map((r) => r.name.replace(/\(.*?\)/g, "").trim())
    .filter((t) => t && t.split(/\s+/).length <= 6);
  keytermCache = { at: Date.now(), terms: ["Private Medical Clinic", "Littleover", "DVLA", ...new Set(terms)].slice(0, 1000) };
  return keytermCache.terms;
}

// ------------------------------------------------------------------ audio

/** True when the first MPEG audio frame is stereo (each person on their own channel). */
export function isStereoMp3(buf: Uint8Array): boolean {
  for (let i = 0; i < Math.min(buf.length - 4, 200_000); i++) {
    if (buf[i] === 0xff && (buf[i + 1]! & 0xe0) === 0xe0 && (buf[i + 1]! & 0x06) !== 0) return buf[i + 3]! >> 6 !== 3;
  }
  return false;
}

// ------------------------------------------------------------------ mapping

function toRows(t: Transcript, direction: "inbound" | "outbound", channels: boolean) {
  const roleOf = (speaker: string | null | undefined): TranscriptTurn["role"] => {
    if (!speaker) return "unknown";
    if (channels) {
      // Channel 1 = whoever placed the call.
      const placedByStaff = direction === "outbound";
      if (speaker === "1") return placedByStaff ? "staff" : "caller";
      if (speaker === "2") return placedByStaff ? "caller" : "staff";
      return "unknown";
    }
    return staffSpeaker === speaker ? "staff" : staffSpeaker ? "caller" : "unknown";
  };
  // Mono recordings: the speaker who names the clinic early on is the member of staff.
  const staffSpeaker = channels ? null : ((t.utterances ?? []).slice(0, 3).find((u) => /private medical|clinic/i.test(u.text))?.speaker ?? null);

  const turns: TranscriptTurn[] = (t.utterances ?? []).map((u) => ({ role: roleOf(u.speaker), speaker: u.speaker, text: u.text, start: u.start, end: u.end, confidence: u.confidence }));
  const turnAt = (ms: number) => turns.find((u) => u.start <= ms && ms < u.end);
  const sentences: TranscriptSentence[] = (t.sentiment_analysis_results ?? []).map((s) => ({
    role: s.speaker || s.channel ? roleOf(s.speaker ?? s.channel) : (turnAt(s.start)?.role ?? "unknown"),
    text: s.text,
    start: s.start,
    end: s.end,
    sentiment: s.sentiment,
    confidence: s.confidence,
  }));
  const found: TranscriptEntity[] = (t.entities ?? []).map((e) => ({ type: e.entity_type, text: e.text, start: e.start, end: e.end }));
  // Card numbers, security codes, expiry dates, bank details and passwords are
  // blanked BEFORE saving (never stored, PCI DSS), not only when shown or sent
  // on. The entities keep their type and position but not the words.
  const secrets = sensitiveTexts(found);
  const entities = found.map((e) => (SENSITIVE_ENTITY_TYPES.has(e.type) ? { ...e, text: HIDDEN_TEXT } : e));
  return {
    turns: turns.map((u) => ({ ...u, text: redact(u.text, secrets) })),
    sentences: sentences.map((s) => ({ ...s, text: redact(s.text, secrets) })),
    entities,
  };
}

// ------------------------------------------------------------------ transcribe one call

/**
 * Transcribes one call and saves the result. Errors with the call itself
 * (no recording, provider rejected the audio) are saved on the call's row and
 * returned; errors that affect every call (provider down, wrong key, not
 * approved) are thrown so the caller can stop and retry later.
 */
export async function transcribeCall(
  xelion: XelionClient,
  callId: string,
  opts: { source: "worker" | "manual"; userId?: string } = { source: "worker" },
): Promise<TranscribeOutcome> {
  const db = getDb();
  const [call] = await db
    .select({ id: calls.id, xelionOid: calls.xelionOid, direction: calls.direction, durationSec: calls.durationSec })
    .from(calls)
    .where(eq(calls.id, callId));
  if (!call) return { status: "failed", audioSeconds: 0, error: "Call not found" };
  const [previous] = await db.select({ attempts: callTranscripts.attempts }).from(callTranscripts).where(eq(callTranscripts.callId, callId));
  const attempts = (previous?.attempts ?? 0) + 1;
  const base = { callId, source: opts.source, requestedBy: opts.userId ?? null, attempts };

  let audio: Uint8Array;
  try {
    const res = await xelion.fetchAudio(call.xelionOid);
    audio = new Uint8Array(await res.arrayBuffer()); // memory only, discarded after this function
  } catch (err) {
    if (err instanceof XelionError && err.kind === "not_found") {
      // Same as the player does: remember that Xelion has no recording for this call.
      await db.update(calls).set({ recordingAvailable: false, recordingCheckedAt: new Date() }).where(eq(calls.id, callId));
      await saveRow({ ...base, status: "no_recording", lastError: "Xelion has no recording for this call", nextAttemptAt: null });
      return { status: "no_recording", audioSeconds: 0, error: "Xelion has no recording for this call" };
    }
    throw err;
  }

  const channels = isStereoMp3(audio);
  let t: Transcript;
  try {
    t = await transcribeAudio(audio, { multichannel: channels, keyterms: await keyterms() });
  } catch (err) {
    // Problems with this recording (e.g. no speech, unreadable file) are kept on the call and retried later;
    // anything that is not about the file (key, network, provider down) stops the round.
    if (err instanceof AssemblyAIError && /Transcription failed/i.test(err.message)) {
      const wait = 15 * 60_000 * 2 ** (attempts - 1);
      await saveRow({ ...base, status: "failed", lastError: err.message, nextAttemptAt: new Date(Date.now() + wait) });
      return { status: "failed", audioSeconds: 0, error: err.message };
    }
    throw err;
  }

  const { turns, sentences, entities } = toRows(t, call.direction, channels);
  const audioSeconds = Math.round(t.audio_duration ?? 0);
  // Xelion sometimes hands over a recording only a few seconds long for a much longer call, so
  // nothing can be transcribed. Try again later in case the full recording appears; after a few
  // tries keep the empty transcript, with the reason, so coaching can say why there are no notes.
  const shortAudio = shortRecordingNote(turns.length, audioSeconds, call.durationSec);
  if (shortAudio && attempts < SHORT_AUDIO_TRIES) {
    const wait = 6 * 60 * 60_000 * 2 ** (attempts - 1);
    await saveRow({ ...base, status: "failed", lastError: shortAudio, nextAttemptAt: new Date(Date.now() + wait) });
    return { status: "failed", audioSeconds, error: shortAudio };
  }
  await saveRow({
    ...base,
    status: "completed",
    providerTranscriptId: t.id,
    model: t.speech_model_used ?? null,
    language: t.language_code,
    speakerMode: channels ? "channels" : "speakers",
    text: turns.map((u) => u.text).join("\n"),
    turns,
    sentences,
    entities,
    confidence: t.confidence,
    audioSeconds,
    lastError: shortAudio,
    nextAttemptAt: null,
    completedAt: new Date(),
  });
  await writeAudit(db, {
    actorType: opts.source === "manual" ? "user" : "integration",
    actorUserId: opts.userId ?? null,
    action: "call.transcribed",
    entityType: "call",
    entityId: callId,
    metadata: { provider: "assemblyai-eu", source: opts.source, audioSeconds },
  });
  return { status: "completed", audioSeconds };
}

/** How many times a call whose recording is far shorter than the call is fetched again. */
export const SHORT_AUDIO_TRIES = 3;

/** A note when the recording has no speech and is under half the call's length (for calls of 10s or more). */
export function shortRecordingNote(turns: number, audioSeconds: number, callSeconds: number | null): string | null {
  const call = callSeconds ?? 0;
  if (turns > 0 || call < 10 || audioSeconds >= call / 2) return null;
  return `Xelion's recording is only ${audioSeconds}s long for a ${call}s call`;
}

async function saveRow(values: typeof callTranscripts.$inferInsert) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the conflict target is not updated
  const { callId, ...rest } = values;
  await getDb()
    .insert(callTranscripts)
    .values(values)
    .onConflictDoUpdate({ target: callTranscripts.callId, set: rest });
}
