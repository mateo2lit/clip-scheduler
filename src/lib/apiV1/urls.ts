/** The website's base URL, without a trailing slash. */
export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://clipdash.org").replace(/\/+$/, "");
}

export function approvalUrl(groupId: string): string {
  return `${siteUrl()}/approve/${encodeURIComponent(groupId)}`;
}

/** Where posts approved in a chat can still be stopped. Opening it changes nothing. */
export function stopUrl(groupId: string): string {
  return `${approvalUrl(groupId)}/stop`;
}

/** The drop page's token rides in the fragment, so it never reaches server logs. */
export function dropUrl(token: string): string {
  return `${siteUrl()}/drop#${token}`;
}

/** An absolute /api/v1 URL; `path` is relative to /api/v1 ("/uploads/<id>/complete"). */
export function v1Url(path: string): string {
  return `${siteUrl()}/api/v1/${path.replace(/^\/+/, "")}`;
}
