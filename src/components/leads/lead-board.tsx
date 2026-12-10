"use client";

import clsx from "clsx";
import { CalendarCheck, MapPin, PhoneMissed, Sparkles, Stethoscope } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import { moveLeadAction } from "@/modules/leads/actions";
import type { StageKey } from "@/modules/leads/service";
import { LostReasonDialog } from "./lost-reason-dialog";
import { ScoreBadge } from "./score-badge";
import { PhoneNumber } from "@/components/calls/click-to-call";

export type BoardCard = {
  id: string;
  title: string;
  phone: string;
  confirmed: boolean;
  service: string | null;
  location: string | null;
  booked: string | null;
  lostReason: string | null;
  score: number | null;
  aiSummary: string | null;
  missedCount: number;
  lastCall: string;
  followUp: string | null;
  owner: string | null;
};

export type BoardColumn = { key: StageKey; label: string; hint: string; total: number; cards: BoardCard[] };

const TONE: Record<StageKey, string> = {
  new: "border-t-sky-500",
  attempted: "border-t-amber-500",
  contacted: "border-t-violet-500",
  follow_up: "border-t-indigo-500",
  won: "border-t-emerald-500",
  lost: "border-t-slate-400",
};

/** Leads Kanban board. Drag a card to another column to change its stage. */
export function LeadBoard({ columns, canEdit, listBase }: { columns: BoardColumn[]; canEdit: boolean; listBase: string }) {
  const [cols, setCols] = useState(columns);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<StageKey | null>(null);
  const [askLost, setAskLost] = useState<{ id: string; from: StageKey } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  // Columns follow the server after each refresh.
  const [prevColumns, setPrevColumns] = useState(columns);
  if (columns !== prevColumns) {
    setPrevColumns(columns);
    setCols(columns);
  }

  const move = (id: string, from: StageKey, to: StageKey, lostReason?: string) => {
    if (from === to) return;
    const before = cols;
    // Move the card straight away; put it back if the server refuses.
    setCols((cs) => {
      const card = cs.find((c) => c.key === from)?.cards.find((c) => c.id === id);
      if (!card) return cs;
      return cs.map((c) =>
        c.key === from
          ? { ...c, total: c.total - 1, cards: c.cards.filter((x) => x.id !== id) }
          : c.key === to
            ? { ...c, total: c.total + 1, cards: [{ ...card, lostReason: lostReason ?? null }, ...c.cards] }
            : c,
      );
    });
    setError(null);
    startTransition(async () => {
      const r = await moveLeadAction(id, to, lostReason);
      if (r.error) {
        setCols(before);
        setError(r.error);
      }
    });
  };

  const onDrop = (to: StageKey) => {
    setOver(null);
    if (!dragging) return;
    const from = cols.find((c) => c.cards.some((x) => x.id === dragging))?.key;
    const id = dragging;
    setDragging(null);
    if (!from || from === to) return;
    if (to === "lost") setAskLost({ id, from });
    else move(id, from, to);
  };

  return (
    <div>
      {error && <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">{error}</p>}
      <div className="flex gap-4 overflow-x-auto pb-4">
        {cols.map((col) => (
          <section
            key={col.key}
            aria-label={col.label}
            onDragOver={(e) => {
              if (!canEdit || !dragging) return;
              e.preventDefault();
              setOver(col.key);
            }}
            onDragLeave={() => setOver((o) => (o === col.key ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              onDrop(col.key);
            }}
            className={clsx(
              "flex w-72 shrink-0 flex-col rounded-2xl border-t-4 bg-slate-100/70 ring-1 ring-inset ring-slate-200 transition dark:bg-slate-900/40",
              TONE[col.key],
              over === col.key && "bg-brand-50 ring-2 ring-brand-300",
            )}
          >
            <header className="flex items-baseline justify-between px-3 pb-2 pt-3">
              <h2 className="text-sm font-semibold text-slate-900" title={col.hint}>
                {col.label}
              </h2>
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600 ring-1 ring-inset ring-slate-200">{col.total.toLocaleString("en-GB")}</span>
            </header>
            <ol className="flex max-h-[70vh] min-h-24 flex-col gap-2 overflow-y-auto px-2 pb-2">
              {col.cards.map((c) => (
                <li
                  key={c.id}
                  draggable={canEdit}
                  onDragStart={(e) => {
                    setDragging(c.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  className={clsx("rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200 transition hover:ring-brand-300", canEdit && "cursor-grab active:cursor-grabbing", dragging === c.id && "opacity-50")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/leads?lead=${c.id}`} className="min-w-0 font-medium text-slate-900 hover:text-brand-700 hover:underline">
                      <span className="block truncate">{c.title}</span>
                    </Link>
                    <ScoreBadge score={c.score} summary={c.aiSummary} />
                  </div>
                  <p className="text-xs">
                    <PhoneNumber number={c.phone} label={c.phone} />
                  </p>
                  {c.confirmed && <p className="text-[11px] font-medium text-emerald-700">✓ Semble patient</p>}
                  <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                    {c.service && (
                      <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-violet-50 px-1.5 py-0.5 text-violet-800">
                        <Stethoscope className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">{c.service}</span>
                      </span>
                    )}
                    {c.location && (
                      <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-700">
                        <MapPin className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">{c.location}</span>
                      </span>
                    )}
                  </div>
                  {c.booked && (
                    <p className="mt-2 flex items-start gap-1 text-xs text-emerald-800">
                      <CalendarCheck className="mt-0.5 size-3 shrink-0" aria-hidden />
                      {c.booked}
                    </p>
                  )}
                  {c.lostReason && <p className="mt-2 text-xs text-slate-600">Lost: {NOT_BOOKED_REASONS[c.lostReason as keyof typeof NOT_BOOKED_REASONS] ?? c.lostReason}</p>}
                  {c.aiSummary && !c.booked && (
                    <p className="mt-2 line-clamp-2 text-xs text-slate-600" title={c.aiSummary}>
                      <Sparkles className="mr-1 inline size-3 text-brand-500" aria-hidden />
                      {c.aiSummary}
                    </p>
                  )}
                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      {c.missedCount > 0 && (
                        <>
                          <PhoneMissed className="size-3 text-rose-500" aria-hidden />
                          {c.missedCount}×{" "}
                        </>
                      )}
                      {c.lastCall}
                    </span>
                    <span className="truncate">{c.followUp ? `Follow up ${c.followUp}` : (c.owner ?? "Unassigned")}</span>
                  </div>
                </li>
              ))}
              {col.total > col.cards.length && (
                <li className="py-1 text-center">
                  <Link href={`${listBase}${listBase.includes("?") ? "&" : "?"}view=list&stage=${col.key}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                    Show all {col.total.toLocaleString("en-GB")} →
                  </Link>
                </li>
              )}
              {col.total === 0 && <li className="py-6 text-center text-xs text-slate-400">No leads</li>}
            </ol>
          </section>
        ))}
      </div>
      {askLost && (
        <LostReasonDialog
          onCancel={() => setAskLost(null)}
          onConfirm={(reason) => {
            move(askLost.id, askLost.from, "lost", reason);
            setAskLost(null);
          }}
        />
      )}
    </div>
  );
}
