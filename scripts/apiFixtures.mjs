import { loadTs, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

export const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const NOW = Date.parse("2026-12-09T12:00:00.000Z");
export const HOUR = 3_600_000;
export const iso = (ms) => new Date(ms).toISOString();
export const T = { team: id(1), otherTeam: id(2) };
export const U = { me: id(11), mate: id(12), outsider: id(13) };
export const A = {
  bsky: id(21), x1: id(22), x2: id(23), yt: id(24), tt: id(25), ig: id(26), pin: id(27), tt2: id(28), pin2: id(29),
  mateBsky: id(30), foreignBsky: id(31), fb: id(32), li: id(33),
};
export const UP = { ready: id(41), deleted: id(42), foreign: id(43) };
export const KEY = { mine: id(91) };
export const ENV = {
  API_ACCESS_TEAM_IDS: T.team, API_PREVIEW_TEAM_IDS: "",
  NEXT_PUBLIC_SITE_URL: "https://clipdash.test", NEXT_PUBLIC_SUPABASE_URL: "https://supabase.test",
};
const acct = (aid, provider, user = U.me, team = T.team) => ({
  id: aid, provider, user_id: user, team_id: team, profile_name: `${provider} ${aid.slice(-2)}`, label: null,
  expiry: null, last_reconnect_email_at: null, access_token: "SECRET-ACCESS", refresh_token: "SECRET-REFRESH", page_access_token: null,
});
const upload = (uid, team, extra = {}) => ({
  id: uid, team_id: team, user_id: U.me, bucket: "clips", file_path: `${team}/clip-${uid.slice(-2)}.mp4`,
  file_size: 10_000_000, storage_deleted: false, render_status: null, duration_seconds: 12.5, width: 1080, height: 1920,
  created_at: iso(NOW - HOUR), ...extra,
});
export function seedWorkspace(extra = {}) {
  const base = {
    teams: [
      { id: T.team, name: "Studio", plan: "creator", plan_status: "active", owner_id: U.me },
      { id: T.otherTeam, name: "Other", plan: "team", plan_status: "active", owner_id: U.outsider },
    ],
    team_members: [
      { team_id: T.team, user_id: U.me, role: "owner", joined_at: iso(NOW - 900 * HOUR) },
      { team_id: T.team, user_id: U.mate, role: "member", joined_at: iso(NOW - 800 * HOUR) },
      { team_id: T.otherTeam, user_id: U.outsider, role: "owner", joined_at: iso(NOW - 700 * HOUR) },
    ],
    platform_accounts: [
      acct(A.bsky, "bluesky"), acct(A.x1, "x"), acct(A.x2, "x"), acct(A.yt, "youtube"), acct(A.tt, "tiktok"),
      acct(A.tt2, "tiktok"), acct(A.ig, "instagram"), acct(A.fb, "facebook"), acct(A.li, "linkedin"),
      acct(A.pin, "pinterest"), acct(A.pin2, "pinterest"), acct(A.mateBsky, "bluesky", U.mate),
      acct(A.foreignBsky, "bluesky", U.outsider, T.otherTeam),
    ],
    uploads: [upload(UP.ready, T.team), upload(UP.deleted, T.team, { storage_deleted: true }), upload(UP.foreign, T.otherTeam)],
    scheduled_posts: [], api_keys: [], upload_tickets: [], api_idempotency: [], api_audit_log: [], notification_preferences: [],
  };
  for (const [table, list] of Object.entries(extra)) base[table] = [...(base[table] ?? []), ...list];
  return base;
}
export const UNIQUE = {
  api_keys: [["key_hash"]], api_idempotency: [["team_id", "actor_id", "key"]],
  upload_tickets: [["object_path"], ["human_token_hash"]], uploads: [["id"]],
  api_rate_counters: [["actor", "bucket", "window_start"]],
};
/** Columns of the tables supabase/migrations/20261209_api_v1.sql creates; legacy tables stay permissive. */
export const COLUMNS = {
  api_keys: ["id", "team_id", "user_id", "name", "key_prefix", "key_hash", "mode", "allowed_account_ids", "expires_at", "last_used_at", "revoked_at", "created_at"],
  upload_tickets: ["id", "team_id", "user_id", "actor", "object_path", "filename", "declared_size", "content_type", "status", "failure_reason", "upload_id", "human_token_hash", "expires_at", "claimed_at", "completed_at", "created_at"],
  api_rate_counters: ["actor", "bucket", "window_start", "count"],
  api_idempotency: ["id", "team_id", "actor_id", "key", "request_hash", "status_code", "response", "created_at"],
  api_audit_log: ["id", "team_id", "user_id", "actor_kind", "key_id", "client_id", "action", "target_type", "target_id", "outcome", "detail", "channel", "ip", "user_agent", "created_at"],
};
export function makeDb(extra = {}, opts = {}) {
  return fakeSupabase(seedWorkspace(extra), {
    now: NOW, unique: UNIQUE, columns: COLUMNS,
    users: { [U.me]: { id: U.me, email: "owner@example.test" }, [U.mate]: { id: U.mate, email: "mate@example.test" } },
    ...opts,
  });
}
export const testActor = (over = {}) => ({
  kind: "api_key", userId: U.me, teamId: T.team, role: "owner", keyId: KEY.mine, keyName: "Test key", keyExpiresAt: null,
  mode: "prepare", allowedAccountIds: null, plan: "creator", ip: "203.0.113.7", userAgent: "node-test", requestId: "req-test", channel: "rest", ...over,
});
export const webActor = (over = {}) => ({
  kind: "web", userId: U.me, teamId: T.team, role: "owner", ip: "203.0.113.7", userAgent: "node-test", requestId: "req-web", ...over,
});
export function emailMock() {
  const sent = [];
  const module = new Proxy({}, { get: (_, name) => (typeof name === "string" ? async (...args) => { sent.push({ name, args }); } : undefined) });
  return { sent, module };
}
export function loadService(rel, db, { env = ENV, mocks = {}, emails = emailMock(), console } = {}) {
  return loadTs(rel, {
    now: NOW, env, fetch: db.fetch, console,
    mocks: { "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "next/server": nextServer, "@/lib/email": emails.module, ...mocks },
  });
}
/**
 * Words about plans, prices, upgrades, subscriptions, billing, renewals and trials, in any common
 * inflection (renewal, upgraded, subscriptions, trials, billed, pricing, ...). Caller-visible API
 * text must not match. ("plan" alone, not "planned" or "platform"; a platform's "subscribers" audience is allowed.)
 */
export const COMMERCIAL_WORDS = /\b(plans?|pric(?:e|es|ed|ing)|upgrad\w*|subscri(?:be|bed|bes|bing|ption|ptions)|bill(?:s|ed|ing)?|renew\w*|trials?)\b/i;
/** Values built inside the vm sandbox have that realm's prototypes; compare plain copies. */
export const plain = (x) => JSON.parse(JSON.stringify(x));
