import { NextRequest } from "next/server";
import { verifyKickVideoProxyParams } from "@/lib/kickProxySignature";
import { getWorkerSecret } from "@/lib/workerSecret";
import { isKickMediaUrl } from "@/lib/blockedImportHosts";

export const runtime = "nodejs";
export const maxDuration = 300;

// Streams a Kick CDN video URL through Vercel so GitHub Actions can download it.
// GitHub Actions datacenter IPs are blocked by Kick's Cloudflare CDN; Vercel IPs are not.
// Links are signed per URL (see kickProxySignature.ts) because runner logs are public;
// WORKER_SECRET itself is never accepted here.

const MAX_REDIRECTS = 3;

function mediaType(url: string): string {
  const path = new URL(url).pathname.toLowerCase();
  if (path.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (path.endsWith(".ts")) return "video/mp2t";
  return "video/mp4";
}

/** Follows redirects one at a time and only within Kick's own CDN; null when one leaves it. */
async function fetchFromKick(startUrl: string, init: RequestInit): Promise<Response | null> {
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isKickMediaUrl(url)) return null;
    const res = await fetch(url, { ...init, redirect: "manual" });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) return res;
    await res.body?.cancel().catch(() => {});
    try {
      url = new URL(location, url).href;
    } catch {
      return null;
    }
  }
  return null;
}

async function proxyKick(req: NextRequest, method: "GET" | "HEAD") {
  const verified = getWorkerSecret()
    ? verifyKickVideoProxyParams(req.nextUrl.searchParams)
    : null;
  if (!verified?.ok) {
    return new Response("Unauthorized", { status: 403 });
  }
  const url = verified.url;
  // Defence in depth: even a validly signed link is only fetched from Kick's own CDN.
  if (!isKickMediaUrl(url)) {
    return new Response("URL not allowed", { status: 403 });
  }

  const upstreamHeaders: HeadersInit = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Referer": "https://kick.com/",
    "Origin": "https://kick.com",
  };

  const range = req.headers.get("range");
  if (range) (upstreamHeaders as Record<string, string>)["Range"] = range;

  const res = await fetchFromKick(url, { method, headers: upstreamHeaders });
  if (!res) {
    return new Response("Kick CDN redirected somewhere that isn't allowed", { status: 502 });
  }

  if (!res.ok && res.status !== 206) {
    return new Response(`Kick CDN returned ${res.status}`, { status: 502 });
  }

  const headers = new Headers();
  // Always a video (or playlist) download: the type comes from the link, never from the other side.
  headers.set("Content-Type", mediaType(url));
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Disposition", "attachment");
  headers.set("Accept-Ranges", "bytes");
  const contentLength = res.headers.get("content-length");
  if (contentLength) headers.set("Content-Length", contentLength);
  const contentRange = res.headers.get("content-range");
  if (contentRange) headers.set("Content-Range", contentRange);

  if (method === "HEAD") {
    return new Response(null, { status: res.status, headers });
  }

  if (!res.body) {
    return new Response("No body from Kick CDN", { status: 502 });
  }

  return new Response(res.body, { status: res.status, headers });
}

export async function GET(req: NextRequest) {
  return proxyKick(req, "GET");
}

export async function HEAD(req: NextRequest) {
  return proxyKick(req, "HEAD");
}
