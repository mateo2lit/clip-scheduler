import { BlockList, isIP } from "node:net";

/** The title, description and image a page gives for link previews. Null where it gives none. */
export type PageMeta = { title: string | null; description: string | null; image: string | null };

const PROPERTIES = { "og:title": "title", "og:description": "description", "og:image": "image" } as const;
const MAX_VALUE_LENGTH = 2000;

const isSpace = (c: string) => c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f";

/**
 * The attributes of the tag whose name ends at `pos`, and where the tag ends. Reads each character
 * once and the caller goes on from `end`, so the time grows with the length of the page only.
 */
function readAttributes(html: string, pos: number): { attributes: Map<string, string>; end: number } {
  const attributes = new Map<string, string>();
  let i = pos;
  while (i < html.length && html[i] !== ">") {
    if (isSpace(html[i]) || html[i] === "/" || html[i] === "=") {
      i++;
      continue;
    }
    const nameStart = i;
    while (i < html.length && !isSpace(html[i]) && html[i] !== "=" && html[i] !== ">" && html[i] !== "/") i++;
    const name = html.slice(nameStart, i).toLowerCase();
    while (i < html.length && isSpace(html[i])) i++;
    let value = "";
    if (html[i] === "=") {
      i++;
      while (i < html.length && isSpace(html[i])) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        // The rest of the page would belong to this value
        if (close === -1) return { attributes, end: html.length };
        value = html.slice(i + 1, close);
        i = close + 1;
      } else {
        const valueStart = i;
        while (i < html.length && !isSpace(html[i]) && html[i] !== ">") i++;
        value = html.slice(valueStart, i);
      }
    }
    if (!attributes.has(name)) attributes.set(name, value);
  }
  return { attributes, end: i };
}

export function parsePageMeta(html: string): PageMeta {
  const meta: PageMeta = { title: null, description: null, image: null };
  const tag = /<meta(?=[\s/])/gi;
  for (let found = tag.exec(html); found; found = tag.exec(html)) {
    const { attributes, end } = readAttributes(html, tag.lastIndex);
    tag.lastIndex = end;
    const content = attributes.get("content");
    if (!content) continue;
    for (const label of [attributes.get("property"), attributes.get("name")]) {
      const field = PROPERTIES[label?.toLowerCase() as keyof typeof PROPERTIES];
      if (field && meta[field] === null) meta[field] = content.slice(0, MAX_VALUE_LENGTH);
    }
  }
  return { ...meta, title: meta.title ?? parseTitle(html) };
}

function parseTitle(html: string): string | null {
  const open = html.search(/<title[\s>]/i);
  const start = open === -1 ? -1 : html.indexOf(">", open) + 1;
  if (start <= 0) return null;
  const end = html.indexOf("<", start);
  return end === -1 ? null : html.slice(start, end).trim().slice(0, MAX_VALUE_LENGTH) || null;
}

const PRIVATE = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 127], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) PRIVATE.addSubnet(network, prefix, "ipv6");

/** True for an address that isn't on the public internet, and for anything that isn't an address. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  // An IPv4 address written as IPv6 is judged as the IPv4 address
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (mapped) {
    const n = parseInt(mapped[1], 16) * 65536 + parseInt(mapped[2], 16);
    return isPrivateAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
  }
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (dotted) return isPrivateAddress(dotted[1]);
  return PRIVATE.check(address, family === 6 ? "ipv6" : "ipv4");
}
