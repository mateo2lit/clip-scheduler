// The public platform pages (/platforms/<key>), in the order they are listed. Text lives in
// src/lib/i18n/messages; only what is the same in every language belongs here.
// Import-free so tests and the sitemap can use it.

export const PLATFORM_KEYS = [
  "youtube", "tiktok", "instagram", "facebook", "linkedin", "bluesky", "x", "pinterest",
] as const;

export type PlatformKey = (typeof PLATFORM_KEYS)[number];

export function isPlatformKey(value: string): value is PlatformKey {
  return (PLATFORM_KEYS as readonly string[]).includes(value);
}
