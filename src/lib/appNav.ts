/** The signed-in menu and which entry a page belongs to. Import-free so it can be unit-tested. */

export type AppNavItem = {
  href: string;
  label: string;
  /** Other addresses that belong to this entry. */
  also?: string[];
};

export const APP_NAV: AppNavItem[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/uploads", label: "Upload", also: ["/upload"] },
  { href: "/calendar", label: "Calendar" },
  { href: "/ai-clips", label: "AI Clips" },
  { href: "/scheduled", label: "Posts", also: ["/drafts", "/posted"] },
  { href: "/comments", label: "Comments" },
  { href: "/analytics", label: "Analytics" },
  { href: "/settings", label: "Settings" },
];

/** The phone menu has room for one more. The desktop row does not, at its narrowest (1024px). */
export const APP_MENU: AppNavItem[] = [
  ...APP_NAV.slice(0, -1),
  { href: "/competitors", label: "Competitors" },
  ...APP_NAV.slice(-1),
];

/** The three lists behind "Posts". */
export const POSTS_NAV: AppNavItem[] = [
  { href: "/scheduled", label: "Scheduled" },
  { href: "/drafts", label: "Drafts" },
  { href: "/posted", label: "Posted" },
];

/** The entry to mark as current on `pathname`, or null on a page that has none. */
export function currentNavHref(items: AppNavItem[], pathname: string | null): string | null {
  const path = pathname ?? "";
  const under = (base: string) => path === base || path.startsWith(`${base}/`);
  return items.find((item) => [item.href, ...(item.also ?? [])].some(under))?.href ?? null;
}
