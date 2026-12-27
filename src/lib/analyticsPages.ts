// Where Google Analytics may load. Never where someone connects an AI app: those addresses hold the
// request's id, and that page should run nobody else's code. The same goes for the login pages on the way
// there, whose address carries the way back. Import-free: a client component uses it.
export function analyticsAllowed(pathname: string, search: string): boolean {
  if (pathname === "/oauth" || pathname.startsWith("/oauth/")) return false;
  return ![...new URLSearchParams(search).values()].some((v) => v.startsWith("/oauth/"));
}
