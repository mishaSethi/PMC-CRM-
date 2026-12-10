import Link from "next/link";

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

/** Rows shown before "Show all". */
const SHOWN = 12;

export function MentionList({ title, note, rows, color, empty }: { title: string; note: string; rows: MentionListRow[]; color: string; empty: string }) {
  const total = rows.reduce((n, r) => n + r.mentions, 0);
  const max = Math.max(1, ...rows.map((r) => r.mentions));
  const row = (r: MentionListRow) => (
    <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
      <span className="truncate text-sm text-slate-800" title={r.detail ? `${r.name} (${r.detail})` : r.name}>
        {r.href ? (
          <Link href={r.href} className="hover:text-brand-700 hover:underline">
            {r.name}
          </Link>
        ) : (
          r.name
        )}
        {r.detail && <span className="text-xs text-slate-500"> · {r.detail}</span>}
        {r.tag && (
          <span className="ml-1.5 rounded bg-amber-50 px-1 py-px text-[10px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200" title={r.tag.title}>
            {r.tag.text}
          </span>
        )}
      </span>
      <span className="text-sm font-semibold tabular-nums text-slate-900">{r.mentions.toLocaleString("en-GB")}</span>
      <span className="col-span-2 h-1.5 rounded-full bg-slate-100">
        <span className="block h-full rounded-full" style={{ width: `${Math.max(3, (r.mentions / max) * 100)}%`, background: color }} />
      </span>
    </li>
  );
  return (
    <div className="min-w-0">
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
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">{empty}</p>
      ) : (
        <>
          <ol className="mt-4 space-y-2.5">{rows.slice(0, SHOWN).map(row)}</ol>
          {rows.length > SHOWN && (
            <details className="mt-2.5">
              <summary className="cursor-pointer text-xs font-semibold text-brand-700 hover:text-brand-800">Show all {rows.length}</summary>
              <ol className="mt-2.5 space-y-2.5">{rows.slice(SHOWN).map(row)}</ol>
            </details>
          )}
        </>
      )}
    </div>
  );
}
