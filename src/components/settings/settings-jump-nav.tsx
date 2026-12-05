"use client";

import clsx from "clsx";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { SETTINGS_GROUPS } from "./sections";

/**
 * A group counts as "current" once its top passes this line (px from the top
 * of the window): below the sticky top bar (56px) and this bar, with some room.
 */
const CURRENT_LINE = 150;

/** How long scroll tracking waits after a click, so the smooth scroll is not second-guessed. */
const CLICK_SETTLE_MS = 900;

/**
 * Sticky bar under the Settings title on the Settings home page. Lists the
 * groups the user can see; a click scrolls to that group, and the group being
 * read is highlighted while scrolling. `ids` are SettingsGroup ids, in order.
 */
export function SettingsJumpNav({ ids }: { ids: string[] }) {
  const groups = SETTINGS_GROUPS.filter((g) => ids.includes(g.id));
  const [current, setCurrent] = useState(ids[0]);
  const settleUntil = useRef(0);
  const listRef = useRef<HTMLUListElement>(null);
  const idList = ids.join(",");

  // On narrow screens the bar scrolls sideways: keep the current group in view.
  // Only the bar moves (never scrollIntoView, which would stop a smooth page scroll).
  useEffect(() => {
    const list = listRef.current;
    const link = list?.querySelector<HTMLElement>('a[aria-current="true"]');
    if (!list || !link) return;
    const box = list.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.left < box.left || item.right > box.right) {
      list.scrollTo({ left: list.scrollLeft + item.left - box.left - 16, behavior: "smooth" });
    }
  }, [current]);

  useEffect(() => {
    const order = idList.split(",");
    let frame = 0;

    const track = () => {
      frame = 0;
      if (performance.now() < settleUntil.current) return;
      const root = document.documentElement;
      const atBottom = window.innerHeight + window.scrollY >= root.scrollHeight - 4;
      let found = order[0];
      for (const id of order) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= CURRENT_LINE) found = id;
      }
      setCurrent(atBottom ? order[order.length - 1] : found);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(track);
    };

    // Opened as /settings#integrations: the groups stream in after the browser
    // looked for the anchor, so scroll to it now.
    const fromHash = decodeURIComponent(window.location.hash.slice(1));
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (order.includes(fromHash)) {
        document.getElementById(fromHash)?.scrollIntoView({ block: "start" });
        setCurrent(fromHash);
        settleUntil.current = performance.now() + 200;
      } else {
        track();
      }
    });

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [idList]);

  function jump(event: MouseEvent<HTMLAnchorElement>, id: string) {
    const target = document.getElementById(id);
    if (!target) return; // fall back to the plain #anchor
    event.preventDefault();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // event.timeStamp uses the same clock as performance.now().
    settleUntil.current = event.timeStamp + (reduceMotion ? 100 : CLICK_SETTLE_MS);
    setCurrent(id);
    target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    target.focus({ preventScroll: true });
    window.history.replaceState(window.history.state, "", `#${id}`);
  }

  return (
    <nav
      aria-label="Settings groups"
      className="sticky top-14 z-10 -mx-4 border-b border-slate-200/80 bg-[#fcfcfd]/90 dark:bg-[#0f1320]/90 px-4 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
    >
      <ul ref={listRef} className="-mx-1 flex gap-1 overflow-x-auto px-1 py-2.5 [scrollbar-width:none]">
        {groups.map(({ id, title, icon: Icon }) => {
          const active = id === current;
          return (
            <li key={id} className="shrink-0">
              <a
                href={`#${id}`}
                onClick={(e) => jump(e, id)}
                aria-current={active ? "true" : undefined}
                className={clsx(
                  "inline-flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
                  active ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {title}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
