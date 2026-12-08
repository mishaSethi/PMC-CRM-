/**
 * Transcription test: sends a few recorded calls to AssemblyAI (EU) and writes
 * a report of what comes back, so accuracy can be checked before any rollout.
 *
 *   npx tsx --env-file=.env scripts/transcription-test.ts <report-folder> [count]
 *
 * Needs TRANSCRIPTION_ENABLED=true and the "transcription:assemblyai" processor
 * approved. Audio is streamed from Xelion into memory and sent to AssemblyAI;
 * nothing is saved in the CRM database and AssemblyAI's copy is deleted.
 * The report holds transcripts (patient data): delete it after review.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "@/db/client";
import { transcribeAudio, type Transcript } from "@/integrations/assemblyai/client";
import { XelionClient } from "@/integrations/xelion/client";
import { writeAudit } from "@/modules/audit/service";

type CallRow = {
  id: string;
  xelion_oid: string;
  started_at: string;
  duration_sec: number;
  line: string | null;
  staff: string | null;
  booked: boolean;
};

const outDir = process.argv[2];
const count = Math.min(Number(process.argv[3] ?? 5) || 5, 10);
if (!outDir) {
  console.error("Usage: tsx scripts/transcription-test.ts <report-folder> [count]");
  process.exit(1);
}

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

/** Channel mode of the first MPEG audio frame (for information: mono or stereo recording). */
function mp3Channels(buf: Uint8Array): string {
  for (let i = 0; i < Math.min(buf.length - 4, 200_000); i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0 && (buf[i + 1] & 0x06) !== 0) {
      return ["stereo", "joint stereo", "dual channel", "mono"][buf[i + 3] >> 6];
    }
  }
  return "unknown";
}

async function pickCalls(): Promise<CallRow[]> {
  // Answered incoming calls since 1 December with a recording, 1–7 minutes long:
  // about 40% followed by a booking, the rest not, picked at random.
  const booked = Math.round(count * 0.4);
  const { rows } = await getDb().execute(sql`
    with pool as (
      select c.id, c.xelion_oid, c.started_at, c.duration_sec, c.phone_line_name as line, c.xelion_user_name as staff,
             exists (select 1 from call_booking_matches m where m.call_id = c.id) as booked
      from calls c
      where c.started_at >= '2026-12-01' and c.recording_available and c.direction = 'inbound'
        and c.outcome = 'answered' and c.duration_sec between 60 and 420
    )
    (select * from pool where booked order by random() limit ${booked})
    union all
    (select * from pool where not booked order by random() limit ${count - booked})
  `);
  return rows as unknown as CallRow[];
}

async function keyterms(): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select distinct name from services
    union select distinct phone_line_name from calls where phone_line_name is not null and started_at >= now() - interval '60 days'
  `);
  const terms = (rows as { name: string }[])
    .map((r) => r.name.replace(/\(.*?\)/g, "").trim())
    .filter((t) => t && t.split(/\s+/).length <= 6);
  return ["Private Medical Clinic", "Semble", ...new Set(terms)];
}

function report(call: CallRow, channels: string, t: Transcript): string {
  const speakers = new Map<string, number>();
  for (const u of t.utterances ?? []) speakers.set(u.speaker, (speakers.get(u.speaker) ?? 0) + u.text.split(/\s+/).length);
  const sentiments = { POSITIVE: 0, NEUTRAL: 0, NEGATIVE: 0 };
  for (const s of t.sentiment_analysis_results ?? []) sentiments[s.sentiment]++;
  const lines = [
    `## Call ${call.id}`,
    "",
    `- **When:** ${new Date(call.started_at).toLocaleString("en-GB", { timeZone: "Europe/London" })} · **Line:** ${call.line ?? "—"} · **Answered by:** ${call.staff ?? "—"}`,
    `- **Length:** ${call.duration_sec}s · **Booking followed (Semble):** ${call.booked ? "yes" : "no"} · **Recording:** ${channels}`,
    `- **AssemblyAI:** model ${t.speech_model_used ?? "?"}, language ${t.language_code}, overall confidence ${((t.confidence ?? 0) * 100).toFixed(1)}%, audio ${Math.round(t.audio_duration ?? 0)}s`,
    `- **Speakers found:** ${[...speakers].map(([s, w]) => `${s} (${w} words)`).join(", ") || "—"}`,
    `- **Sentence sentiment:** ${sentiments.POSITIVE} positive · ${sentiments.NEUTRAL} neutral · ${sentiments.NEGATIVE} negative`,
    `- **Entities detected:** ${(t.entities ?? []).map((e) => `${e.entity_type}: "${e.text}"`).join("; ") || "none"}`,
    "",
    "### Transcript",
    "",
  ];
  for (const u of t.utterances ?? []) lines.push(`**[${mmss(u.start)}] Speaker ${u.speaker}:** ${u.text}`, "");
  const negative = (t.sentiment_analysis_results ?? []).filter((s) => s.sentiment === "NEGATIVE");
  if (negative.length) {
    lines.push("### Sentences marked negative", "");
    for (const s of negative) lines.push(`- [${mmss(s.start)}] Speaker ${s.speaker ?? "?"}: ${s.text} (${(s.confidence * 100).toFixed(0)}%)`);
    lines.push("");
  }
  return lines.join("\n");
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const calls = await pickCalls();
  const terms = await keyterms();
  console.log(`Testing ${calls.length} calls with ${terms.length} clinic key terms…`);

  const xelion = new XelionClient("worker");
  const sections: string[] = [];
  const raw: Record<string, unknown> = {};
  for (const call of calls) {
    try {
      const res = await xelion.fetchAudio(call.xelion_oid);
      const audio = new Uint8Array(await res.arrayBuffer()); // memory only
      const channels = `${res.headers.get("content-type") ?? "?"}, ${mp3Channels(audio)}, ${(audio.length / 1024).toFixed(0)} KB`;
      const started = Date.now();
      const t = await transcribeAudio(audio, { keyterms: terms });
      console.log(`  ${call.id}: done in ${((Date.now() - started) / 1000).toFixed(0)}s, ${t.utterances?.length ?? 0} turns`);
      await writeAudit(getDb(), { actorType: "integration", action: "call.transcribed", entityType: "call", entityId: call.id, metadata: { provider: "assemblyai-eu", purpose: "accuracy test" } });
      sections.push(report(call, channels, t));
      raw[call.id] = t;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  ${call.id}: FAILED – ${msg}`);
      sections.push(`## Call ${call.id}\n\nFailed: ${msg}\n`);
    }
  }

  const header = `# Transcription test – AssemblyAI (EU)\n\nRun ${new Date().toISOString()} · ${calls.length} calls · contains patient data: delete after review.\n\n`;
  writeFileSync(join(outDir, "transcription-test.md"), header + sections.join("\n---\n\n"));
  writeFileSync(join(outDir, "transcription-test.json"), JSON.stringify(raw, null, 2));
  console.log(`Report: ${join(outDir, "transcription-test.md")}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
