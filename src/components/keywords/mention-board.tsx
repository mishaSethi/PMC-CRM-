"use client";

import clsx from "clsx";
import { CheckCircle2, Info, XCircle } from "lucide-react";
import { useOptimistic, useState, useTransition, type DragEvent } from "react";
import type { FormState } from "@/lib/form-state";
import { MentionList, type MentionListDrag, type MentionListRow } from "./mention-list";

/**
 * Keywords → Services and Competitors: the two ranked lists side by side
 * (Services / Negative services, Competitors / Other clinics). Users allowed
 * to manage keywords can drag a row to the other list – or use its ⇄ button
 * (keyboard, touch) – to reclassify it: the row moves at once, the server
 * updates every mention and keeps the decision for future calls, and the page
 * figures (chart, counts) refresh from the database. Undo moves it back.
 */

export type BoardRow = MentionListRow & {
  /** What the server action needs to move it (a service's name key, a clinic's id). */
  moveId: string;
};

export type BoardList<K extends string> = {
  id: K;
  title: string;
  note: string;
  color: string;
  empty: string;
  /** Shown in this list while a row from the other list is dragged over the page. */
  hint: string;
  rows: BoardRow[];
};

export type MoveResult = FormState & { moveId?: string };

type Pending = { row: BoardRow; from: string; to: string };

export function MentionBoard<K extends string>({
  lists,
  canMove,
  move,
}: {
  lists: [BoardList<K>, BoardList<K>];
  canMove: boolean;
  move: (moveId: string, to: K) => Promise<MoveResult>;
}) {
  const [optimistic, apply] = useOptimistic(lists, (state, p: Pending) => moveRow(state, p));
  const [isPending, startTransition] = useTransition();
  const [drag, setDrag] = useState<{ row: BoardRow; from: K } | null>(null);
  const [over, setOver] = useState<K | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [status, setStatus] = useState<(MoveResult & { undo?: () => void }) | null>(null);

  const titleOf = (id: string) => lists.find((l) => l.id === id)?.title ?? id;
  const other = (id: K) => (lists[0].id === id ? lists[1].id : lists[0].id);

  function run(row: BoardRow, from: K, to: K) {
    if (from === to || isPending) return;
    setStatus(null);
    setSaving(row.key);
    startTransition(async () => {
      apply({ row, from, to });
      try {
        const r = await move(row.moveId, to);
        setStatus(
          r.ok
            ? {
                ...r,
                // Undo: move it straight back (by the id it has now).
                undo: () => run({ ...row, moveId: r.moveId ?? row.moveId }, to, from),
              }
            : r,
        );
      } catch {
        setStatus({ error: `“${row.name}” could not be moved. Please try again.` });
      } finally {
        setSaving(null);
      }
    });
  }

  const dragFor = (list: BoardList<K>): MentionListDrag | undefined => {
    if (!canMove) return undefined;
    const isTarget = drag !== null && drag.from !== list.id;
    const accept = (e: DragEvent) => {
      if (!isTarget) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    };
    return {
      target: isTarget,
      over: isTarget && over === list.id,
      hint: list.hint,
      dragging: drag?.row.key ?? null,
      saving,
      moveLabel: `Move to ${titleOf(other(list.id))}`,
      onRowDragStart: (row, e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", row.name);
        setStatus(null);
        setDrag({ row: row as BoardRow, from: list.id });
      },
      onRowDragEnd: () => {
        setDrag(null);
        setOver(null);
      },
      onMove: (row) => run(row as BoardRow, list.id, other(list.id)),
      zone: {
        onDragEnter: (e) => {
          accept(e);
          if (isTarget) setOver(list.id);
        },
        onDragOver: accept,
        onDragLeave: (e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === list.id ? null : o));
        },
        onDrop: (e) => {
          if (!isTarget || !drag) return;
          e.preventDefault();
          const d = drag;
          setDrag(null);
          setOver(null);
          run(d.row, d.from, list.id);
        },
      },
    };
  };

  return (
    <>
      {optimistic.map((l) => (
        <MentionList key={l.id} title={l.title} note={l.note} rows={l.rows} color={l.color} empty={l.empty} drag={dragFor(l)} />
      ))}
      {canMove && (
        <div className="lg:col-span-3" aria-live="polite">
          {status?.error ? (
            <p className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
              <XCircle className="size-4 shrink-0" aria-hidden />
              {status.error}
            </p>
          ) : status?.message ? (
            <p className={clsx("flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset", "bg-emerald-50 text-emerald-800 ring-emerald-200")}>
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{status.message}</span>
              {status.undo && (
                <button type="button" onClick={status.undo} disabled={isPending} className="rounded-md px-2 py-0.5 text-xs font-semibold text-emerald-900 ring-1 ring-inset ring-emerald-300 hover:bg-emerald-100 disabled:opacity-50">
                  Undo
                </button>
              )}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-slate-500">
              <Info className="size-3.5 shrink-0" aria-hidden />
              {isPending ? "Saving…" : `Drag a name from one list to the other (or use its ⇄ button) to reclassify it. Every mention is updated and new calls follow your choice.`}
            </p>
          )}
        </div>
      )}
    </>
  );
}

/** The lists with `row` moved from one to the other, merged with a row of the same name there, most mentioned first. */
function moveRow<K extends string>(lists: [BoardList<K>, BoardList<K>], { row, from, to }: Pending): [BoardList<K>, BoardList<K>] {
  return lists.map((l) => {
    if (l.id === from) return { ...l, rows: l.rows.filter((r) => r.key !== row.key && r.moveId !== row.moveId) };
    if (l.id !== to) return l;
    const same = l.rows.find((r) => r.name.toLowerCase() === row.name.toLowerCase());
    const rows = same
      ? l.rows.map((r) => (r === same ? { ...r, mentions: r.mentions + row.mentions } : r))
      : [...l.rows, { ...row, tag: null, detail: null }];
    return { ...l, rows: rows.sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name)) };
  }) as [BoardList<K>, BoardList<K>];
}
