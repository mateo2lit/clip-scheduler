// Run: node --test scripts/test-avatar-proxy.mjs
// /api/avatar-proxy only passes on plain pictures from the hosts our platforms keep avatars on.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as avatar from "../src/lib/avatarImage.ts";
import { loadModule, fakeDb } from "./harness.mjs";

const realNextServer = createRequire(import.meta.url)("next/server");
const PNG = new Uint8Array([137, 80, 78, 71]);

/** Answers each fetch in order and records the addresses. */
function upstream(...responses) {
  const urls = [];
  const fetchImpl = async (url, options) => {
    urls.push(String(url));
    assert.equal(options.redirect, "manual");
    assert.ok(options.signal, "has a time limit");
    const next = responses.shift();
    if (!next) throw new Error(`unexpected fetch of ${url}`);
    return next();
  };
  return { urls, fetchImpl };
}
const image = (type = "image/png", body = PNG, headers = {}) => () => new Response(body, { headers: { "content-type": type, ...headers } });
const redirect = (location) => () => new Response(null, { status: 302, headers: { location } });

const GOOD = [
  "https://yt3.ggpht.com/abc=s88-c-k", "https://yt3.googleusercontent.com/abc=s88", "https://lh3.googleusercontent.com/a/x=s96",
  "https://graph.facebook.com/1234567/picture?type=large", "https://platform-lookaside.fbsbx.com/platform/profilepic/?asid=1",
  "https://scontent-lax3-1.xx.fbcdn.net/v/t39/x.jpg", "https://scontent-iad3-2.cdninstagram.com/v/t51/x.jpg",
  "https://p16-sign-va.tiktokcdn.com/x.jpeg", "https://p19-pu-sign-useast8.tiktokcdn-us.com/x.webp",
  "https://media.licdn.com/dms/image/x", "https://cdn.bsky.app/img/avatar/plain/did/cid@jpeg",
  "https://pbs.twimg.com/profile_images/1/x_normal.jpg", "https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png",
  "https://i.pinimg.com/600x600_R/x.jpg",
];
const BAD = [
  "http://lh3.googleusercontent.com/a", "https://vm.bc.googleusercontent.com/a", "https://googleusercontent.com/a", "https://x.lh3.googleusercontent.com/a",
  "https://lh3.googleusercontent.com:8443/a", "https://user:pw@pbs.twimg.com/a", "https://pbs.twimg.com.example.com/a", "https://eviltiktokcdn.com/a",
  "https://graph.facebook.com/me?access_token=x", "https://graph.facebook.com/v21.0/me/accounts", "https://bsky.app/profile/x",
  "https://localhost/a", "https://169.254.169.254/a", "https://example.com/a.png",
];

test("every platform's picture hosts are allowed over https", () => {
  for (const url of GOOD) assert.ok(avatar.isAllowedAvatarUrl(new URL(url)), url);
});

test("any other host, port, scheme or path is refused without a request", async () => {
  for (const url of BAD) {
    const up = upstream();
    assert.equal((await avatar.fetchAvatar(url, up.fetchImpl)).status, 403, url);
    assert.deepEqual(up.urls, []);
  }
});

test("only jpeg, png, webp, gif and avif are passed on", async () => {
  for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/jpg", "IMAGE/PNG; charset=binary"]) {
    assert.equal((await avatar.fetchAvatar(GOOD[0], upstream(image(type)).fetchImpl)).ok, true, type);
  }
  for (const type of ["image/svg+xml", "image/svg+xml; charset=utf-8", "text/html", "application/xml", "image/x-icon", "image/png+xml"]) {
    assert.equal((await avatar.fetchAvatar(GOOD[0], upstream(image(type)).fetchImpl)).status, 422, type);
  }
});

test("a redirect is followed to an allowed host and nowhere else", async () => {
  const ok = upstream(redirect("https://scontent.xx.fbcdn.net/a.jpg"), image("image/jpeg"));
  assert.equal((await avatar.fetchAvatar(GOOD[3], ok.fetchImpl)).ok, true);
  assert.deepEqual(ok.urls, [GOOD[3], "https://scontent.xx.fbcdn.net/a.jpg"]);

  for (const target of ["https://example.com/a.png", "http://pbs.twimg.com/a.png", "//localhost/a.png"]) {
    const up = upstream(redirect(target));
    assert.equal((await avatar.fetchAvatar(GOOD[3], up.fetchImpl)).status, 403, target);
    assert.equal(up.urls.length, 1);
  }
  const loop = upstream(...Array(9).fill(redirect("/123/picture")));
  assert.equal((await avatar.fetchAvatar(GOOD[3], loop.fetchImpl)).status, 502);
  assert.equal(loop.urls.length, 4);
});

