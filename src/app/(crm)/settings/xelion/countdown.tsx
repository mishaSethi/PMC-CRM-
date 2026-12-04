"use client";

import { useSyncExternalStore } from "react";

function text(ms: number): string {
  const total = Math.round(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h} h ${m} min` : m > 0 ? `${m} min ${s} s` : `${s} s`;
}

/** A clock that ticks once a second; null on the server so the first render matches. */
function subscribe(onTick: () => void) {
  const t = setInterval(onTick, 1000);
  return () => clearInterval(t);
}
const now = () => Math.floor(Date.now() / 1000) * 1000;
const serverNow = () => null;

/** Live "in 1 min 23 s" / "2 min 5 s ago", updated every second. */
export function Countdown({ at, mode }: { at: string; mode: "until" | "since" }) {
  const current = useSyncExternalStore(subscribe, now, serverNow);
  if (current === null) return null;
  const diff = new Date(at).getTime() - current;
  if (mode === "until") return <span className="tabular-nums">{diff > 0 ? `in ${text(diff)}` : "due now"}</span>;
  return <span className="tabular-nums">{text(-diff)} ago</span>;
}
