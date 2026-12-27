// The stand-in behind scripts/box-host/server.mjs: the real routes and services of this repo on an
// in-memory database, with made-up accounts and videos. Nothing here talks to a platform or to Clip Dash.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fakeSupabase } from "../fakeSupabase.mjs";
import { SIGN_IN_COLUMNS, SIGN_IN_RPCS, SIGN_IN_UNIQUE } from "../fakeSignIn.mjs";
import { DOCUMENTS } from "../signInFixtures.mjs";
import { UNIQUE, COLUMNS, id } from "../apiFixtures.mjs";
import { loadTs, nextServer, root } from "../harness.mjs";
import * as fetcher from "../../src/lib/oauth/fetchDocument.ts";

const require = createRequire(import.meta.url);
const KEY = `cd_live_${"D".repeat(43)}`;
const TEAM = id(1), ME = id(11);
/** Shaped like a login token, as the website's own check wants; it means something only to this stand-in. */
const SESSION = [{ alg: "none" }, { sub: id(11), role: "authenticated" }, "demo"].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".");
const STORE = "https://supabase.test"; // the stand-in's own address for files
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

const account = (n, provider, profile_name, over = {}) => ({ id: id(n), provider, user_id: ME, team_id: TEAM, profile_name, label: profile_name, expiry: null, last_reconnect_email_at: null,
  access_token: "demo", refresh_token: "demo", page_access_token: null, created_at: ago(10_000 - n), ...over });
const video = (n, name, over = {}) => ({ id: id(n), team_id: TEAM, user_id: ME, bucket: "clips", file_path: `${TEAM}/${name}`, file_size: 65_600, storage_deleted: false, render_status: null,
  duration_seconds: 8, width: 1080, height: 1920, created_at: ago(n), ...over });

