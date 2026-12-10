import clsx from "clsx";
import { callWait, formatWaitSeconds, type WaitBenchmark, type WaitCall } from "@/lib/call-wait";

/**
 * Waiting time details for one call: when it reached the phone system, when it
 * was answered (or ended unanswered), the talk time after that, and how the wait
 * compares with the usual wait at the same location. No hooks: used in the
 * waiting time popover and in the call details popup.
 */

function clock(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(d);
}

function day(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(d);
}

function talk(sec: number): string {
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s`;
}

function secondsBetween(a: Date, b: Date | null): number | null {
  if (!b) return null;
  const ms = b.getTime() - a.getTime();
  return ms >= 0 ? Math.round(ms / 1000) : null;
}

function compare(sec: number, usual: number): string {
  const diff = sec - usual;
  if (Math.abs(diff) <= 2) return "about the same as usual";
  return diff > 0 ? `${formatWaitSeconds(diff)} longer than usual` : `${formatWaitSeconds(-diff)} shorter than usual`;
}

type Step = { label: string; time: Date | null; note?: string; tone: "slate" | "amber" | "emerald" | "rose" };

export function WaitBreakdown({ call, timeZone, benchmark }: { call: WaitCall; timeZone: string; benchmark?: WaitBenchmark | null }) {
  const wait = callWait(call);
  const line = call.phoneLineName;

  if (wait.kind === "none" || wait.kind === "voicemail") {
    return (
      <p className="text-sm text-slate-600">
        {wait.kind === "voicemail"
          ? "This call went to voicemail, so no staff member answered it and there is no waiting time."
          : call.direction === "outbound"
            ? "Outgoing call: the clinic made it, so the caller did not wait in a queue."
            : "Xelion gave no result for this call, so there is no waiting time to show."}
      </p>
    );
  }

  const answered = wait.kind === "answered";
  const sec = wait.sec;
  const talkSec = answered ? (call.durationSec ?? secondsBetween(call.answeredAt!, call.endedAt)) : null;

  const steps: Step[] = [{ label: "Call reached the clinic's phone system", time: call.startedAt, tone: "slate", note: line ? `${line} line` : undefined }];
  if (answered) {
    steps.push({ label: `Answered by ${call.xelionUserName ?? "a staff member"}`, time: call.answeredAt, tone: "emerald", note: `after waiting ${formatWaitSeconds(sec ?? 0)}` });
    steps.push({ label: "Call ended", time: call.endedAt, tone: "slate", note: talkSec !== null ? `talk time ${talk(talkSec)}` : undefined });
  } else {
    steps.push({
      label: "Call ended without being answered",
      time: call.endedAt,
      tone: "rose",
      note: sec !== null ? `the caller waited ${formatWaitSeconds(sec)}` : undefined,
    });
  }

  // Wait vs talk time, to scale, for answered calls.
  const total = answered && sec !== null && talkSec !== null ? sec + talkSec : 0;

  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{answered ? "Waited before a staff member answered" : "Not answered: waited before the call ended"}</p>
        <p className={clsx("mt-1 text-2xl font-semibold tabular-nums", answered ? "text-slate-900" : "text-rose-700")}>{sec !== null ? formatWaitSeconds(sec) : "Not recorded"}</p>
        <p className="text-xs text-slate-500">{day(call.startedAt, timeZone)}</p>
      </div>

      <ol className="relative space-y-3 border-l border-slate-200 pl-4">
        {steps.map((s, i) => (
          <li key={i} className="relative">
            <span
              className={clsx(
                "absolute -left-[21px] top-1 size-2.5 rounded-full ring-2 ring-white",
                { slate: "bg-slate-400", amber: "bg-amber-500", emerald: "bg-emerald-500", rose: "bg-rose-500" }[s.tone],
              )}
              aria-hidden
            />
            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium text-slate-800">{s.label}</span>
              <span className="tabular-nums text-slate-600">{s.time ? clock(s.time, timeZone) : "—"}</span>
            </p>
            {s.note && <p className="text-xs text-slate-500">{s.note}</p>}
          </li>
        ))}
      </ol>

      {total > 0 && (
        <div>
          <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            <span className="bg-amber-400" style={{ width: `${(sec! / total) * 100}%` }} />
            <span className="ml-0.5 flex-1 bg-emerald-400" />
          </div>
          <p className="mt-1 flex justify-between text-xs text-slate-500">
            <span>
              <span className="mr-1 inline-block size-2 rounded-full bg-amber-400" aria-hidden />
              Waiting {formatWaitSeconds(sec!)}
            </span>
            <span>
              <span className="mr-1 inline-block size-2 rounded-full bg-emerald-400" aria-hidden />
              Talking {talk(talkSec!)}
            </span>
          </p>
        </div>
      )}

      {benchmark && line && sec !== null && (
        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
          {answered && benchmark.medianSec !== null ? (
            <>
              <p>
                Usual wait at <span className="font-medium text-slate-800">{line}</span> (last 30 days, {benchmark.answered.toLocaleString("en-GB")} answered calls):{" "}
                <span className="font-medium text-slate-800">{formatWaitSeconds(benchmark.medianSec)}</span>
                {benchmark.avgSec !== null && <> typical, {formatWaitSeconds(benchmark.avgSec)} on average</>}.
              </p>
              <p className={clsx("mt-1 font-medium", sec - benchmark.medianSec > 2 ? "text-amber-700" : "text-emerald-700")}>
                This caller waited {compare(sec, benchmark.medianSec)}.
              </p>
            </>
          ) : !answered && benchmark.missedMedianSec !== null ? (
            <p>
              Missed callers at <span className="font-medium text-slate-800">{line}</span> usually give up after{" "}
              <span className="font-medium text-slate-800">{formatWaitSeconds(benchmark.missedMedianSec)}</span> (last 30 days). This caller waited{" "}
              {compare(sec, benchmark.missedMedianSec).replace("than usual", "than that")}.
            </p>
          ) : null}
        </div>
      )}

      <p className="text-xs text-slate-500">
        From Xelion&apos;s call times. Measured from when the call reached the phone system, so it includes any greeting or menu the caller heard
        before the phones rang. Not the call duration.
      </p>
    </div>
  );
}
