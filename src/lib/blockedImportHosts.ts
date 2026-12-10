// Which links the clip import accepts. Import-free so tests can load it directly.
// The server must never fetch from these platforms (YouTube API approval, platform terms), so a link
// is matched on its exact host or a subdomain of it, never on text that merely appears in the URL.

export const BLOCKED_IMPORT_HOSTS = [
  "youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "tiktok.com",
  "instagram.com",
  "facebook.com",
  "fb.watch",
  "x.com",
  "twitter.com",
  "t.co",
] as const;

export const BLOCKED_IMPORT_MESSAGE =
  "Links from YouTube, TikTok, Instagram, Facebook or X can't be imported. Upload the video file instead.";

export const SUPPORTED_IMPORT_HOSTS = ["twitch.tv", "kick.com", "reddit.com", "vimeo.com"] as const;

export const UNSUPPORTED_IMPORT_MESSAGE =
  "Only Twitch, Kick, Reddit and Vimeo links can be imported. Upload the video file instead.";

function normalizeHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower.endsWith(".") ? lower.slice(0, -1) : lower;
}

function matchesHost(hostname: string, hosts: readonly string[]): boolean {
  const host = normalizeHost(hostname);
  return hosts.some((h) => host === h || host.endsWith("." + h));
}

export function isBlockedImportHost(hostname: string): boolean {
  return matchesHost(hostname, BLOCKED_IMPORT_HOSTS);
}

/** True when the URL's host is blocked, or when the URL does not parse. */
export function isBlockedImportUrl(url: string): boolean {
  try {
    return isBlockedImportHost(new URL(url).hostname);
  } catch {
    return true;
  }
}

/** True only for an http(s) URL whose host is a supported import source or a subdomain of one. */
export function isSupportedImportUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  return matchesHost(parsed.hostname, SUPPORTED_IMPORT_HOSTS);
}
