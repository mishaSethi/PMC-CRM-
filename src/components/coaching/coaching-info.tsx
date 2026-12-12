"use client";

import clsx from "clsx";
import { GraduationCap, Info, Lightbulb, ThumbsUp, TrendingUp, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { CoachingPoints } from "./coaching-points";

const WIDTH = 360;

/**
 * All Calls: a small (i) icon next to a call. Hovering shows the call's AI
 * coaching notes in a popup; clicking keeps it open until closed (×, Esc, or
 * a click elsewhere). The popup holds only the coaching: what the staff
 * member did well, what could be improved and what they could have said.
 */
export function CoachingInfo({ points }: { points: CoachingPoints }) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const [pinned, setPinned] = useState(false);

  const place = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.bottom + 340 > window.innerHeight && r.top > 340;
    setPos({ left: Math.max(8, Math.min(r.left - 12, window.innerWidth - WIDTH - 8)), top: up ? r.top - 8 : r.bottom + 8, up });
  };
  const close = () => {
    setPinned(false);
    setPos(null);
  };

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close();
    };
    // Fixed to the window: it closes when the page or the table scrolls.
    const onScroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [pos]);

  const muted = points.state !== "coached";

  return (
    <span
      className="inline-flex"
      onMouseEnter={() => !pinned && place()}
      onMouseLeave={() => !pinned && setPos(null)}
    >
      <button
        ref={button}
        type="button"
        onClick={() => {
          if (pinned) return close();
          place();
          setPinned(true);
        }}
        aria-expanded={!!pos}
        aria-controls={pos ? id : undefined}
        aria-label={`Coaching notes for ${points.staff}`}
        className={clsx(
          "rounded-full p-0.5 transition hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-600",
          pos ? "bg-brand-50 text-brand-700" : muted ? "text-slate-300" : "text-brand-500",
        )}
      >
        <Info className="size-4" aria-hidden />
      </button>
      {pos && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Coaching notes"
          style={{ left: pos.left, top: pos.top, width: WIDTH, transform: pos.up ? "translateY(-100%)" : undefined }}
          className="fixed z-50 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-left whitespace-normal shadow-xl"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <GraduationCap className="size-4 text-brand-600" aria-hidden />
              Coaching notes
            </p>
            {pinned && (
              <button type="button" onClick={close} aria-label="Close" className="-m-1 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">For {points.staff} · written by AI from the transcript</p>

          {points.state === "pending" ? (
            <p className="mt-3 text-sm text-slate-600">The coaching notes for this call are still being written. Check back in a few minutes.</p>
          ) : points.state === "not_coached" ? (
            <p className="mt-3 text-sm text-slate-600">No coaching for this call{points.reason ? `: ${points.reason}` : "."}</p>
          ) : (
            <dl className="mt-3 space-y-3 text-[13px] leading-snug">
              <Point label="Did well" icon={ThumbsUp} tone="text-emerald-700">
                {points.wentWell ?? <None />}
              </Point>
              <Point label="Could improve" icon={TrendingUp} tone="text-amber-700">
                {points.improve ?? <span className="text-slate-500">Nothing important: the call was handled well.</span>}
              </Point>
              <Point label="Could have said" icon={Lightbulb} tone="text-brand-700">
                {points.couldSay ? (
                  <>
                    {points.couldSay.staffSaid && (
                      <span className="block text-xs text-slate-500">
                        Instead of <span className="italic">“{points.couldSay.staffSaid}”</span>
                      </span>
                    )}
                    <span className="text-slate-900">“{points.couldSay.text}”</span>
                    {points.tip && <span className="mt-1 block text-xs text-slate-600">Tip: {points.tip}</span>}
                  </>
                ) : (
                  (points.tip ?? <None />)
                )}
              </Point>
            </dl>
          )}
        </div>
      )}
    </span>
  );
}

function Point({ label, icon: Icon, tone, children }: { label: string; icon: typeof ThumbsUp; tone: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className={clsx("flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide", tone)}>
        <Icon className="size-3.5" aria-hidden />
        {label}
      </dt>
      <dd className="mt-0.5 text-slate-800">{children}</dd>
    </div>
  );
}

function None() {
  return <span className="text-slate-400">Not noted</span>;
}
