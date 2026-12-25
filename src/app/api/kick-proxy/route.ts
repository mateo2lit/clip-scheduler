import { getWorkerSecret } from "@/lib/workerSecret";
import { importSourcePlatform, isKickMediaUrl } from "@/lib/blockedImportHosts";

export const runtime = "edge";

// Every link this returns is scraped from Kick's API or a web page, and the import route
// signs it or hands it to the runner, so only links on Kick's own CDN are ever returned.
const kickMedia = (url: unknown): string | null => {
  if (typeof url !== "string") return null;
  const cleaned = url.replace(/\\\//g, "/");
  return isKickMediaUrl(cleaned) ? cleaned : null;
};

// The links this route fetches are built from the clip id, so it may only be a plain id.
const CLIP_ID = /^[A-Za-z0-9_-]+$/;

/** JSON only, and never read as anything else: titles in it come from Kick. */
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const clipId = searchParams.get("clipId");
  const pageUrl = searchParams.get("url");

  // The secret comes in a header only: query strings end up in request logs.
  const secret = getWorkerSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || auth !== `Bearer ${secret}`) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }
  if (!clipId) {
    return json({ ok: false, error: "clipId required" }, 400);
  }
  if (!CLIP_ID.test(clipId)) {
    return json({ ok: false, error: "clipId is not valid" }, 400);
  }
  // Only ever fetch a page on kick.com (or a subdomain), judged by the parsed host.
  if (pageUrl && importSourcePlatform(pageUrl) !== "kick") {
    return json({ ok: false, error: "url must be a kick.com link" }, 400);
  }

  const browserHeaders: HeadersInit = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    Accept: "application/json, text/html, */*",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: "https://kick.com/",
    Origin: "https://kick.com",
  };

  // Strip "clip_" prefix if present — some API versions want just the ULID
  const bareId = clipId.replace(/^clip_/i, "");

  // Try JSON API variants
  for (const apiUrl of [
    `https://kick.com/api/v2/clips/${clipId}`,
    `https://kick.com/api/v2/clips/${bareId}`,
    `https://kick.com/api/v1/clips/${clipId}`,
  ]) {
    try {
      const res = await fetch(apiUrl, {
        headers: { ...browserHeaders, Accept: "application/json" },
      });
      if (res.ok) {
        const d = await res.json() as any;
        // Check top-level and common nested structures
        const clip_url = kickMedia(
          d.clip_url ?? d.video_url ?? d.url ?? d.source ??
          d.data?.clip_url ?? d.data?.video_url ??
          d.clip?.clip_url ?? d.clip?.video_url ?? null
        );
        if (clip_url) {
          return json({ ok: true, clip_url, title: d.title ?? d.data?.title ?? null, duration: d.duration ?? d.data?.duration ?? null, source: "api" });
        }
      }
    } catch {}
  }

  // Try page HTML: the pages built from the clip id first, then the caller's page link.
  // The caller's link is fetched as is, never through a redirect, so a redirect on
  // kick.com can't send this server anywhere else; a redirect counts as no result.
  const htmlUrls: { url: string; redirect: RequestRedirect }[] = [
    { url: `https://kick.com/clips/${clipId}`, redirect: "follow" },
    { url: `https://kick.com/clips/${bareId}`, redirect: "follow" },
    ...(pageUrl ? [{ url: pageUrl, redirect: "manual" as const }] : []),
  ];

  for (const { url: targetUrl, redirect } of htmlUrls) {
    try {
      const res = await fetch(targetUrl, { headers: { ...browserHeaders, Accept: "text/html,*/*" }, redirect });
      if (!res.ok || res.type === "opaqueredirect") continue;
      const html = await res.text();

      // __NEXT_DATA__
      const ndMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (ndMatch) {
        try {
          const data = JSON.parse(ndMatch[1]) as any;
          const pp = data?.props?.pageProps ?? {};
          const clip = pp.clip ?? pp.data?.clip ?? pp.clipData ?? null;
          const clip_url = kickMedia(clip?.clip_url ?? clip?.video_url ?? clip?.url ?? null);
          if (clip_url) {
            return json({ ok: true, clip_url, title: clip?.title ?? null, duration: clip?.duration ?? null, source: "html_next" });
          }
        } catch {}
      }

      // OG video tag
      const ogMatch = html.match(/<meta[^>]+(?:property="og:video(?::url)?"[^>]+content|content[^>]+property="og:video(?::url)?")[^>]*>/i);
      if (ogMatch) {
        const ogUrl = kickMedia(ogMatch[0].match(/content="([^"]+)"/)?.[1]);
        if (ogUrl) {
          return json({ ok: true, clip_url: ogUrl, title: null, duration: null, source: "html_og" });
        }
      }

      // Raw regex scan for clip_url field: the first one on Kick's CDN
      for (const rawMatch of html.matchAll(/"clip_url"\s*:\s*"(https?:[^"]+)"/g)) {
        const rawUrl = kickMedia(rawMatch[1]);
        if (rawUrl) {
          return json({ ok: true, clip_url: rawUrl, title: null, duration: null, source: "html_raw" });
        }
      }

      // Broadest fallback: the first .mp4 URL on Kick's CDN (pages also carry user-written links)
      for (const mp4Match of html.matchAll(/https:\/\/[^"' ]*(?:kick\.com|clipdash|vod\.|clips\.|media\.)[^"' ]*\.mp4[^"' ]*/g)) {
        const mp4Url = kickMedia(mp4Match[0]);
        if (mp4Url) {
          return json({ ok: true, clip_url: mp4Url, title: null, duration: null, source: "html_mp4" });
        }
      }

    } catch {}
  }

  return json({ ok: false, error: "Could not retrieve clip info" }, 502);
}
