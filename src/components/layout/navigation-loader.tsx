"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/page-loader";

/**
 * Shows a spinner in the centre of the content area while the CRM moves to
 * another page or reloads the current one with new filters (link clicks and
 * GET form submits). It appears only if loading takes longer than a moment,
 * and hides as soon as the new address is shown. Background refreshes
 * (AutoRefresh) do not trigger it.
 */
export function NavigationLoader() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [visible, setVisible] = useState(false);
  const timers = useRef<{ show?: number; giveUp?: number }>({});

  // New address shown: loading finished (reset during render, the React-recommended way).
  const address = `${pathname}?${search}`;
  const [shown, setShown] = useState(address);
  if (shown !== address) {
    setShown(address);
    setVisible(false);
  }
  useEffect(() => {
    window.clearTimeout(timers.current.show);
    window.clearTimeout(timers.current.giveUp);
  }, [address]);

  useEffect(() => {
    const start = (target: URL) => {
      if (target.origin !== location.origin) return;
      if (target.pathname === location.pathname && target.search === location.search) return; // same page: nothing loads
      window.clearTimeout(timers.current.show);
      window.clearTimeout(timers.current.giveUp);
      timers.current.show = window.setTimeout(() => setVisible(true), 150);
      timers.current.giveUp = window.setTimeout(() => setVisible(false), 20000); // never get stuck
    };

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.target === "_blank" || a.hasAttribute("download")) return;
      start(new URL(a.href, location.href));
    };

    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement;
      if (e.defaultPrevented || (form.method || "get").toLowerCase() !== "get") return;
      const url = new URL(form.action || location.href, location.href);
      url.search = new URLSearchParams(new FormData(form, e.submitter) as unknown as Record<string, string>).toString();
      start(url);
    };

    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("submit", onSubmit);
    };
  }, []);

  if (!visible) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-0 top-14 z-40 flex items-center justify-center lg:left-68"
      style={{ background: "color-mix(in oklab, var(--page-bg) 65%, transparent)" }}
    >
      <div className="flex flex-col items-center gap-3 rounded-2xl bg-white px-8 py-6 text-sm text-slate-500 shadow-lg ring-1 ring-slate-200">
        <Spinner />
        <span>Loading…</span>
      </div>
    </div>
  );
}
