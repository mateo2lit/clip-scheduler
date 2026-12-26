import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/teamAuth";
import { isPrivateAddress, parsePageMeta } from "@/lib/linkPreview";

export const runtime = "nodejs";
export const maxDuration = 15;

/** For everything: finding the host, redirects, and reading the page. */
const TIMEOUT_MS = 5000;
/** OG tags are in <head>, so the start of the page is enough. */
const MAX_BYTES = 50 * 1024;
const MAX_REDIRECTS = 5;

class NotAllowedError extends Error {}

/** Refuses anything but a web address on the public internet. */
async function checkUrl(url: URL): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new NotAllowedError();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new NotAllowedError();
}

/** Fetches a page, checking every address it redirects to before going there. */
async function fetchPage(start: URL, signal: AbortSignal): Promise<Response> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await checkUrl(url);
    signal.throwIfAborted();
    const res = await fetch(url.href, {
      headers: {
        // Many sites return OG data for this well-known crawler UA
        "User-Agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "manual",
      signal,
    });
    const location = res.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(res.status) || !location) return res;
    res.body?.cancel().catch(() => {});
    url = new URL(location, url);
  }
  throw new Error("Too many redirects");
}

/** The first MAX_BYTES of the page. */
async function readStart(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let bytesRead = 0;
  while (bytesRead < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    bytesRead += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString("utf-8");
}

/** Rejects when the signal fires, whatever the work is waiting for (a DNS lookup can't be aborted). */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    work.then(resolve, reject);
  });
}

export async function GET(req: Request) {
  // Only the composer uses this, and it sends the session.
  const session = await getSessionUser(req);
  if (!session.ok) return session.error;

  const url = new URL(req.url).searchParams.get("url");

  if (!url) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400 });
  }

  // Validate URL shape
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return NextResponse.json({ error: "Only http/https URLs are supported" }, { status: 400 });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const load = async () => {
    const res = await fetchPage(parsed, controller.signal);
    if (!res.ok) {
      return NextResponse.json({ error: `Fetch failed: ${res.status}` }, { status: 502 });
    }

    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/html")) {
      return NextResponse.json({ error: "URL does not return HTML" }, { status: 422 });
    }

    const meta = parsePageMeta(await readStart(res));
    return NextResponse.json(
      {
        title: meta.title || parsed.hostname,
        description: meta.description || "",
        image: meta.image,
        domain: parsed.hostname.replace(/^www\./, ""),
      },
      { headers: { "Cache-Control": "private, max-age=3600" } }
    );
  };

  try {
    return await untilAborted(load(), controller.signal);
  } catch (e: any) {
    if (e instanceof NotAllowedError) {
      return NextResponse.json({ error: "URL not allowed" }, { status: 400 });
    }
    if (controller.signal.aborted) {
      return NextResponse.json({ error: "Request timed out" }, { status: 504 });
    }
    return NextResponse.json({ error: "Failed to fetch URL" }, { status: 502 });
  } finally {
    clearTimeout(timeout);
    // Stops a page that is still being sent, whichever way this ended.
    controller.abort();
  }
}
