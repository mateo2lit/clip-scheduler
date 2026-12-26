"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { List, X as XIcon } from "@phosphor-icons/react/dist/ssr";
import { LogoLink } from "@/components/LogoLink";
import { APP_MENU, APP_NAV, POSTS_NAV, currentNavHref } from "@/lib/appNav";
import { signOut } from "@/lib/signOut";

/**
 * The menu at the top of every signed-in page: a row of links on wide screens, a menu button on
 * smaller ones. Put it first inside the page's <main>, in place of any own header or back link.
 */
export function AppNav({
  confirmLeave,
}: {
  /** Asked before following a link or signing out. Return false to stay, e.g. while a file is uploading. */
  confirmLeave?: () => boolean;
}) {
  const current = currentNavHref(APP_MENU, usePathname());
  const [open, setOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    function onOutside(e: PointerEvent) {
      if (!navRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onOutside);
    };
  }, [open]);

  function onLinkClick(e: React.MouseEvent) {
    // Opening a link in a new tab leaves this page as it is.
    const newTab = e.metaKey || e.ctrlKey || e.shiftKey;
    if (!newTab && confirmLeave && !confirmLeave()) {
      e.preventDefault();
      return;
    }
    setOpen(false);
  }

  function onSignOut() {
    if (confirmLeave && !confirmLeave()) return;
    signOut();
  }

  return (
    <nav
      ref={navRef}
      aria-label="Main"
      onBlur={(e) => {
        // Tabbing past the last link closes the menu, so focus is never behind it.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      className="relative z-40 shrink-0 border-b border-white/[0.06]"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <span onClickCapture={onLinkClick} className="shrink-0">
          <LogoLink className="flex items-center" />
        </span>

        <ul className="hidden items-center gap-0.5 lg:flex">
          {APP_NAV.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onLinkClick}
                aria-current={item.href === current ? "page" : undefined}
                className={`block whitespace-nowrap rounded-full px-3 py-1.5 text-sm transition-colors ${
                  item.href === current ? "bg-white/10 font-medium text-white" : "text-white/65 hover:bg-white/5 hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            </li>
          ))}
          <li className="ml-2 border-l border-white/10 pl-2">
            <button
              type="button"
              onClick={onSignOut}
              className="whitespace-nowrap rounded-full px-3 py-1.5 text-sm text-white/60 transition-colors hover:bg-white/5 hover:text-white"
            >
              Sign out
            </button>
          </li>
        </ul>

        <button
          ref={buttonRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="app-nav-menu"
          className="flex h-11 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 text-sm font-medium text-white/80 transition-colors hover:bg-white/10 lg:hidden"
        >
          {open ? <XIcon className="h-4 w-4" weight="bold" /> : <List className="h-4 w-4" weight="bold" />}
          Menu
        </button>
      </div>

      <ul
        id="app-nav-menu"
        hidden={!open}
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-5rem)] overflow-y-auto border-b border-white/10 bg-[#0a0a0a] p-2 shadow-[0_30px_60px_rgba(0,0,0,0.6)] lg:hidden"
      >
        {APP_MENU.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onLinkClick}
              aria-current={item.href === current ? "page" : undefined}
              className={`flex min-h-[44px] items-center rounded-xl px-4 text-base transition-colors ${
                item.href === current ? "bg-white/10 font-medium text-white" : "text-white/75 hover:bg-white/5 hover:text-white"
              }`}
            >
              {item.label}
            </Link>
          </li>
        ))}
        <li className="mt-1 border-t border-white/10 pt-1">
          <button
            type="button"
            onClick={onSignOut}
            className="flex min-h-[44px] w-full items-center rounded-xl px-4 text-base text-white/60 transition-colors hover:bg-white/5 hover:text-white"
          >
            Sign out
          </button>
        </li>
      </ul>
    </nav>
  );
}

/** Switches between the scheduled, draft and posted lists. */
export function PostsTabs() {
  const current = currentNavHref(POSTS_NAV, usePathname());
  return (
    <nav aria-label="Posts" className="mb-5 flex w-fit max-w-full gap-1 rounded-full border border-white/10 bg-white/[0.03] p-1">
      {POSTS_NAV.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.href === current ? "page" : undefined}
          className={`flex min-h-[40px] items-center rounded-full px-4 text-sm transition-colors ${
            item.href === current ? "bg-white/10 font-medium text-white" : "text-white/65 hover:text-white"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
