"use client";

import clsx from "clsx";
import { ArrowLeftRight, GripVertical, Loader2 } from "lucide-react";
import Link from "next/link";
import type { DragEvent, ReactNode } from "react";

/** Keywords pages: a ranked list of names with their mention counts and a bar for each. */

export type MentionListRow = {
  key: string;
  name: string;
  mentions: number;
  /** Shown after the name in small grey text (e.g. the service's category). */
  detail?: string | null;
  /** A small amber tag after the name, with its explanation on hover. */
  tag?: { text: string; title: string } | null;
  /** Makes the name a link (e.g. to filter the page to it). */
  href?: string;
};

/** Drag-and-drop hooks, set by MentionBoard when the user may move rows between lists. */
export type MentionListDrag = {
  /** A row is being dragged from the other list: this list is where it can go. */
  target: boolean;
  /** The dragged row is over this list. */
  over: boolean;
  /** Shown in the list while a row can be dropped on it, e.g. "Drop to mark as a service PMC provides". */
  hint: string;
  /** Key of the row being dragged (shown faded), and of the row being saved. */
  dragging: string | null;
  saving: string | null;
  /** Label of the per-row button (keyboard and touch): "Move to Negative services". */
  moveLabel: string;
  onRowDragStart: (row: MentionListRow, e: DragEvent) => void;
  onRowDragEnd: () => void;
  onMove: (row: MentionListRow) => void;
  zone: {
    onDragEnter: (e: DragEvent) => void;
    onDragOver: (e: DragEvent) => void;
    onDragLeave: (e: DragEvent) => void;
    onDrop: (e: DragEvent) => void;
  };
};

/** Rows shown before "Show all". */
const SHOWN = 12;

export function MentionList({
  title,
  note,
  rows,
  color,
  empty,
  drag,
}: {
  title: string;
  note: string;
  rows: MentionListRow[];
  color: string;
  empty: string;
  drag?: MentionListDrag;
}) {
  const total = rows.reduce((n, r) => n + r.mentions, 0);
  const max = Math.max(1, ...rows.map((r) => r.mentions));
  const row = (r: MentionListRow) => {
    const saving = drag?.saving === r.key;
    const name: ReactNode = r.href ? (
      <Link href={r.href} className="hover:text-brand-700 hover:underline" draggable={false}>
        {r.name}
      </Link>
    ) : (
      r.name
    );
    return (
      <li
        key={r.key}
        draggable={drag && !saving ? true : undefined}
        onDragStart={drag ? (e) => drag.onRowDragStart(r, e) : undefined}
        onDragEnd={drag?.onRowDragEnd}
        aria-busy={saving || undefined}
        className={clsx(
          "group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1",
          drag && "-mx-2 cursor-grab rounded-lg px-2 py-1 transition hover:bg-slate-50 active:cursor-grabbing",
          drag?.dragging === r.key && "opacity-40 outline-2 outline-dashed outline-slate-300",
          saving && "animate-pulse cursor-progress",
        )}
      >
        <span className="flex min-w-0 items-center gap-1">
          {drag && (
            <GripVertical className="size-3.5 shrink-0 text-slate-300 transition group-hover:text-slate-500" aria-hidden />
          )}
          <span className="truncate text-sm text-slate-800" title={r.detail ? `${r.name} (${r.detail})` : r.name}>
            {name}
            {r.detail && <span className="text-xs text-slate-500"> · {r.detail}</span>}
            {r.tag && (
              <span className="ml-1.5 rounded bg-amber-50 px-1 py-px text-[10px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200" title={r.tag.title}>
                {r.tag.text}
              </span>
            )}
          </span>
        </span>
        <span className="flex items-center gap-1.5">
          {drag &&
            (saving ? (
              <Loader2 className="size-3.5 animate-spin text-brand-600" aria-label="Saving" />
            ) : (
              <button
                type="button"
                onClick={() => drag.onMove(r)}
                className="rounded p-0.5 text-slate-400 opacity-0 transition hover:bg-slate-200 hover:text-slate-700 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                title={drag.moveLabel}
                aria-label={`${drag.moveLabel}: ${r.name}`}
              >
                <ArrowLeftRight className="size-3.5" aria-hidden />
              </button>
            ))}
          <span className="text-sm font-semibold tabular-nums text-slate-900">{r.mentions.toLocaleString("en-GB")}</span>
        </span>
        <span className="col-span-2 h-1.5 rounded-full bg-slate-100">
          <span className="block h-full rounded-full" style={{ width: `${Math.max(3, (r.mentions / max) * 100)}%`, background: color }} />
        </span>
      </li>
    );
  };
  return (
    <div
      {...drag?.zone}
      className={clsx(
        "relative min-w-0",
        drag && "-m-2 rounded-xl p-2 transition-colors",
        drag?.target && "bg-brand-50/40 outline-2 outline-dashed outline-brand-300",
        drag?.over && "bg-brand-50 outline-brand-500",
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <span className="size-3 rounded-sm" style={{ background: color }} aria-hidden />
          {title}
        </h2>
        <span className="text-xs tabular-nums text-slate-500">
          {total.toLocaleString("en-GB")} mention{total === 1 ? "" : "s"} · {rows.length}
        </span>
      </div>
      <p className="mt-0.5 text-xs text-slate-500">{note}</p>
      {drag?.target && (
        <p
          className={clsx(
            "pointer-events-none mt-3 rounded-lg border-2 border-dashed px-3 py-2 text-center text-xs font-medium transition",
            drag.over ? "border-brand-500 bg-white text-brand-800" : "border-brand-200 text-brand-700",
          )}
        >
          {drag.hint}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">{empty}</p>
      ) : (
        <>
          <ol className={clsx("mt-4", drag ? "space-y-1" : "space-y-2.5")}>{rows.slice(0, SHOWN).map(row)}</ol>
          {rows.length > SHOWN && (
            <details className="mt-2.5">
              <summary className="cursor-pointer text-xs font-semibold text-brand-700 hover:text-brand-800">Show all {rows.length}</summary>
              <ol className={clsx("mt-2.5", drag ? "space-y-1" : "space-y-2.5")}>{rows.slice(SHOWN).map(row)}</ol>
            </details>
          )}
        </>
      )}
    </div>
  );
}
