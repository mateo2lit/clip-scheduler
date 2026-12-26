// Run: node --test scripts/test-dashboard-summary.mjs
// The dashboard names every account that needs a new sign-in, and lists the next posts once each.
import test from "node:test";
import assert from "node:assert/strict";
import { accountsToReconnect, nextPosts, whenLabel } from "../src/lib/dashboardSummary.ts";
import { APP_MENU, APP_NAV, POSTS_NAV, currentNavHref } from "../src/lib/appNav.ts";

const upper = (p) => p.toUpperCase();

test("accounts to reconnect: only the flagged ones, named when the platform has several", () => {
  const accounts = [
    { provider: "youtube", profile_name: "Chan", needs_reconnect: true },
    { provider: "tiktok", profile_name: "Main", needs_reconnect: false },
    { provider: "tiktok", profile_name: "x", label: "Clips", needs_reconnect: true },
    { provider: "x", needs_reconnect: undefined },
  ];
  assert.deepEqual(accountsToReconnect(accounts, upper), ["YOUTUBE", "TIKTOK (Clips)"]);
  assert.deepEqual(accountsToReconnect(null, upper), []);
});

test("upcoming posts: one per upload, soonest first, with every platform", () => {
  const rows = [
    { id: "3", group_id: null, title: "Solo", provider: "x", scheduled_for: "2026-01-03T10:00:00Z", thumbnail_path: null },
    { id: "1", group_id: "g", title: null, provider: "YouTube", scheduled_for: "2026-01-02T10:00:00Z", thumbnail_path: null },
    { id: "2", group_id: "g", title: "Clip", provider: "tiktok", scheduled_for: "2026-01-02T10:05:00Z", thumbnail_path: "t.jpg" },
  ];
  const got = nextPosts(rows, 4);
  assert.deepEqual(got.map((p) => p.id), ["g", "3"]);
  assert.deepEqual(got[0], { id: "g", title: "Clip", scheduledFor: "2026-01-02T10:00:00Z", providers: ["youtube", "tiktok"], thumbnailPath: "t.jpg" });
  assert.equal(nextPosts(rows, 1).length, 1);
  assert.deepEqual(nextPosts(null, 4), []);
});

test("today and tomorrow are named", () => {
  const now = new Date(2026, 0, 31, 23, 0);
  assert.match(whenLabel(new Date(2026, 0, 31, 23, 30).toISOString(), now), /^Today, /);
  assert.match(whenLabel(new Date(2026, 1, 1, 0, 30).toISOString(), now), /^Tomorrow, /);
  assert.doesNotMatch(whenLabel(new Date(2026, 1, 3, 9, 0).toISOString(), now), /^(Today|Tomorrow)/);
});

test("the menu marks the entry a page belongs to", () => {
  const at = (p) => currentNavHref(APP_NAV, p);
  assert.equal(at("/dashboard"), "/dashboard");
  assert.equal(at("/ai-clips/123"), "/ai-clips");
  assert.equal(at("/drafts"), "/scheduled");
  assert.equal(at("/posted"), "/scheduled");
  assert.equal(at("/upload"), "/uploads");
  assert.equal(at("/support"), null);
  assert.equal(at("/settings-old"), null, "only whole path segments");
  assert.equal(at(null), null);
  assert.equal(currentNavHref(POSTS_NAV, "/drafts"), "/drafts");
  assert.equal(currentNavHref(APP_MENU, "/competitors"), "/competitors");
  assert.equal(APP_MENU.at(-1).href, "/settings", "Settings stays last");
});
