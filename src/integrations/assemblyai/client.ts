import { assertProcessorApproved } from "@/integrations/processor-gate";
import { getEnv } from "@/lib/env";

/**
 * AssemblyAI speech-to-text, EU endpoint only (audio and transcripts are
 * processed and held in the EU). Every call is checked against the
 * "transcription:assemblyai" processor approval and TRANSCRIPTION_ENABLED.
 *
 * The audio is sent from memory (never written to disk by the CRM). Once the
 * transcript has been read, it is deleted at AssemblyAI (deleting a transcript
 * also removes its uploaded audio there), so AssemblyAI keeps nothing.
 */

export const ASSEMBLYAI_PROCESSOR = "transcription:assemblyai";
const BASE_URL = "https://api.eu.assemblyai.com";
const POLL_MS = 3_000;
const MAX_WAIT_MS = 10 * 60_000;

export class AssemblyAIError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = "AssemblyAIError";
  }
}

export type TranscriptWord = { text: string; start: number; end: number; confidence: number; speaker: string | null };
export type Utterance = { speaker: string; text: string; start: number; end: number; confidence: number };
export type SentimentResult = { text: string; start: number; end: number; sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE"; confidence: number; speaker: string | null; channel?: string | null };
export type Entity = { entity_type: string; text: string; start: number; end: number };

/** The parts of AssemblyAI's transcript response the CRM uses. */
export type Transcript = {
  id: string;
  status: "queued" | "processing" | "completed" | "error";
  error?: string;
  text: string | null;
  confidence: number | null;
  audio_duration: number | null;
  language_code: string | null;
  speech_model_used?: string | null;
  utterances: Utterance[] | null;
  audio_channels?: number | null;
  sentiment_analysis_results: SentimentResult[] | null;
  entities: Entity[] | null;
};

export type TranscribeOptions = {
  /** Clinic-specific words (service names, locations) to improve accuracy. Up to 1000 phrases, 6 words each. */
  keyterms?: string[];
  /** Each speaker on their own audio channel (stereo recordings): gives exact speaker separation. */
  multichannel?: boolean;
};

function apiKey(): string {
  const key = getEnv().ASSEMBLYAI_API_KEY;
  if (!key) throw new AssemblyAIError("ASSEMBLYAI_API_KEY is not set.");
  return key;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { authorization: apiKey(), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new AssemblyAIError(`AssemblyAI ${init.method ?? "GET"} ${path.split("/").slice(0, 3).join("/")} failed (HTTP ${res.status}): ${body.error ?? "no detail"}`, res.status);
  return body;
}

/** Transcribes one recording and returns the transcript; AssemblyAI's copy is deleted afterwards. */
export async function transcribeAudio(audio: Uint8Array, options: TranscribeOptions = {}): Promise<Transcript> {
  await assertProcessorApproved(ASSEMBLYAI_PROCESSOR);

  const { upload_url } = await call<{ upload_url: string }>("/v2/upload", {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: audio as BodyInit,
  });

  const created = await call<Transcript>("/v2/transcript", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      audio_url: upload_url,
      speech_models: ["assemblyai-stt-3-7"],
      language_code: "en_uk",
      punctuate: true,
      format_text: true,
      ...(options.multichannel ? { multichannel: true } : { speaker_labels: true, speakers_expected: 2 }),
      sentiment_analysis: true,
      entity_detection: true,
      ...(options.keyterms?.length ? { keyterms_prompt: options.keyterms.slice(0, 1000) } : {}),
    }),
  });

  try {
    const deadline = Date.now() + MAX_WAIT_MS;
    for (;;) {
      const t = await call<Transcript>(`/v2/transcript/${created.id}`);
      if (t.status === "completed") return t;
      if (t.status === "error") throw new AssemblyAIError(`Transcription failed: ${t.error ?? "unknown error"}`);
      if (Date.now() > deadline) throw new AssemblyAIError("Transcription took longer than 10 minutes.");
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  } finally {
    // Remove the transcript (and its uploaded audio) from AssemblyAI, whatever happened.
    await call(`/v2/transcript/${created.id}`, { method: "DELETE" }).catch((err) =>
      console.error("[assemblyai] could not delete transcript", created.id, err instanceof Error ? err.message : err),
    );
  }
}
