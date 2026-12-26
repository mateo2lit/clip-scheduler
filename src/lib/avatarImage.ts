/**
 * Fetching a profile picture on behalf of a browser: which hosts it may come from, which image
 * types are passed on, and the headers it is served with. Used where a picture from another site
 * is answered from our own address, so what comes back must only ever be a plain image.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-avatar-proxy.mjs).
 */

/** Exact hosts the connected platforms serve profile pictures from. */
const AVATAR_HOSTS = new Set([
  // YouTube channel pictures
  "yt3.ggpht.com",
  "yt3.googleusercontent.com",
  "lh3.googleusercontent.com",
  "lh4.googleusercontent.com",
  "lh5.googleusercontent.com",
  "lh6.googleusercontent.com",
  // Facebook: the stable /<page>/picture link, and one of the places it redirects to
  "graph.facebook.com",
  "platform-lookaside.fbsbx.com",
  // Bluesky
  "cdn.bsky.app",
  // X: uploaded pictures, and the default one
  "pbs.twimg.com",
  "abs.twimg.com",
  // Pinterest
  "i.pinimg.com",
  "s.pinimg.com",
]);

/**
 * CDNs whose host names change by region and over time (p16-sign-va…, scontent-lax3-1…), so the
 * domain is listed instead. Only for domains where every host is run by the platform itself.
 */
const AVATAR_CDN_DOMAINS = [
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "tiktokcdn-eu.com",
  "cdninstagram.com",
  "fbcdn.net",
  "licdn.com",
];

/** Never SVG or anything else a browser could run as a page. */
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;

export function isAllowedAvatarUrl(url: URL): boolean {
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  // The Graph API host answers much more than pictures.
  if (host === "graph.facebook.com") return /^\/(?:v\d+\.\d+\/)?[\w.-]+\/picture$/.test(url.pathname);
  return AVATAR_HOSTS.has(host) || AVATAR_CDN_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

/** The type to serve an upstream picture as, or null when it isn't one we pass on. */
export function avatarImageType(contentType: string | null): string | null {
  const type = (contentType ?? "image/jpeg").split(";")[0].trim().toLowerCase();
  const known = type === "image/jpg" ? "image/jpeg" : type;
  return IMAGE_TYPES.has(known) ? known : null;
}

export function avatarHeaders(contentType: string, cacheControl: string): Record<string, string> {
  return {
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": "inline",
  };
}

export type AvatarResult =
  | { ok: true; body: ArrayBuffer; contentType: string }
  | { ok: false; status: 403 | 422 | 502; reason: string };

const refuse = (status: 403 | 422 | 502, reason: string): AvatarResult => ({ ok: false, status, reason });

/** Reads a body, giving up as soon as it passes `limit`. */
async function readUpTo(res: Response, limit: number): Promise<ArrayBuffer | null> {
  if (Number(res.headers.get("content-length")) > limit) return null;
  if (!res.body) return new ArrayBuffer(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const body = new ArrayBuffer(size);
  const bytes = new Uint8Array(body);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Fetches a profile picture. Redirects are followed one at a time, only to allowed hosts. */
export async function fetchAvatar(rawUrl: string, fetchImpl: typeof fetch = fetch): Promise<AvatarResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let url = new URL(rawUrl);
    for (let hop = 0; ; hop++) {
      if (!isAllowedAvatarUrl(url)) return refuse(403, "URL not allowed");
      const res = await fetchImpl(url.toString(), {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ClipDash/1.0)", Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif" },
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!location || hop >= MAX_REDIRECTS) return refuse(502, "Upstream error");
        url = new URL(location, url);
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return refuse(502, "Upstream error");
      }

      const contentType = avatarImageType(res.headers.get("content-type"));
      if (!contentType) {
        await res.body?.cancel().catch(() => {});
        return refuse(422, "Not an image");
      }
      const body = await readUpTo(res, MAX_AVATAR_BYTES);
      return body ? { ok: true, body, contentType } : refuse(422, "Image too large");
    }
  } catch {
    return refuse(502, "Fetch failed");
  } finally {
    clearTimeout(timer);
  }
}
