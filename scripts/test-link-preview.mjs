// Run: node --test scripts/test-link-preview.mjs
// Link previews: what is read from a page, how long that may take, and which addresses are fetched.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { loadTs, callRoute, nextServer } from "./harness.mjs";

const lib = loadTs("src/lib/linkPreview.ts", { mocks: { "node:net": net } });
const parse = (html) => ({ ...lib.parsePageMeta(html) });

test("title, description and image are read however the tag is written", () => {
  assert.deepEqual(parse(`<head><title>Plain</title>
    <meta property="og:title" content="A > B's page"><META content='Text "here"' name='og:description' />
    <meta data-x=1 property=og:image content=https://e.com/i.png></head>`),
  { title: "A > B's page", description: 'Text "here"', image: "https://e.com/i.png" });
  assert.deepEqual(parse(`<title data-a="b">\n Plain title </title><meta name="description" content="x"><metadata property="og:title" content="no">`),
    { title: "Plain title", description: null, image: null });
  assert.equal(parse(`<meta property="og:title" content="first"><meta property="og:title" content="second">`).title, "first");
  assert.deepEqual(parse(""), { title: null, description: null, image: null });
  assert.equal(parse(`<meta property="og:title" content="never closed`).title, null);
});

test("reading takes about as long as the page is big, whatever is in it", () => {
  const size = 1_000_000; // 20 times what the route reads
  for (const part of ['<meta property="og:title" ', "<meta ", '<meta a="', "<meta property='og:title' content=", "<title", "<title>", "<meta property=\"og:title\" content='x' "]) {
    const html = part.repeat(Math.ceil(size / part.length));
    const started = performance.now();
    lib.parsePageMeta(html);
    const ms = performance.now() - started;
    assert.ok(ms < 2000, `${part}: ${Math.round(ms)} ms`);
  }
});

test("only public addresses count as public", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "example.com", ""]) assert.equal(lib.isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(lib.isPrivateAddress(ip), false, ip);
});

const page = (html, headers = {}) => new Response(html, { headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const redirect = (location) => new Response(null, { status: 302, headers: { location } });

/** `sites` maps a URL to an answer; `dns` a host to its addresses (default: a public one). */
async function preview(url, { sites = {}, dns = {}, signedIn = true, timeoutMs } = {}) {
  const fetched = [];
  const refused = Response.json({ ok: false, error: "Missing Authorization token" }, { status: 401 });
  const lookup = async (host) => (typeof dns[host] === "function" ? dns[host]() : (dns[host] ?? ["93.184.216.34"]).map((address) => ({ address })));
  const realSetTimeout = globalThis.setTimeout;
  if (timeoutMs) globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms === 5000 ? timeoutMs : ms, ...a);
  try {
    const route = loadTs("src/app/api/link-preview/route.ts", {
      mocks: { "next/server": nextServer, "node:net": net, "node:dns/promises": { lookup },
        "@/lib/teamAuth": { getSessionUser: async () => (signedIn ? { ok: true, user: { id: "u" } } : { ok: false, error: refused }) } },
      fetch: async (target, options) => {
        fetched.push(target);
        assert.equal(options.redirect, "manual");
        const site = sites[target];
        if (!site) throw new Error(`unexpected fetch ${target}`);
        return typeof site === "function" ? site(options.signal) : site;
      },
    });
    const res = await callRoute(route.GET, { url: `https://clipdash.test/api/link-preview?url=${encodeURIComponent(url)}` });
    return { ...res, fetched };
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
}

test("a page's preview, also behind redirects", async () => {
  const r = await preview("https://www.a.com/x", { sites: {
    "https://www.a.com/x": redirect("/y"), "https://www.a.com/y": redirect("https://b.com/"), "https://b.com/": page(`<meta property="og:title" content="B">`),
  } });
  assert.equal(r.status, 200);
  assert.deepEqual({ ...r.body }, { title: "B", description: "", image: null, domain: "a.com" });
  assert.match(r.headers.get("cache-control"), /^private/);
});

test("it needs a sign-in, and fetches nothing without one", async () => {
  const r = await preview("https://a.com/", { signedIn: false });
  assert.equal(r.status, 401);
  assert.deepEqual(r.fetched, []);
});

test("addresses off the public internet are refused, directly, by name or after a redirect", async () => {
  for (const url of ["http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/latest", "http://2130706433/", "ftp://a.com/"]) {
    const r = await preview(url);
    assert.equal(r.status, 400, url);
    assert.deepEqual(r.fetched, []);
  }
  const named = await preview("https://inside.com/", { dns: { "inside.com": ["93.184.216.34", "10.0.0.5"] } });
  assert.deepEqual([named.status, named.fetched], [400, []]);
  for (const to of ["http://10.0.0.5/", "file:///etc/passwd"]) {
    const r = await preview("https://a.com/", { sites: { "https://a.com/": redirect(to) } });
    assert.deepEqual([r.status, r.fetched], [400, ["https://a.com/"]], to);
  }
  const loop = await preview("https://a.com/", { sites: { "https://a.com/": () => redirect("https://a.com/") } });
  assert.equal(loop.status, 502);
  assert.ok(loop.fetched.length <= 6);
});

test("one time limit covers the lookup, the answer and the body", async () => {
  const drip = () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode("<title>")); }, // and then nothing more
  }), { headers: { "content-type": "text/html" } });
  const never = () => new Promise(() => {});
  for (const opts of [{ sites: { "https://a.com/": drip } }, { sites: { "https://a.com/": never } }, { dns: { "a.com": never } }]) {
    const started = Date.now();
    const r = await preview("https://a.com/", { ...opts, timeoutMs: 100 });
    assert.equal(r.status, 504);
    assert.ok(Date.now() - started < 3000);
  }
});

test("only the start of a big page is read", async () => {
  let sent = 0;
  const endless = () => new Response(new ReadableStream({
    pull(c) { sent += 16384; c.enqueue(new TextEncoder().encode(" ".repeat(16384))); },
  }), { headers: { "content-type": "text/html" } });
  const r = await preview("https://a.com/", { sites: { "https://a.com/": endless } });
  assert.equal(r.status, 200);
  assert.equal(r.body.title, "a.com");
  assert.ok(sent <= 16384 * 6, String(sent));
});
