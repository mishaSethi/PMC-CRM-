"use client";

import { Menu } from "lucide-react";
import { useSyncExternalStore } from "react";

/**
 * Hamburger button that hides or shows the left sidebar on laptop and desktop
 * screens (smaller screens keep the sidebar's own menu button). The choice is
 * kept in this browser (localStorage) and applied as data-sidebar="collapsed"
 * on <html>; the inline script in the root layout applies it before the first
 * paint so the page never jumps. The sidebar hides itself with
 * `[[data-sidebar=collapsed]_&]:` classes (sidebar.tsx).
 */

const KEY = "pmc-sidebar";
const EVENT = "pmc-sidebar-change";

function readCollapsed(): boolean {
  return document.documentElement.dataset.sidebar === "collapsed";
}

function subscribe(onChange: () => void) {
  // Keep other open tabs in step.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    apply(e.newValue === "collapsed");
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function apply(collapsed: boolean) {
  if (collapsed) document.documentElement.dataset.sidebar = "collapsed";
  else delete document.documentElement.dataset.sidebar;
}

export function SidebarToggle() {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false);

  const toggle = () => {
    const next = !readCollapsed();
    apply(next);
    try {
      localStorage.setItem(KEY, next ? "collapsed" : "open");
    } catch {}
    window.dispatchEvent(new Event(EVENT));
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-controls="crm-sidebar"
      aria-expanded={!collapsed}
      aria-label={collapsed ? "Show menu" : "Hide menu"}
      title={collapsed ? "Show menu" : "Hide menu"}
      className="-ml-1 hidden size-9 shrink-0 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 lg:inline-flex"
    >
      <Menu className="size-5" aria-hidden />
    </button>
  );
}
