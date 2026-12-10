"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { callWait, type WaitBenchmark, type WaitCall } from "@/lib/call-wait";
import { WaitBreakdown } from "./wait-breakdown";
import { WaitTime } from "./wait-time";

const WIDTH = 360;

/**
 * A call's waiting time that opens its details when clicked: the timeline from
 * the call coming in to being answered (or ending unanswered), talk time, and how
 * it compares with the usual wait at that location. Fixed to the window so table
 * scroll boxes do not cut it off. It stays open while the page or the table
 * scrolls, following its waiting time, and closes on Escape, the close button,
 * a click outside, or clicking the waiting time again.
 */
export function WaitDetails({ call, timeZone, benchmark, callHref }: { call: WaitCall; timeZone: string; benchmark?: WaitBenchmark | null; callHref?: string }) {
  const wait = callWait(call);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const open = pos !== null;

  /** Where the panel goes for the waiting time's current place on screen. `up` is kept once opened, so it does not flip while scrolling. */
  const place = (up?: boolean) => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return null;
    const above = up ?? (r.bottom + 420 > window.innerHeight && r.top > 420);
    return { left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), top: above ? r.top - 6 : r.bottom + 6, up: above };
  };

  useEffect(() => {
    if (!open) return;
    let frame = 0;
    // Follow the waiting time when the page or a table scrolls, or the window resizes.
    // Scrolling inside the panel itself changes nothing.
    const follow = (e?: Event) => {
      if (e && panel.current && e.target instanceof Node && panel.current.contains(e.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPos((cur) => (cur ? (place(cur.up) ?? cur) : cur)));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPos(null);
        button.current?.focus();
      }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setPos(null);
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  if (wait.kind === "none") return <WaitTime wait={wait} />;

  const toggle = () => setPos(open ? null : place());

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-expanded={Boolean(pos)}
        aria-controls={pos ? id : undefined}
        className="cursor-pointer rounded-md text-left underline decoration-slate-300 decoration-dotted underline-offset-4 hover:decoration-slate-500 focus-visible:outline-2 focus-visible:outline-brand-500"
        title="Show waiting time details"
      >
        <WaitTime wait={wait} />
      </button>
      {pos && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Waiting time details"
          style={{ left: pos.left, top: pos.top, width: WIDTH, maxWidth: "calc(100vw - 16px)", transform: pos.up ? "translateY(-100%)" : undefined }}
          className="fixed z-50 max-h-[80vh] overflow-y-auto whitespace-normal rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-xl"
        >
          <div className="mb-3 flex items-start justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">Waiting time details</h3>
            <button type="button" onClick={() => setPos(null)} className="rounded-md p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <WaitBreakdown call={call} timeZone={timeZone} benchmark={benchmark} />
          {callHref && (
            <Link href={callHref} scroll={false} onClick={() => setPos(null)} className="mt-3 inline-block text-xs font-medium text-brand-700 hover:underline">
              Open full call details →
            </Link>
          )}
        </div>
      )}
    </>
  );
}
