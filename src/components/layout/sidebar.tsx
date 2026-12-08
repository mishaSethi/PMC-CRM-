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

// The clinic logo in its original colours with the white background removed
// (public/brand/pmc-logo-transparent.png, made from pmc-logo-full.png).
function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/dashboard"
      className="group block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-400"
      aria-label="Private Medical Clinic CRM – go to dashboard"
    >
      {/* Dark mode uses a light-coloured copy of the logo (public/brand/pmc-logo-dark.png). */}
      <Image
        src="/brand/pmc-logo-transparent.png"
        alt="Private Medical Clinic"
        width={1899}
        height={376}
        unoptimized
        priority
        className={`dark:hidden ${compact ? "h-7 w-auto" : "h-auto w-full max-w-[190px]"}`}
      />
      <Image
        src="/brand/pmc-logo-dark.png"
        alt="Private Medical Clinic"
        width={1899}
        height={376}
        unoptimized
        className={`hidden dark:block ${compact ? "h-7 w-auto" : "h-auto w-full max-w-[190px]"}`}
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
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-3 lg:hidden">
        <Logo compact />
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-lg p-2 text-slate-700 hover:bg-white hover:text-slate-900"
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      <aside
        id="crm-sidebar"
        className={clsx(
          "w-full shrink-0 flex-col border-b border-slate-200 bg-slate-100 lg:sticky lg:border-b-0 lg:border-r lg:top-0 lg:flex lg:h-screen lg:w-68",
          // Laptop and desktop: the hamburger in the top bar slides the sidebar away and the page widens to fill the screen.
          "lg:overflow-hidden lg:transition-[width,visibility] lg:duration-300 lg:ease-in-out motion-reduce:transition-none lg:[[data-sidebar=collapsed]_&]:invisible lg:[[data-sidebar=collapsed]_&]:w-0 lg:[[data-sidebar=collapsed]_&]:border-r-0",
          mobileOpen ? "flex" : "hidden",
        )}
      >
        {/* Fixed width inside, so the menu does not squash while the sidebar slides. */}
        <div className="flex min-h-0 flex-1 flex-col lg:w-68">
        <div className="hidden px-6 pb-6 pt-6 lg:block">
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
                              ? "bg-brand-600 text-white shadow-sm"
                              : "text-slate-700 hover:bg-white hover:text-slate-900",
                          )}
                          aria-current={active ? "page" : undefined}
                        >
                          <Icon
                            className={clsx(
                              "size-4 shrink-0",
                              active ? "text-white" : "text-slate-500 group-hover:text-brand-600",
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
                          active ? "text-slate-900" : "text-slate-700 hover:bg-white hover:text-slate-900",
                        )}
                      >
                        <Icon
                          className={clsx(
                            "size-4 shrink-0",
                            active ? "text-brand-600" : "text-slate-500 group-hover:text-brand-600",
                          )}
                          aria-hidden
                        />
                        <span className="flex-1">{item.label}</span>
                        <ChevronRight
                          className={clsx(
                            "size-4 shrink-0 text-slate-400 transition-transform duration-200",
                            open && "rotate-90",
                          )}
                          aria-hidden
                        />
                      </button>
                      {open && (
                        <ul id={panelId} className="mb-1 ml-5 mt-1 space-y-1 border-l border-slate-300 pl-3">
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
                                      ? "bg-white font-medium text-brand-700 shadow-sm ring-1 ring-inset ring-slate-200"
                                      : "text-slate-600 hover:bg-white hover:text-slate-900",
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
        </div>
      </aside>
    </>
  );
}