export async function startDemo({ origin, mode, preview, privateData, signIn = false, clip: clipFile }) {
  const clip = new Uint8Array(fs.readFileSync(clipFile ?? path.join(root, "public/clipdash-demo.mp4")));
  const videos = [video(41, "watch-time-edits.mp4"), video(42, "studio-tour.mp4"), video(43, "behind-the-scenes-wide.mp4", { width: 1920, height: 1080, duration_seconds: 214 })];
  const db = fakeSupabase({
    teams: [{ id: TEAM, name: "Nova Studio", plan: "creator", plan_status: "active", owner_id: ME }],
    team_members: [{ team_id: TEAM, user_id: ME, role: "owner", joined_at: ago(90_000) }],
    platform_accounts: [
      account(21, "instagram", "nova.clips"), account(22, "x", "@novaclips"), account(23, "tiktok", "novaclips"), account(24, "youtube", "Nova Clips"),
      account(25, "pinterest", "Private Pin Name"), account(26, "linkedin", "Private Person"), account(27, "bluesky", "nova.example.social"), account(28, "facebook", "Nova Clips Page"),
    ],
    uploads: videos, scheduled_posts: [], upload_tickets: [], api_idempotency: [], api_audit_log: [], notification_preferences: [],
    api_keys: [{ id: id(91), team_id: TEAM, user_id: ME, name: "Claude", key_prefix: KEY.slice(0, 12), key_hash: crypto.createHash("sha256").update(KEY).digest("hex"), mode, allowed_account_ids: null,
      expires_at: null, last_used_at: null, revoked_at: null, created_at: ago(9_000) }],
  }, {
    now: Date.now(), unique: { ...UNIQUE, ...(signIn ? SIGN_IN_UNIQUE : {}) }, rpcs: signIn ? SIGN_IN_RPCS : {},
    columns: signIn ? { ...COLUMNS, api_audit_log: [...COLUMNS.api_audit_log, "connection_id"], ...SIGN_IN_COLUMNS } : COLUMNS, users: { [ME]: { id: ME, email: "nova@example.test" } }, sessions: { [SESSION]: { id: ME, email: "nova@example.test" } },
    objects: Object.fromEntries(videos.map((v) => [`clips/${v.file_path}`, { bytes: clip, contentType: "video/mp4" }])),
  });
  // Files are served by this server, and the stand-in's clock stands still, so its rate limits are left out.
  const mine = (r) => (r.data?.signedUrl ? { ...r, data: { ...r.data, signedUrl: r.data.signedUrl.replace(STORE, origin) } } : r);
  const client = {
    ...db.client,
    rpc: async (name, params) => (name === "api_rate_hit" ? { data: [{ allowed: true, remaining: params.p_max, reset_at: new Date(Date.now() + 60_000).toISOString() }], error: null } : db.client.rpc(name, params)),
    storage: { from: (bucket) => { const b = db.client.storage.from(bucket); return { ...b, createSignedUrl: async (...a) => mine(await b.createSignedUrl(...a)), createSignedUploadUrl: async (...a) => mine(await b.createSignedUploadUrl(...a)) }; } },
  };
  const fetchStandIn = async (url, init) => {
    if (String(url).startsWith("https://api.pinterest.com/v5/boards")) return Response.json({ items: [{ id: "101", name: "Secret Board Alpha" }, { id: "102", name: "Editing tips" }], bookmark: null });
    if (String(url).startsWith(origin)) return db.fetch(String(url).replace(origin, STORE), init);
    throw new Error(`the stand-in does not call ${new URL(String(url)).host}`);
  };
  const env = { API_ACCESS_TEAM_IDS: TEAM, API_PREVIEW_TEAM_IDS: preview ? TEAM : "", NEXT_PUBLIC_SITE_URL: origin, NEXT_PUBLIC_APP_URL: origin, NEXT_PUBLIC_SUPABASE_URL: origin, ...(signIn ? { OAUTH_SIGN_IN: "on", RESEND_API_KEY: "stand-in" } : {}) };
  // Emails are kept here (/demo-emails) and sent to nobody.
  const emails = [];
  class Resend { emails = { send: async (mail) => { emails.push(mail); return { data: { id: "demo" }, error: null }; } }; }
  const creator = { nickname: "novaclips", username: "novaclips", privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment_disabled: false, duet_disabled: false, stitch_disabled: true, max_video_post_duration_sec: 600, can_post: true };
  const mocks = {
    "@/lib/supabaseAdmin": { supabaseAdmin: client }, "next/server": nextServer, ...(signIn ? { resend: { Resend } } : { "@/lib/email": new Proxy({}, { get: () => async () => true }) }),
    "mcp-handler": require("mcp-handler"), "@modelcontextprotocol/server": require("@modelcontextprotocol/server"),
    "@/lib/tiktokCreatorInfo": { fetchTikTokCreatorInfo: async ({ accountId }) => ({ ok: true, accountId, info: creator }) },
    // The published documents as saved in the tests: nothing is asked of claude.ai or chatgpt.com.
    ...(signIn ? { "./fetchDocument": { ...fetcher, fetchDocument: async (url) => { if (!DOCUMENTS[url.href]) throw new Error("status 404"); return { json: structuredClone(DOCUMENTS[url.href]), cacheControl: "public, max-age=300" }; } } } : {}),
    ...(privateData ? { "@/lib/mcp/ui/trust": { mayShowPrivateData: async () => true } } : {}),
  };
  const loaded = new Map();
  const route = (file) => {
    if (!loaded.has(file)) loaded.set(file, loadTs(path.posix.join("src/app/api", file, "route.ts"), { env, fetch: fetchStandIn, mocks, console }));
    return loaded.get(file);
  };

  const ROUTES = [
    [/^\/api\/approvals\/([^/]+)$/, "approvals/[groupId]", ["groupId"]],
    [/^\/api\/approvals\/([^/]+)\/approve$/, "approvals/[groupId]/approve", ["groupId"]],
    [/^\/api\/approvals\/([^/]+)\/reject$/, "approvals/[groupId]/reject", ["groupId"]],
    [/^\/api\/approvals\/([^/]+)\/posts\/([^/]+)$/, "approvals/[groupId]/posts/[postId]", ["groupId", "postId"]],
    [/^\/api\/approvals\/([^/]+)\/stop$/, "approvals/[groupId]/stop", ["groupId"]],
    ...(signIn ? [
      [/^\/oauth\/authorize$/, "../oauth/authorize", []], [/^\/\.well-known\/oauth-protected-resource(\/api\/mcp)?$/, "oauth/resource-metadata", []], [/^\/\.well-known\/oauth-authorization-server$/, "oauth/server-metadata", []],
      [/^\/api\/oauth\/(token|register|revoke)$/, null, []], [/^\/api\/oauth\/consent$/, "oauth/consent", []], [/^\/api\/oauth\/connections$/, "oauth/connections", []], [/^\/api\/oauth\/connections\/([^/]+)$/, "oauth/connections/[id]", ["id"]],
      [/^\/api\/mcp$/, "mcp", []], [/^\/api\/api-keys$/, "api-keys", []], [/^\/api\/api-keys\/activity$/, "api-keys/activity", []], [/^\/api\/team\/me$/, "team/me", []], [/^\/api\/platform-accounts$/, "platform-accounts", []],
    ] : []),
    [/^\/api\/drop\/session$/, "drop/session", []], [/^\/api\/drop\/complete$/, "drop/complete", []],
    [/^\/api\/pinterest\/boards$/, "pinterest/boards", []], [/^\/api\/tiktok\/creator-info$/, "tiktok/creator-info", []],
  ];

  function file(request, key) {
    const o = db.storage.objects.get(key);
    if (!o) return new Response("no such file", { status: 404 });
    const m = /bytes=(\d+)-(\d*)/.exec(request.headers.get("range") ?? "");
    const from = m ? Number(m[1]) : 0, to = m?.[2] ? Math.min(Number(m[2]), o.bytes.length - 1) : o.bytes.length - 1;
    return new Response(o.bytes.slice(from, to + 1), { status: m ? 206 : 200, headers: { "content-type": "video/mp4", "accept-ranges": "bytes", ...(m ? { "content-range": `bytes ${from}-${to}/${o.bytes.length}` } : {}) } });
  }

  let key = KEY;
  return {
    get key() { return key; },
    mcp: (request) => route("mcp").POST(request),
    /** The stand-in's own addresses; null for everything else. `request` makes the web Request. */
    async handle(url, request) {
      const signed = /^\/signed\/(.+)$/.exec(url.pathname);
      if (signed) return file(request(), decodeURIComponent(signed[1]));
      const put = /^\/storage\/v1\/object\/upload\/sign\/(.+)$/.exec(url.pathname);
      if (put) {
        const r = request();
        if (r.method === "PUT") db.storage.objects.set(decodeURIComponent(put[1]), { bytes: new Uint8Array(await r.arrayBuffer()), contentType: "video/mp4" });
        return Response.json({ Key: put[1] });
      }
      // Signs the browser in to the stand-in, then goes where it was asked to.
      if (url.pathname === "/demo-login") {
        const session = { access_token: SESSION, refresh_token: "demo", token_type: "bearer", expires_in: 864_000, expires_at: Math.floor(Date.now() / 1000) + 864_000, user: { id: ME, aud: "authenticated", role: "authenticated", email: "nova@example.test", app_metadata: {}, user_metadata: {}, created_at: ago(9_000) } };
        const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
        const next = url.searchParams.get("next") ?? "/";
        return new Response(null, { status: 302, headers: { location: next.startsWith("/") && !next.startsWith("//") ? next : "/", "set-cookie": `sb-127-auth-token=${value}; Path=/; SameSite=Lax` } });
      }
      if (signIn && url.pathname === "/demo-emails") return Response.json(emails);
      if (signIn && url.pathname === "/demo-token") {
        const r = request();
        if (r.method === "POST") key = (await r.text()).trim();
        return new Response(null, { status: 204 });
      }
      if (url.pathname.startsWith("/auth/v1/")) return Response.json({ id: ME, email: "nova@example.test" });
      // What the platforms would do: ?group=<id>&state=posted|failed|scheduled
      if (url.pathname === "/demo-publish") {
        for (const r of db.tables.scheduled_posts.filter((p) => p.group_id === url.searchParams.get("group"))) {
          const state = url.searchParams.get("state");
          Object.assign(r, state === "failed" ? { status: "failed", last_error: "The upload stopped before it finished" } : { status: state, ...(state === "posted" ? { posted_at: ago(0), platform_post_id: r.provider === "instagram" ? "https://www.instagram.com/reel/demo/" : "1234567890" } : {}) });
        }
        return Response.json(db.tables.scheduled_posts);
      }
      for (const [pattern, name, keys] of ROUTES) {
        const m = pattern.exec(url.pathname);
        if (!m) continue;
        const r = request();
        const handler = route(name ?? `oauth/${m[1]}`)[r.method];
        return handler ? handler(r, { params: Object.fromEntries(keys.map((k, i) => [k, m[i + 1]])) }) : new Response(null, { status: 405 });
      }
      return null;
    },
  };
}
