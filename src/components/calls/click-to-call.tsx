"use client";

import clsx from "clsx";
import { Check, Copy, Phone, PhoneOutgoing, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { patientProfileHrefAction } from "@/modules/patients/actions";
import { ukNumber } from "@/lib/phone";
import { dialUrl, normalisePhone } from "@/lib/dial";

/**
 * Click-to-call. Every phone number in the CRM is a <PhoneNumber>; clicking it
 * asks "Call this number?" (one popup for the whole app, <ClickToCallHost> in
 * the CRM layout). "Call" opens the calling app (Xelion) with the number filled
 * in; the CRM never places a call itself. "Back" just closes the popup.
 */

const EVENT = "crm:click-to-call";
let hostReady = false;

/** The popup, mounted once in the CRM layout. `template` is CLICK_TO_CALL_URL (null = links off). */
export function ClickToCallHost({ template }: { template: string | null }) {
  const [number, setNumber] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const callRef = useRef<HTMLAnchorElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    hostReady = true;
    const open = (e: Event) => {
      setCopied(false);
      setNumber((e as CustomEvent<string>).detail);
    };
    window.addEventListener(EVENT, open);
    return () => {
      hostReady = false;
      window.removeEventListener(EVENT, open);
    };
  }, []);

  useEffect(() => {
    if (!number) return;
    (callRef.current ?? backRef.current)?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && setNumber(null);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [number]);

  if (!number) return null;
  const href = dialUrl(template, number);
  const web = href?.startsWith("https:");
  const close = () => setNumber(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ukNumber(number).replace(/\s/g, ""));
      setCopied(true);
    } catch {
      // Clipboard not available: the number can be selected by hand.
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-labelledby="ctc-title" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <h2 id="ctc-title" className="text-base font-semibold text-slate-900">
            Call this number?
          </h2>
          <button type="button" onClick={close} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Back">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <p className="mt-3 select-all text-center text-2xl font-semibold tabular-nums tracking-wide text-slate-900">{ukNumber(number)}</p>
        {href ? (
          <p className="mt-3 text-sm text-slate-600">
            This opens Xelion (your calling app) with this number. Check the number there and press call in Xelion yourself.
          </p>
        ) : (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
            Opening Xelion from the CRM is not set up. Copy the number and call it from Xelion.
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button ref={backRef} type="button" onClick={close} className="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">
            Back
          </button>
          <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">
            {copied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            {copied ? "Copied" : "Copy number"}
          </button>
          {href && (
            <a
              ref={callRef}
              href={href}
              onClick={() => setTimeout(close, 300)}
              {...(web ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-brand-700"
            >
              <PhoneOutgoing className="size-4" aria-hidden />
              Call
            </a>
          )}
        </div>
        {href && <p className="mt-3 text-xs text-slate-500">Nothing opened? Xelion may not be set as this computer&apos;s calling app: copy the number and paste it into Xelion.</p>}
      </div>
    </div>
  );
}

/**
 * A phone number. Clicking the number opens that person's patient profile
 * (the Semble patient with this number, or the number's own profile – see
 * modules/patients); the small phone icon next to it opens the "Call this
 * number?" popup. `profile={false}` makes the whole number a call button
 * (e.g. on the profile itself), `iconOnly` shows just the phone button.
 * Numbers that cannot be dialled are shown as plain text.
 */
export function PhoneNumber({
  number,
  label,
  className,
  iconOnly = false,
  profile = true,
}: {
  number: string | null | undefined;
  label?: React.ReactNode;
  className?: string;
  iconOnly?: boolean;
  profile?: boolean;
}) {
  const router = useRouter();
  const [opening, startOpening] = useTransition();
  const dialable = normalisePhone(number);
  if (!dialable) return iconOnly ? null : <span className={className}>{label ?? number ?? "—"}</span>;
  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (hostReady) window.dispatchEvent(new CustomEvent(EVENT, { detail: dialable }));
    // No popup on this screen: fall back to the standard phone link.
    else window.location.assign(`tel:${dialable}`);
  };
  if (iconOnly)
    return (
      <button
        type="button"
        onClick={open}
        title={`Call ${ukNumber(dialable)}`}
        aria-label={`Call ${ukNumber(dialable)}`}
        className={clsx("inline-flex shrink-0 items-center justify-center rounded-md p-1 text-brand-700 ring-1 ring-inset ring-brand-200 hover:bg-brand-50", className)}
      >
        <Phone className="size-3.5" aria-hidden />
      </button>
    );
  if (!profile)
    return (
      <button
        type="button"
        onClick={open}
        title={`Call ${ukNumber(dialable)}`}
        className={clsx("group inline-flex items-center gap-1 text-left tabular-nums text-brand-700 hover:underline", className)}
      >
        <span>{label ?? ukNumber(dialable)}</span>
        <Phone className="size-3 shrink-0 opacity-60 group-hover:opacity-100" aria-hidden />
      </button>
    );
  const openProfile = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    startOpening(async () => {
      const { href } = await patientProfileHrefAction(dialable).catch(() => ({ href: null }));
      // The clinic's own line (or no profile): offer to call it, as before.
      if (href) router.push(href);
      else open(e);
    });
  };
  return (
    <span className={clsx("inline-flex items-center gap-1", className)}>
      <button
        type="button"
        onClick={openProfile}
        disabled={opening}
        title={`Open the patient profile for ${ukNumber(dialable)}`}
        className="text-left tabular-nums text-brand-700 hover:underline disabled:cursor-wait disabled:opacity-60"
      >
        {label ?? ukNumber(dialable)}
      </button>
      <button
        type="button"
        onClick={open}
        title={`Call ${ukNumber(dialable)}`}
        aria-label={`Call ${ukNumber(dialable)}`}
        className="shrink-0 rounded p-0.5 text-brand-700 opacity-60 hover:bg-brand-50 hover:opacity-100"
      >
        <Phone className="size-3" aria-hidden />
      </button>
    </span>
  );
}
