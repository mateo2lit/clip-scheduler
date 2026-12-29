// Run: node --test scripts/test-ai-sign-in-fetch.mjs
// Fetching an app's metadata document must never reach a private network (server-side request forgery).
// The real fetcher runs: only the name lookup and, for whole answers, the socket's target are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { loadTs } from "./harness.mjs";
import * as real from "../src/lib/oauth/fetchDocument.ts";

test("addresses that are not public are refused, in every spelling Node may hand over", () => {
  for (const ip of ["127.0.0.1", "127.9.9.9", "0.0.0.0", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.5", "224.0.0.1", "255.255.255.255",
    "::1", "::", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "::ffff:8.8.8.8", "64:ff9b::a9fe:a9fe", "64:ff9b::8.8.8.8", "fe80::1", "fc00::1", "fd00:ec2::254", "ff02::1", "2002:7f00:1::", "2001:0:1::", "2001:db8::1", "100::1", "localhost", "", "1.2.3"]) {
    assert.equal(real.isPublicAddress(ip), false, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "104.18.0.1", "2606:4700::1111", "2a00:1450:4001::1"]) assert.equal(real.isPublicAddress(ip), true, ip);
});

test("only a plain https address of a named host can be an app's id", () => {
  assert.equal(real.clientIdUrl("https://claude.ai/oauth/x")?.href, "https://claude.ai/oauth/x");
  for (const bad of ["http://claude.ai/x", "https://claude.ai", "https://claude.ai/", "https://claude.ai:8443/x", "https://claude.ai:443/x", "https://u:p@claude.ai/x", "https://claude.ai/x#y", "https://claude.ai/x?y=1", "https://claude.ai/a/../x", "https://CLAUDE.ai/x",
    "https://127.0.0.1/x", "https://169.254.169.254/latest/meta-data", "https://[::1]/x", "https://2130706433/x", "https://0x7f000001/x", "https://localhost/x", "https://internal/x", "https://claude.ai\\@evil/x", "https://claude.ai/x y", "https://claude.ai/x\n", "file:///etc/passwd", "ftp://a.b/x", "", null, 5, `https://a.b/${"x".repeat(500)}`]) {
    assert.equal(real.clientIdUrl(bad), null, String(bad));
  }
});

test("an IP address, http or another port is never even tried", async () => {
  for (const u of ["https://127.0.0.1/x", "https://[::1]/x", "https://169.254.169.254/x", "http://claude.ai/x", "https://claude.ai:8443/x"]) await assert.rejects(real.fetchDocument(new URL(u)), /address not allowed/, u);
});

test("with the computer's real name lookup, a name for this computer is refused", async () => {
  await assert.rejects(real.fetchDocument(new URL("https://localhost/x")), /address not allowed/);
});

/** The real module with its own idea of DNS, and with connections (once the lookup allowed them) led to a local server. */
function fetcher(dnsAnswer, port) {
  const asked = [], connected = [];
  const dns = { lookup: (host, opts, cb) => { asked.push([host, opts.all]); const a = dnsAnswer(asked.length); return a instanceof Error ? cb(a) : cb(null, a.map((address) => ({ address, family: net.isIP(address) }))); } };
  const https = { request: (url, opts, onResponse) => http.request({ host: url.hostname, port, path: url.pathname, headers: opts.headers, agent: opts.agent, maxHeaderSize: opts.maxHeaderSize,
    // Node calls the module's lookup at the moment of connecting; what it allows is what gets connected to.
    lookup: (host, o, cb) => opts.lookup(host, o, (err, list, family) => { if (err) return cb(err); connected.push(list); return o.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4, family); }) }, onResponse) };
  const m = loadTs("src/lib/oauth/fetchDocument.ts", { mocks: { "node:dns": dns, "node:https": https, "node:net": net } });
  return { get: (opts) => m.fetchDocument(new URL("https://app.example/doc"), opts), asked, connected };
}

