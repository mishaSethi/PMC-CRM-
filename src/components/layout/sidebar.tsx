"use client";

import clsx from "clsx";
import { ChevronRight, Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { NAV_GROUPS } from "./nav";

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// The clinic logo exactly as supplied (public/brand/pmc-logo-full.png, 1899x376,
// white background). On the dark sidebar it sits on a white card.
function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/dashboard"
      className={clsx(
        "group block rounded-xl bg-white shadow-sm shadow-black/20 ring-1 ring-white/10 transition hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-400",
        compact ? "px-3 py-2" : "px-4 py-3.5",
      )}
      aria-label="Private Medical Clinic CRM – go to dashboard"
    >
      <Image
        src="/brand/pmc-logo-full.png"
        alt="Private Medical Clinic"
        width={1899}
        height={376}
        unoptimized
        priority
        className={compact ? "h-7 w-auto" : "mx-auto h-auto w-full max-w-[180px]"}
      />
    </Link>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  // Sections the user has opened or closed by clicking. A section with no
  // explicit choice is open only while the current page is inside it.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const isExpanded = (href: string) => expanded[href] ?? isActive(pathname, href);
  const toggle = (href: string) =>
    setExpanded((prev) => ({ ...prev, [href]: !isExpanded(href) }));

  return (
    <>
      {/* Mobile top bar */}
      <div className="flex items-center justify-between bg-slate-900 px-4 py-3 lg:hidden">
        <Logo compact />
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-lg p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      <aside
        className={clsx(
          "w-full shrink-0 flex-col bg-slate-900 lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-68",
          mobileOpen ? "flex" : "hidden",
        )}
      >
        <div className="hidden px-4 pb-6 pt-5 lg:block">
          <Logo />
        </div>

        <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 pb-6 pt-2 lg:pt-0">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="mb-5">
              <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {group.title}
              </p>
              <ul className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(pathname, item.href);

                  if (!item.children) {
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setMobileOpen(false)}
                          className={clsx(
                            "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                            active
                              ? "bg-brand-500/15 text-brand-300 ring-1 ring-inset ring-brand-400/20"
                              : "text-slate-300 hover:bg-slate-800 hover:text-white",
                          )}
                          aria-current={active ? "page" : undefined}
                        >
                          <Icon
                            className={clsx(
                              "size-4 shrink-0",
                              active ? "text-brand-300" : "text-slate-400 group-hover:text-white",
                            )}
                            aria-hidden
                          />
                          {item.label}
                        </Link>
                      </li>
                    );
                  }

                  const open = isExpanded(item.href);
                  const panelId = `nav-section-${item.href.slice(1)}`;
                  return (
                    <li key={item.href}>
                      <button
                        type="button"
                        onClick={() => toggle(item.href)}
                        aria-expanded={open}
                        aria-controls={panelId}
                        className={clsx(
                          "group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors",
                          active ? "text-white" : "text-slate-300 hover:bg-slate-800 hover:text-white",
                        )}
                      >
                        <Icon
                          className={clsx(
                            "size-4 shrink-0",
                            active ? "text-brand-300" : "text-slate-400 group-hover:text-white",
                          )}
                          aria-hidden
                        />
                        <span className="flex-1">{item.label}</span>
                        <ChevronRight
                          className={clsx(
                            "size-4 shrink-0 text-slate-500 transition-transform duration-200",
                            open && "rotate-90",
                          )}
                          aria-hidden
                        />
                      </button>
                      {open && (
                        <ul id={panelId} className="mb-1 ml-5 mt-1 space-y-1 border-l border-slate-700/70 pl-3">
                          {item.children.map((child) => {
                            // A child that points at the parent's own page ("All Calls") is active only on that exact page.
                            const childActive = child.href === item.href ? pathname === child.href : isActive(pathname, child.href);
                            return (
                              <li key={child.href}>
                                <Link
                                  href={child.href}
                                  onClick={() => setMobileOpen(false)}
                                  className={clsx(
                                    "block rounded-lg px-3 py-1.5 text-sm transition-colors",
                                    childActive
                                      ? "bg-brand-500/15 font-medium text-brand-300"
                                      : "text-slate-400 hover:bg-slate-800 hover:text-white",
                                  )}
                                  aria-current={childActive ? "page" : undefined}
                                >
                                  {child.label}
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

      </aside>
    </>
  );
}
