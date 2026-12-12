"use client";

import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * The popup the patient profile opens in when a phone number is clicked: over
 * the page the user was on, which stays as it was underneath. The address is
 * the profile's own (so it can be shared, and Back closes the popup). Closes
 * with ×, Esc or a click outside; a call opened from the profile closes first.
 */
export function ProfileModal({ children }: { children: ReactNode }) {
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Only when this is the top popup (not while a call popup inside it is open).
    const topmost = () => overlay.current?.querySelectorAll('[role="dialog"][aria-modal="true"]').length === 1;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && topmost()) router.back();
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [router]);

  return (
    <div
      ref={overlay}
      className="fixed inset-0 z-[60] overflow-y-auto bg-slate-900/40 p-3 sm:p-6 dark:bg-black/60"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) router.back();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Patient profile"
        tabIndex={-1}
        className="relative mx-auto w-full max-w-7xl rounded-2xl bg-slate-50 p-4 shadow-2xl outline-none ring-1 ring-slate-200 sm:p-6 sm:pt-14 pt-14"
      >
        <button
          type="button"
          onClick={() => router.back()}
          aria-label="Close"
          className="absolute right-3 top-2.5 z-30 rounded-lg bg-white p-2 text-slate-500 shadow-sm ring-1 ring-slate-200 hover:bg-slate-100 hover:text-slate-800"
        >
          <X className="size-5" aria-hidden />
        </button>
        {children}
      </div>
    </div>
  );
}