test("a name is refused when any of its addresses is private, also mixed with public ones; nothing is connected", async () => {
  for (const addresses of [["10.0.0.5"], ["169.254.169.254"], ["8.8.8.8", "127.0.0.1"], ["2606:4700::1", "::1"], ["::ffff:10.0.0.1"], []]) {
    const f = fetcher(() => addresses, 1);
    await assert.rejects(f.get(), /address not allowed/, addresses.join());
    assert.equal(f.connected.length, 0);
  }
  await assert.rejects(fetcher(() => new Error("ENOTFOUND"), 1).get(), /ENOTFOUND/);
});

/** A local web server answering with `handler`; gives its port. */
async function serve(t, handler) {
  const seen = [];
  const server = http.createServer((req, res) => { seen.push(req); handler(req, res); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port: server.address().port, seen };
}
const json = (res, body, status = 200, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(body); };

test("DNS that changes its answer: the address that was checked is the one connected to, and there is one lookup", async (t) => {
  const s = await serve(t, (_, res) => json(res, "{}"));
  const f = fetcher((n) => (n === 1 ? ["8.8.8.8"] : ["127.0.0.1"]), s.port);
  await f.get();
  assert.equal(f.asked.length, 1);
  assert.deepEqual(f.connected.flat().map((a) => a.address ?? a), ["8.8.8.8"]);
  await assert.rejects(f.get(), /address not allowed/, "the next fetch looks it up, and checks it, again");
});

test("a good answer comes back with its cache time; redirects, other answers and other types are refused", async (t) => {
  let answer;
  const s = await serve(t, (req, res) => answer(req, res));
  const get = (opts) => fetcher(() => ["8.8.8.8"], s.port).get(opts);
  answer = (_, res) => json(res, '{"a":1}', 200, { "cache-control": "max-age=60", "x-big": "h".repeat(13_000) });
  assert.deepEqual(JSON.parse(JSON.stringify(await get())), { json: { a: 1 }, cacheControl: "max-age=60" });
  assert.equal(s.seen[0].headers.cookie, undefined);
  answer = (_, res) => json(res, "{}", 200, { "content-type": "application/client-metadata+json; charset=utf-8" });
  await get();
  const before = s.seen.length;
  answer = (_, res) => json(res, "{}", 302, { location: "http://169.254.169.254/latest/meta-data" });
  await assert.rejects(get(), /status 302/);
  assert.equal(s.seen.length, before + 1, "the redirect is not followed");
  for (const status of [204, 206, 301, 401, 404, 500]) { answer = (_, res) => json(res, "", status); await assert.rejects(get(), new RegExp(`status ${status}`)); }
  for (const type of ["text/html", "application/jsonp", "text/json", ""]) { answer = (_, res) => json(res, "{}", 200, { "content-type": type }); await assert.rejects(get(), /not json/, type); }
  answer = (_, res) => json(res, "{nope");
  await assert.rejects(get(), /not json/);
});

test("too much and too slow are cut off", async (t) => {
  let answer;
  const s = await serve(t, (req, res) => answer(req, res));
  const get = (opts) => fetcher(() => ["8.8.8.8"], s.port).get(opts);
  answer = (_, res) => json(res, JSON.stringify({ a: "x".repeat(20_000) }));
  await assert.rejects(get(), /too large/);
  let sent = 0;
  answer = (_, res) => { res.writeHead(200, { "content-type": "application/json" }); const id = setInterval(() => { sent++; res.write(" ".repeat(1000)); }, 5); res.on("close", () => clearInterval(id)); };
  await assert.rejects(get(), /too large/, "without a length, and without an end");
  assert.ok(sent < 200);
  answer = () => {}; // never answers
  let started = Date.now();
  await assert.rejects(get({ timeoutMs: 150 }), /timeout/);
  assert.ok(Date.now() - started < 3000);
  answer = (_, res) => { res.writeHead(200, { "content-type": "application/json" }); const id = setInterval(() => res.write(" "), 20); res.on("close", () => clearInterval(id)); };
  started = Date.now();
  await assert.rejects(get({ timeoutMs: 200 }), "a trickle does not keep it open");
  assert.ok(Date.now() - started < 3000);
});