test("a picture over the size limit is dropped, whether or not its size is announced", async () => {
  const announced = upstream(image("image/png", PNG, { "content-length": String(avatar.MAX_AVATAR_BYTES + 1) }));
  assert.equal((await avatar.fetchAvatar(GOOD[0], announced.fetchImpl)).status, 422);
  let sent = 0;
  const endless = () => new Response(new ReadableStream({
    pull(c) { sent += 1024 * 1024; c.enqueue(new Uint8Array(1024 * 1024)); },
  }), { headers: { "content-type": "image/png" } });
  assert.equal((await avatar.fetchAvatar(GOOD[0], upstream(endless).fetchImpl)).status, 422);
  assert.ok(sent < avatar.MAX_AVATAR_BYTES + 4 * 1024 * 1024, "stops reading at the limit");
});

test("the route answers with headers that keep the picture a picture", async () => {
  const route = loadModule("src/app/api/avatar-proxy/route.ts", {
    "next/server": realNextServer,
    "@/lib/avatarImage": { ...avatar, fetchAvatar: (url) => avatar.fetchAvatar(url, upstream(image()).fetchImpl) },
  });
  const get = (q) => route.exports.GET(new Request(`https://clipdash.test/api/avatar-proxy${q}`));
  const res = await get(`?url=${encodeURIComponent(GOOD[0])}`);
  assert.equal(res.status, 200);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PNG);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.equal(res.headers.get("content-disposition"), "inline");
  assert.match(res.headers.get("cache-control"), /max-age=86400/);
  assert.equal((await get("")).status, 400);
  assert.equal((await get("?url=nope")).status, 400);
  assert.equal((await get(`?url=${encodeURIComponent(BAD[1])}`)).status, 403);
});

// ── /api/avatar-live: the same rules for pictures looked up from a stored account ───────────

async function avatarLive(account, { network = [], pictures = [] } = {}) {
  const db = fakeDb({ platform_accounts: () => ({ data: account, error: null }) });
  const up = upstream(...pictures);
  const route = loadModule("src/app/api/avatar-live/route.ts", {
    "next/server": realNextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/tiktok": {},
    "@/lib/avatarImage": { ...avatar, fetchAvatar: (url) => avatar.fetchAvatar(url, up.fetchImpl) },
  }, { network });
  const res = await route.exports.GET(new Request("https://clipdash.test/api/avatar-live?id=acct"));
  return { res, urls: up.urls };
}

test("avatar-live serves pictures with the same headers", async () => {
  const cases = [
    [{ provider: "facebook", page_id: "123" }, []],
    [{ provider: "youtube", avatar_url: GOOD[0] }, []],
    [{ provider: "instagram", access_token: "t" }, [{ body: { profile_picture_url: GOOD[6] } }]],
    [{ provider: "bluesky", platform_user_id: "did:1" }, [{ body: { avatar: GOOD[10] } }]],
  ];
  for (const [account, network] of cases) {
    const { res } = await avatarLive(account, { network, pictures: [image("image/webp")] });
    assert.equal(res.status, 200, account.provider);
    assert.equal(res.headers.get("content-type"), "image/webp");
    assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("cache-control"), /max-age=3600/);
  }
});

test("avatar-live passes on nothing but a picture from a listed host", async () => {
  const wrongType = await avatarLive({ provider: "youtube", avatar_url: GOOD[0] }, { pictures: [image("image/svg+xml")] });
  assert.equal(wrongType.res.status, 404);
  for (const url of ["https://example.com/a.png", "http://pbs.twimg.com/a.png", "not a link"]) {
    const { res, urls } = await avatarLive({ provider: "youtube", avatar_url: url });
    assert.equal(res.status, 404, url);
    assert.deepEqual(urls, []);
  }
});
