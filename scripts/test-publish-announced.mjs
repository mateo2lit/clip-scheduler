// Run: node --test scripts/test-publish-announced.mjs
// The posting worker may try again only while nothing can be public, so every uploader must say so
// (onPublish) right before the one request that publishes: after everything else, exactly once.
// Real libraries, fake network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { loadTs, root } from "./harness.mjs";

const supabaseAdmin = {
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    update: () => ({ eq: async () => ({ error: null }) }),
  }),
  storage: { from: () => ({
    createSignedUrl: async () => ({ data: { signedUrl: "https://storage.test/v" }, error: null }),
    download: async () => ({ data: new Blob([mp4]), error: null }),
  }) },
};
// "ftypisom": a true MP4 header, so nothing is remuxed.
const mp4 = new Uint8Array([0, 0, 0, 24, ...Buffer.from("ftypisom"), 0, 0, 2, 0, ...Buffer.from("isomiso2")]);

/** Runs `call` with every request logged; returns the log with "announced" where onPublish ran. */
async function log(lib, call, { mocks = {}, answers = [], env = {} } = {}) {
  const events = [];
  const loaded = loadTs(lib, {
    env,
    mocks: { "./supabaseAdmin": { supabaseAdmin }, "./freshAccountToken": { freshAccountToken: async () => "tok" }, ...mocks(events) },
    fetch: async (url) => {
      url = String(url);
      events.push(url);
      if (url.startsWith("https://storage.test/")) return new Response(mp4, { headers: { "content-length": String(mp4.length) } });
      const answer = answers.find(([part]) => url.includes(part));
      assert.ok(answer, `unexpected request ${url}`);
      return answer[1]();
    },
  });
  await call(loaded, () => events.push("announced"));
  return events;
}
const none = () => ({});
const json = (body, headers) => () => Response.json(body, { headers });

function announcedBefore(events, publishing) {
  assert.equal(events.filter((e) => e === "announced").length, 1);
  assert.match(events[events.indexOf("announced") + 1], publishing);
  assert.equal(events.filter((e) => publishing.test(e)).length, 1);
}

const video = { platformAccountId: "a", accessToken: "t", refreshToken: "r", bucket: "b", storagePath: "v.mp4", title: "T", description: "D" };

test("YouTube", async () => {
  const mocks = (events) => ({
    "node:stream": { Readable: { fromWeb: () => ({}) } },
    "./youtube": { getYouTubeOAuthClient: async () => ({}), readOAuthTokens: () => ({}), getYouTubeApi: () => ({ videos: { insert: async () => { events.push("videos.insert"); return { data: { id: "v" } }; } } }) },
  });
  announcedBefore(await log("src/lib/youtubeUpload.ts", (l, onPublish) => l.uploadSupabaseVideoToYouTube({ ...video, privacyStatus: "private", onPublish }), { mocks }), /^videos\.insert$/);
});

