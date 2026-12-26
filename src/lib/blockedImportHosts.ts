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

// Where a resolved Kick clip may be downloaded from (the link kick-proxy finds, which the server
// signs for kick-video-proxy or hands to the runner). clips.kick.com is the only Kick media host
// this codebase has seen: Kick clip CDN links are on clips.kick.com via CloudFront (commit c5afdbd,
// and the comments in src/app/api/imports/route.ts and import-clip.yml). Add a host here only once
// a real Kick clip has been seen to resolve to it.
export const KICK_MEDIA_HOSTS = ["clips.kick.com"] as const;

// Which source each supported host is stored as in import_jobs.source_platform.
const SUPPORTED_IMPORT_PLATFORMS = {
  "twitch.tv": "twitch",
  "kick.com": "kick",
  "reddit.com": "reddit",
  "vimeo.com": "vimeo",
} as const;

export type ImportSourcePlatform = (typeof SUPPORTED_IMPORT_PLATFORMS)[keyof typeof SUPPORTED_IMPORT_PLATFORMS];

function normalizeHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower.endsWith(".") ? lower.slice(0, -1) : lower;
}

/** The listed host that `hostname` equals or is a subdomain of (case-insensitive, one trailing dot ignored). */
export function matchImportHost<T extends string>(hostname: string, hosts: readonly T[]): T | null {
  const host = normalizeHost(hostname);
  return hosts.find((h) => host === h || host.endsWith("." + h)) ?? null;
}

function parseHttpUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : null;
  } catch {
    return null;
  }
}

export function isBlockedImportHost(hostname: string): boolean {
  return matchImportHost(hostname, BLOCKED_IMPORT_HOSTS) !== null;
}

/** True when the URL's host is blocked, or when the URL does not parse. */
export function isBlockedImportUrl(url: string): boolean {
  try {
    return isBlockedImportHost(new URL(url).hostname);
  } catch {
    return true;
  }
}

/** The source of an http(s) URL whose host is a supported import host or a subdomain of one; null otherwise. */
export function importSourcePlatform(url: string): ImportSourcePlatform | null {
  const parsed = parseHttpUrl(url);
  const host = parsed ? matchImportHost(parsed.hostname, SUPPORTED_IMPORT_HOSTS) : null;
  return host ? SUPPORTED_IMPORT_PLATFORMS[host] : null;
}

/** True only for an http(s) URL whose host is a supported import source or a subdomain of one. */
export function isSupportedImportUrl(url: string): boolean {
  return importSourcePlatform(url) !== null;
}

/** True only for an https URL on Kick's own media CDN (KICK_MEDIA_HOSTS) that is not on a blocked host. */
export function isKickMediaUrl(url: string): boolean {
  const parsed = parseHttpUrl(url);
  if (!parsed || parsed.protocol !== "https:" || isBlockedImportHost(parsed.hostname)) return false;
  return matchImportHost(parsed.hostname, KICK_MEDIA_HOSTS) !== null;
}
