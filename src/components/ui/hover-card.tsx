"use client";

import { useEffect, useId, useRef, useState } from "react";

const WIDTH = 320;

/**
 * Shows `content` in a small panel while the pointer is over (or focus is in)
 * `children`. The panel is fixed to the window, so table scroll boxes do not
 * cut it off, and opens above the trigger when there is no room below.
 */
export function HoverCard({ children, content }: { children: React.ReactNode; content: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);

  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.bottom + 280 > window.innerHeight && r.top > 280;
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), top: up ? r.top - 6 : r.bottom + 6, up });
  };
  const hide = () => setPos(null);

  useEffect(() => {
    if (!pos) return;
    // The panel does not follow the page, so it closes when anything scrolls.
    const close = () => setPos(null);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [pos]);

  return (
    <span ref={ref} className="inline-block" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} aria-describedby={pos ? id : undefined}>
      {children}
      {pos && (
        <span
          id={id}
          role="tooltip"
          style={{ left: pos.left, top: pos.top, width: WIDTH, transform: pos.up ? "translateY(-100%)" : undefined }}
          className="pointer-events-none fixed z-50 block rounded-xl border border-slate-200 bg-white p-3 text-left text-xs font-normal whitespace-normal text-slate-700 shadow-lg"
        >
          {content}
        </span>
      )}
    </span>
  );
}
