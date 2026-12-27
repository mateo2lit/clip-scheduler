// Fetches an AI app's client metadata document. The address comes from a stranger's request, so the
// fetch must never reach a private network: https on the normal port only, no redirects, and every
// address the name resolves to is checked at the moment of connecting (so DNS cannot answer one thing
// to the check and another to the connection). Limits: 10 KB of body, 64 KB of headers, 5 seconds.
// Node built-ins only, so it can be tested on its own.
import dns from "node:dns";
import https from "node:https";
import net from "node:net";

const blockList = (subnets: ReadonlyArray<readonly [string, number]>, type: "ipv4" | "ipv6") => {
  const list = new net.BlockList();
  for (const [address, prefix] of subnets) list.addSubnet(address, prefix, type);
  return list;
};
/** Private, local, shared, documentation, benchmark, multicast and reserved ranges (RFC 6890). */
const PRIVATE_V4 = blockList([
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
], "ipv4");
/** Only ordinary public addresses (2000::/3), minus the ranges that carry another address inside. */
const PUBLIC_V6 = blockList([["2000::", 3]], "ipv6");
const PRIVATE_V6 = blockList([["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]], "ipv6");

export function isPublicAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return !PRIVATE_V4.check(ip, "ipv4");
  if (version === 6) return PUBLIC_V6.check(ip, "ipv6") && !PRIVATE_V6.check(ip, "ipv6");
  return false;
}

/** A client_id that is a metadata address, as a URL; null when it is not a plain https address of a named host. */
export function clientIdUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 500 || !raw.startsWith("https://") || /[\s\\\x00-\x1f\x7f]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  // href === raw also rejects dot segments, upper-case hosts and ":443".
  if (u.href !== raw || u.port || u.username || u.password || u.hash || u.search || u.pathname === "/") return null;
  return isIpHost(u.hostname) || !u.hostname.includes(".") ? null : u;
}

const isIpHost = (hostname: string) => net.isIP(hostname.replace(/^\[|\]$/g, "")) !== 0;

type LookupDone = (err: Error | null, address?: unknown, family?: number) => void;

/** The connection's own name lookup: refuses the whole name when any of its addresses is not public. */
function publicLookup(host: string, options: { all?: boolean }, done: LookupDone): void {
  dns.lookup(host, { all: true, verbatim: true }, (err, list) => {
    if (err) return done(err);
    if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) return done(new Error("address not allowed"));
    return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
  });
}

export type FetchedDocument = { json: unknown; cacheControl: string | null };

export function fetchDocument(url: URL, { maxBytes = 10_240, timeoutMs = 5_000 }: { maxBytes?: number; timeoutMs?: number } = {}): Promise<FetchedDocument> {
  return new Promise((resolve, reject) => {
    // A host that is an IP address would be connected to without any lookup.
    if (url.protocol !== "https:" || url.port !== "" || isIpHost(url.hostname)) return reject(new Error("address not allowed"));
    const req = https.request(
      url,
      {
        method: "GET",
        agent: false, // never a kept-open connection from an earlier lookup
        lookup: publicLookup as never,
        maxHeaderSize: 65_536,
        headers: { accept: "application/json", "user-agent": "ClipDash-OAuth/1.0" },
      },
      (res) => {
        const refuse = (reason: string) => {
          res.destroy();
          reject(new Error(reason));
        };
        if (res.statusCode !== 200) return refuse(`status ${res.statusCode}`); // so no redirect is ever followed
        if (!/^application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/i.test(res.headers["content-type"] ?? "")) return refuse("not json");
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) return refuse("too large");
          parts.push(chunk);
        });
        res.on("end", () => {
          try {
            resolve({ json: JSON.parse(Buffer.concat(parts).toString("utf8")), cacheControl: res.headers["cache-control"] ?? null });
          } catch {
            reject(new Error("not json"));
          }
        });
        res.on("error", reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("timeout")), timeoutMs); // the whole request, not each step
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end();
  });
}
