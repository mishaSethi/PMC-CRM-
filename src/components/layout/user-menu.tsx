"use client";

import clsx from "clsx";
import { ChevronDown, IdCard, KeyRound, LogOut, UserRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useFormStatus } from "react-dom";
import { Avatar } from "@/components/ui/avatar";
import type { UserView } from "@/lib/auth/dal";
import { logoutAction } from "@/modules/auth/actions";

const LINKS: { label: string; href: string; icon: LucideIcon }[] = [
  { label: "Profile information", href: "/settings/profile", icon: UserRound },
  { label: "My account", href: "/settings/account", icon: IdCard },
  { label: "Change password", href: "/settings/password", icon: KeyRound },
];

/** Avatar button in the header with the profile dropdown. */
export function UserMenu({ user }: { user: UserView }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const pathname = usePathname();

  // Close when the page changes (e.g. after choosing a link).
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
  }

  // Close on a click or tap outside the menu.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Move focus into the menu when it opens.
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      list[(i + 1) % list.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      list[list.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Account menu for ${user.name}`}
        className={clsx(
          "group flex items-center gap-1.5 rounded-full p-0.5 pr-1.5 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
          open ? "bg-slate-100" : "hover:bg-slate-100",
        )}
      >
        <Avatar
          name={user.name}
          initials={user.initials}
          src={user.avatarUrl}
          className={clsx("ring-2 transition", open ? "ring-brand-500" : "ring-white group-hover:ring-brand-200")}
        />
        <ChevronDown
          className={clsx("size-3.5 text-slate-500 transition-transform duration-200", open && "rotate-180")}
          aria-hidden
        />
      </button>

      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        aria-label="Account"
        onKeyDown={onMenuKeyDown}
        className={clsx(
          "absolute right-0 top-full z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] origin-top-right rounded-2xl bg-white shadow-xl shadow-slate-900/10 ring-1 ring-slate-200 transition duration-150 ease-out",
          open ? "visible translate-y-0 scale-100 opacity-100" : "invisible -translate-y-1 scale-95 opacity-0",
        )}
      >
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-4">
          <Avatar name={user.name} initials={user.initials} src={user.avatarUrl} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
            <p className="mt-1.5 flex flex-wrap gap-1">
              {user.roleNames.length > 0 ? (
                user.roleNames.map((r) => (
                  <span
                    key={r}
                    className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 ring-1 ring-inset ring-brand-200"
                  >
                    {r}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-slate-500">No role assigned</span>
              )}
            </p>
          </div>
        </div>

        <div className="p-1.5">
          {LINKS.map(({ label, href, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              role="menuitem"
              tabIndex={open ? 0 : -1}
              onClick={() => setOpen(false)}
              className="group flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 focus:bg-slate-50 focus:outline-none"
            >
              <span className="flex size-7 items-center justify-center rounded-md bg-slate-100 text-slate-500 transition group-hover:bg-brand-50 group-hover:text-brand-700 group-focus:bg-brand-50 group-focus:text-brand-700">
                <Icon className="size-4" aria-hidden />
              </span>
              {label}
            </Link>
          ))}
        </div>

        <div className="border-t border-slate-100 p-1.5">
          <form action={logoutAction}>
            <LogoutItem tabIndex={open ? 0 : -1} />
          </form>
        </div>
      </div>
    </div>
  );
}

function LogoutItem({ tabIndex }: { tabIndex: number }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      role="menuitem"
      tabIndex={tabIndex}
      disabled={pending}
      className="group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-rose-700 transition hover:bg-rose-50 focus:bg-rose-50 focus:outline-none disabled:opacity-60"
    >
      <span className="flex size-7 items-center justify-center rounded-md bg-rose-50 text-rose-600 transition group-hover:bg-rose-100">
        <LogOut className="size-4" aria-hidden />
      </span>
      {pending ? "Signing out…" : "Log out"}
    </button>
  );
}
