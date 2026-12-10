"use client";

import clsx from "clsx";
import { useState } from "react";

/**
 * Keywords pages (Services, Competitors): how often things came up on calls,
 * as two rings. Inner ring: the split between the two groups (e.g. Services vs
 * Negative services). Outer ring: each item's share, in its group's colour,
 * the most mentioned shown one by one and the rest as "Other". Hovering (or
 * focusing) a segment shows its figures in the middle; the ranked lists beside
 * the chart give every exact count, so nothing depends on colour alone.
 */

export type RingItem = { key: string; name: string; mentions: number };
export type RingGroup = { label: string; /** A CSS colour, e.g. "var(--chart-service)". */ color: string; items: RingItem[] };

const SIZE = 280;
const C = SIZE / 2;
const INNER = [70, 96] as const;
const OUTER = [102, 136] as const;
/** Items shown one by one on the outer ring for each group; the rest are grouped as "Other". */
const TOP = 8;

type Segment = { id: string; group: number; name: string; mentions: number; ring: "inner" | "outer"; shade: number };

function arc(r0: number, r1: number, a0: number, a1: number): string {
  // A full circle cannot be drawn as one arc: stop just short of it.
  const end = a1 - a0 >= Math.PI * 2 ? a0 + Math.PI * 2 - 0.0001 : a1;
  const p = (r: number, a: number) => `${(C + r * Math.sin(a)).toFixed(2)} ${(C - r * Math.cos(a)).toFixed(2)}`;
  const large = end - a0 > Math.PI ? 1 : 0;
  return `M ${p(r1, a0)} A ${r1} ${r1} 0 ${large} 1 ${p(r1, end)} L ${p(r0, end)} A ${r0} ${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
}

function outerSegments(g: number, group: RingGroup): Segment[] {
  const top = group.items.slice(0, TOP).map((s, i) => ({ id: `${g}:${s.key}`, group: g, name: s.name, mentions: s.mentions, ring: "outer" as const, shade: i % 2 }));
  const rest = group.items.slice(TOP).reduce((n, s) => n + s.mentions, 0);
  return rest > 0 ? [...top, { id: `${g}:other`, group: g, name: `Other ${group.label.toLowerCase()} (${group.items.length - TOP})`, mentions: rest, ring: "outer", shade: 2 }] : top;
}

export function MentionRingsChart({ groups, emptyText, title }: { groups: [RingGroup, RingGroup]; emptyText: string; title: string }) {
  const [active, setActive] = useState<Segment | null>(null);
  const totals = groups.map((g) => g.items.reduce((n, s) => n + s.mentions, 0));
  const total = totals[0]! + totals[1]!;
  const pct = (n: number) => (total ? `${Math.round((n / total) * 100)}%` : "0%");

  if (total === 0) {
    return (
      <div className="flex aspect-square w-full max-w-[280px] items-center justify-center rounded-full border-[26px] border-slate-100 p-4 text-center text-sm text-slate-500">
        {emptyText}
      </div>
    );
  }

  const inner: Segment[] = groups.map((g, i) => ({ id: `inner:${i}`, group: i, name: g.label, mentions: totals[i]!, ring: "inner", shade: 0 }));
  const outer = groups.flatMap((g, i) => outerSegments(i, g));

  const draw = (segments: Segment[], [r0, r1]: readonly [number, number]) => {
    let a = 0;
    return segments
      .filter((s) => s.mentions > 0)
      .map((s) => {
        const a0 = a;
        a += (s.mentions / total) * Math.PI * 2;
        const color = groups[s.group]!.color;
        // Two shades alternate along the outer ring so neighbouring items stay apart; "Other" is lightest.
        const fill = s.ring === "inner" ? color : `color-mix(in oklab, ${color} ${[88, 62, 38][s.shade]}%, var(--chart-surface))`;
        const on = active?.id === s.id;
        return (
          <path
            key={s.id}
            d={arc(r0, r1, a0, a)}
            fill={fill}
            stroke="var(--chart-surface)"
            strokeWidth={2}
            tabIndex={0}
            role="img"
            aria-label={`${s.name}: ${s.mentions.toLocaleString("en-GB")} mentions, ${pct(s.mentions)}`}
            className={clsx("cursor-default outline-none transition-opacity", active && !on && "opacity-40")}
            onMouseEnter={() => setActive(s)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(s)}
            onBlur={() => setActive(null)}
          />
        );
      });
  };

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative w-full max-w-[280px]">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block w-full" aria-label={`${title}: ${groups.map((g, i) => `${totals[i]} ${g.label.toLowerCase()}`).join(", ")}`}>
          {draw(inner, INNER)}
          {draw(outer, OUTER)}
        </svg>
        {/* The middle shows the total, or the hovered segment's figures. */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-[30%] text-center" aria-live="polite">
          {active ? (
            <>
              <span className="line-clamp-2 text-xs font-medium leading-tight text-slate-600">{active.name}</span>
              <span className="mt-0.5 text-2xl font-semibold tabular-nums text-slate-900">{active.mentions.toLocaleString("en-GB")}</span>
              <span className="text-xs tabular-nums text-slate-500">{pct(active.mentions)} of mentions</span>
            </>
          ) : (
            <>
              <span className="text-2xl font-semibold tabular-nums text-slate-900">{total.toLocaleString("en-GB")}</span>
              <span className="text-xs text-slate-500">mentions</span>
            </>
          )}
        </div>
      </div>
      <ul className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm">
        {groups.map((g, i) => (
          <li key={g.label} className="flex items-center gap-2">
            <span className="size-3 rounded-sm" style={{ background: g.color }} aria-hidden />
            <span className="text-slate-700">{g.label}</span>
            <span className="font-semibold tabular-nums text-slate-900">{totals[i]!.toLocaleString("en-GB")}</span>
            <span className="tabular-nums text-slate-500">({pct(totals[i]!)})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