test("TikTok", async () => {
  const events = await log("src/lib/tiktokUpload.ts", (l, onPublish) => l.uploadSupabaseVideoToTikTok({ ...video, onPublish }),
    { mocks: none, env: { TIKTOK_PROXY_SECRET: "x" }, answers: [["/publish/video/init/", json({ data: { publish_id: "p" }, error: { code: "ok" } })]] });
  announcedBefore(events, /\/publish\/video\/init\//);
});

test("Facebook: a video and a text post", async () => {
  // The video upload needs FormData, which the shared sandbox doesn't have, so this one runs outside it.
  const code = ts.transpileModule(fs.readFileSync(path.join(root, "src/lib/facebookUpload.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const lib = {};
  const events = [];
  new Function("exports", "require", "fetch", code)(lib,
    (s) => ({ "./supabaseAdmin": { supabaseAdmin }, "./platformVersions": { GRAPH_FACEBOOK: "https://graph.test" } })[s],
    async (url) => (events.push(String(url)), Response.json({ id: "1" })));
  await lib.uploadSupabaseVideoToFacebook({ ...video, thumbnailBucket: "b", thumbnailPath: "t.jpg", pageId: "p", pageAccessToken: "t", onPublish: () => events.push("announced") });
  announcedBefore(events, /\/p\/videos$/);

  const answers = [["/feed", json({ id: "1" })]];
  announcedBefore(await log("src/lib/facebookUpload.ts", (l, onPublish) => l.postTextToFacebook({ pageId: "p", pageAccessToken: "t", message: "m", onPublish }), { mocks: none, answers }), /\/p\/feed$/);
});

test("LinkedIn: a video and a text post", async () => {
  const answers = [
    ["initializeUpload", json({ value: { video: "urn:v", uploadToken: "", uploadInstructions: [{ uploadUrl: "https://part.test/1", firstByte: 0, lastByte: mp4.length - 1 }] } })],
    ["part.test", json({}, { etag: "e" })], ["finalizeUpload", json({})], ["/rest/posts", json({}, { "x-restli-id": "urn:p" })],
  ];
  announcedBefore(await log("src/lib/linkedinUpload.ts", (l, onPublish) => l.uploadSupabaseVideoToLinkedIn({ ...video, personUrn: "urn:li:person:1", onPublish }), { mocks: none, answers }), /\/rest\/posts$/);
  announcedBefore(await log("src/lib/linkedinUpload.ts", (l, onPublish) => l.postTextToLinkedIn({ accessToken: "t", personUrn: "urn:li:person:1", text: "m", onPublish }), { mocks: none, answers }), /\/rest\/posts$/);
});

test("Bluesky: a video and a text post", async () => {
  const answers = [
    ["plc.directory", json({ service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.test" }] })],
    ["refreshSession", json({ accessJwt: "a2", refreshJwt: "r2", did: "did:plc:me", handle: "me.test" })],
    ["uploadBlob", json({ blob: { $type: "blob", mimeType: "video/mp4" } })],
    ["createRecord", json({ uri: "at://1", cid: "c" })],
  ];
  const login = { did: "did:plc:me", handle: "me.test", accessJwt: "a", refreshJwt: "r" };
  const mocks = () => ({ "./videoRemux": { detectVideoContainer: () => "mp4" } });
  announcedBefore(await log("src/lib/blueskyUpload.ts", (l, onPublish) => l.uploadToBluesky({ ...login, bucket: "b", storagePath: "v.mp4", caption: "c", onPublish }), { mocks, answers }), /createRecord$/);
  announcedBefore(await log("src/lib/blueskyUpload.ts", (l, onPublish) => l.postTextToBluesky({ ...login, text: "m", onPublish }), { mocks, answers }), /createRecord$/);
});
test("Bluesky: a renewed login is handed over at once, also when the post then fails", async () => {
  const pds = json({ service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.test" }] });
  const answers = [["plc.directory", pds], ["refreshSession", json({ accessJwt: "a2", refreshJwt: "r2" })], ["", () => new Response("down", { status: 503 })]];
  const login = { did: "did:plc:me", handle: "me.test", accessJwt: "a", refreshJwt: "r", bucket: "b", storagePath: "v.mp4", caption: "c", text: "m", blob: {} };
  const mocks = () => ({ "./videoRemux": { detectVideoContainer: () => "mp4" } });
  for (const call of ["uploadToBluesky", "postTextToBluesky", "startBlueskyVideoJob", "publishBlueskyVideoPost"]) {
    const kept = [];
    await log("src/lib/blueskyUpload.ts", (l) => assert.rejects(l[call]({ ...login, onSession: async (s) => { kept.push({ ...s }); } }), /503/), { mocks, answers });
    assert.deepEqual(kept, [{ accessJwt: "a2", refreshJwt: "r2" }], call);
  }
});

test("YouTube: an outage while sending reads as an unknown outcome", async () => {
  const { outcomeUnknown } = await import("../src/lib/postingRules.ts");
  for (const error of [Object.assign(new Error("Backend Error"), { code: 503 }), Object.assign(new Error("Oops"), { response: { status: 500 } }), new Error("Premature close"), new Error("write EPIPE")]) {
    const mocks = () => ({
      "node:stream": { Readable: { fromWeb: () => ({}) } },
      "./youtube": { getYouTubeOAuthClient: async () => ({}), readOAuthTokens: () => ({}), getYouTubeApi: () => ({ videos: { insert: async () => { throw error; } } }) },
    });
    let message;
    await log("src/lib/youtubeUpload.ts", (l) => l.uploadSupabaseVideoToYouTube({ ...video, privacyStatus: "private" }).catch((e) => { message = e.message; }), { mocks });
    assert.equal(outcomeUnknown(message), true, message);
  }
});
// X and Pinterest: test-x-upload-stream.mjs and test-platform-uploads.mjs.
