"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * Popup window opened through the URL (e.g. ?view=<patient id>), so it works
 * with the browser's Back button and can be shared as a link. Closes with Esc,
 * the × button or a click outside the window.
 */
export function DialogShell({ title, closeHref, wide = false, children }: { title: string; closeHref: string; /** A wider window, for popups with a lot of detail (the call popup). */ wide?: boolean; children: ReactNode }) {
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") router.replace(closeHref, { scroll: false });
    };
    document.addEventListener("keydown", close);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => {
      document.removeEventListener("keydown", close);
      document.body.style.overflow = overflow;
    };
  }, [router, closeHref]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 dark:bg-black/60 sm:p-8"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) router.replace(closeHref, { scroll: false });
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`relative w-full ${wide ? "max-w-6xl" : "max-w-3xl"} rounded-2xl bg-white shadow-2xl outline-none ring-1 ring-slate-200`}
      >
        <Link
          href={closeHref}
          scroll={false}
          replace
          aria-label="Close"
          className="absolute right-3 top-3 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          <X className="size-5" aria-hidden />
        </Link>
        {children}
      </div>
    </div>
  );
}
