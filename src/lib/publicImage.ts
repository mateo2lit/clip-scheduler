import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPrivateAddress } from "./linkPreview";

const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

async function isPublic(url: URL): Promise<boolean> {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  return addresses.length > 0 && !addresses.some(isPrivateAddress);
}

/**
 * Fetches a picture from an address a customer gave: only from the public internet (every redirect
 * is checked before it is followed), only common image types, and no more than `maxBytes`. Null when
 * any of that isn't so, or on any error.
 */
export async function fetchPublicImage(address: string, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let url = new URL(address);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!(await isPublic(url))) return null;
      const res = await fetch(url.href, { redirect: "manual", signal: controller.signal });
      const location = res.headers.get("location");
      if ([301, 302, 303, 307, 308].includes(res.status) && location) {
        res.body?.cancel().catch(() => {});
        url = new URL(location, url);
        continue;
      }
      const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!res.ok || !res.body || !IMAGE_TYPES.includes(contentType)) return null;

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) return null;
        chunks.push(value);
      }
      return { bytes: new Uint8Array(Buffer.concat(chunks)), contentType };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    // Also ends a download that was given up on.
    controller.abort();
  }
}
