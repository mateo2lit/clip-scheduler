// Return addresses of AI apps. Exact text only; for http addresses on the person's own computer the
// port may differ, because those apps pick a free one each time (OAuth 2.1, 4.1.1).
// Import-free, so it can be tested on its own.

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?(\/[^\s\\?#]*)?(\?[^\s\\#]*)?$/;

export type LoopbackAddress = { host: string; path: string; query: string };

/** The parts of an http address on this computer, without its port; null for anything else. */
export function loopbackAddress(raw: string): LoopbackAddress | null {
  const m = LOOPBACK.exec(raw);
  if (!m || (m[2] !== undefined && !(Number(m[2]) > 0 && Number(m[2]) < 65536))) return null;
  return { host: m[1], path: m[3] ?? "/", query: m[4] ?? "" };
}

/** `raw` when it is a plain https address without a port, a login or a fragment, written the normal way. */
export function httpsAddress(raw: string): URL | null {
  if (!raw.startsWith("https://") || raw.length > 1000 || /[\s\\\x00-\x1f\x7f]/.test(raw)) return null;
  try {
    const u = new URL(raw);
    // Compared as text: rejects dot segments, upper-case hosts, ":443" and look-alikes the browser would rewrite.
    return u.href === raw && !u.port && !u.username && !u.password && !u.hash ? u : null;
  } catch {
    return null;
  }
}

/** Whether the address in a request is one the app registered. */
export function redirectAllowed(asked: unknown, registered: readonly string[]): asked is string {
  if (typeof asked !== "string" || asked.length > 1000) return false;
  if (httpsAddress(asked)) return registered.includes(asked);
  const a = loopbackAddress(asked);
  if (!a) return false;
  return registered.some((r) => {
    const b = loopbackAddress(r);
    return b !== null && a.host === b.host && a.path === b.path && a.query === b.query;
  });
}

/** What the person is told: the host an app returns to, and whether that is their own computer. */
export function returnHost(redirectUri: string): { host: string; loopback: boolean } {
  const local = loopbackAddress(redirectUri);
  return local ? { host: local.host, loopback: true } : { host: new URL(redirectUri).host, loopback: false };
}

/** The address to send the browser back to: the registered one with our answer added to its query. */
export function answerUrl(redirectUri: string, answer: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(answer)) if (v !== null && v !== undefined) q.set(k, v);
  return `${redirectUri}${redirectUri.includes("?") ? "&" : "?"}${q}`;
}
