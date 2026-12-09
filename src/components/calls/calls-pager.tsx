"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Spinner } from "@/components/ui/page-loader";
import { inputClass } from "@/components/ui/styles";

/**
 * Two dropdowns in the call list footer: how many calls to show per page, and
 * a jump straight to any range ("101–200", "4,001–5,000"…). Both reload the
 * list through the address (?size= and ?page=), so the server only fetches
 * the calls in that range and the filters stay as they are.
 */

type Props = {
  /** The list's address with the current filters, without page and size. */
  baseHref: string;
  page: number;
  size: number;
  total: number;
  sizes: readonly number[];
  defaultSize: number;
};

const n = (v: number) => v.toLocaleString("en-GB");

export function CallsPager({ baseHref, page, size, total, sizes, defaultSize }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const pages = Math.max(1, Math.ceil(total / size));

  const go = (nextPage: number, nextSize: number) => {
    const [path, search = ""] = baseHref.split("?");
    const p = new URLSearchParams(search);
    if (nextSize !== defaultSize) p.set("size", String(nextSize));
    if (nextPage > 1) p.set("page", String(nextPage));
    const qs = p.toString();
    startTransition(() => router.push(qs ? `${path}?${qs}` : path));
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex items-center gap-2">
        <span className="text-slate-600">Show</span>
        <select
          value={size}
          disabled={pending}
          // Keep the first call on screen in view: 151–200 at 50 per page becomes 101–200 at 100.
          onChange={(e) => {
            const next = Number(e.target.value);
            go(Math.floor(((page - 1) * size) / next) + 1, next);
          }}
          className={clsx(inputClass, "w-auto py-1.5")}
          aria-label="Calls per page"
        >
          {sizes.map((s) => (
            <option key={s} value={s}>
              {n(s)} per page
            </option>
          ))}
        </select>
      </label>
      {pages > 1 && (
        <label className="flex items-center gap-2">
          <span className="text-slate-600">Jump to</span>
          <select
            value={page}
            disabled={pending}
            onChange={(e) => go(Number(e.target.value), size)}
            className={clsx(inputClass, "w-auto py-1.5 tabular-nums")}
            aria-label="Jump to a range of calls"
          >
            {Array.from({ length: pages }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {n(i * size + 1)}–{n(Math.min((i + 1) * size, total))}
              </option>
            ))}
          </select>
        </label>
      )}
      {pending && <Spinner className="size-4" />}
    </div>
  );
}
