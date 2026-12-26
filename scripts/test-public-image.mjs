// Run: node --test scripts/test-public-image.mjs
// Link pictures for Bluesky posts come from an address the customer gave, so they are only fetched
// from the public internet, only as images, and only up to a size.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { loadTs } from "./harness.mjs";

const HOSTS = { "pics.test": "93.184.216.34", "inside.test": "10.0.0.5" };

async function get(address, answers = {}, max = 1000) {
  const asked = [];
  const { fetchPublicImage } = loadTs("src/lib/publicImage.ts", {
    mocks: {
      "node:net": net,
      "node:dns/promises": { lookup: async (host) => { if (!HOSTS[host]) throw new Error("ENOTFOUND"); return [{ address: HOSTS[host] }]; } },
    },
    fetch: async (url) => { asked.push(url); return answers[url]?.() ?? new Response("", { status: 404 }); },
  });
  return { image: await fetchPublicImage(address, max), asked };
}
const picture = (size, type = "image/png") => () => new Response(new Uint8Array(size), { headers: { "content-type": type } });

test("a normal picture is fetched, also through a redirect", async () => {
  const { image } = await get("https://pics.test/a", { "https://pics.test/a": () => new Response(null, { status: 302, headers: { location: "/b" } }), "https://pics.test/b": picture(10, "image/PNG; charset=x") });
  assert.equal(image.bytes.byteLength, 10);
  assert.equal(image.contentType, "image/png");
});

test("addresses that aren't on the public internet are never asked", async () => {
  for (const url of ["http://127.0.0.1/a", "http://169.254.169.254/", "http://[::1]/", "https://inside.test/a", "file:///etc/hosts", "not a url", "https://nowhere.test/"]) {
    const { image, asked } = await get(url);
    assert.equal(image, null, url);
    assert.deepEqual(asked, [], url);
  }
  const moved = await get("https://pics.test/a", { "https://pics.test/a": () => new Response(null, { status: 302, headers: { location: "http://inside.test/" } }) });
  assert.equal(moved.image, null);
  assert.equal(moved.asked.length, 1);
});

test("only images, and only up to the limit", async () => {
  assert.equal((await get("https://pics.test/a", { "https://pics.test/a": picture(10, "text/html") })).image, null);
  assert.equal((await get("https://pics.test/a", { "https://pics.test/a": picture(10, "image/svg+xml") })).image, null);
  assert.equal((await get("https://pics.test/a", { "https://pics.test/a": picture(1001) })).image, null);
});
