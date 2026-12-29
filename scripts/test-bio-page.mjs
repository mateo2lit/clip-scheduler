// Run: node --test scripts/test-bio-page.mjs
// A team has one bio page. Changing the handle renames it and links keep their click counts. Teams
// that already have several rows: only the last saved one is public, and nothing is deleted.
import test from "node:test";
import assert from "node:assert/strict";
import * as bioHelpers from "../src/lib/bioHelpers.ts";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { loadModule, nextServer, teamAuthAs } from "./harness.mjs";

const { exports: bioPages } = loadModule("src/lib/bioPages.ts", { "./bioHelpers": bioHelpers });
const page = (id, slug, updated_at, team_id = "t1") => ({ id, team_id, slug, display_name: id, bio: "", avatar_url: null, theme: "dark", accent_color: "#fff", show_recent_posts: true, updated_at });
const link = (id, bio_page_id, url, clicks, sort_order = 0) => ({ id, bio_page_id, title: id, url, icon: null, sort_order, clicks });

function setup(pages, links = [], plan = "active") {
  const fake = fakeSupabase({ bio_pages: pages, bio_links: links, bio_link_clicks: [], teams: [{ id: "t1", plan_status: plan }] }, { unique: { bio_pages: [["slug"]] } });
  const { exports } = loadModule("src/app/api/bio/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fake.client },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/bioPages": bioPages,
  });
  const open = loadModule("src/app/api/bio/[slug]/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fake.client },
    "@/lib/bioHelpers": bioHelpers,
    "@/lib/bioPages": bioPages,
  }).exports;
  return {
    tables: fake.tables,
    calls: fake.calls,
    visit: async (slug) => {
      const res = await open.GET(new Request("https://clipdash.test"), { params: Promise.resolve({ slug }) });
      return { status: res.status, ...(await res.json()) };
    },
    click: (slug, linkId) => open.POST(new Request("https://clipdash.test", { method: "POST", body: JSON.stringify({ linkId }) }), { params: Promise.resolve({ slug }) }),
    get: async () => (await exports.GET(new Request("https://clipdash.test/api/bio"))).json(),
    save: async (body) => {
      const res = await exports.POST(new Request("https://clipdash.test/api/bio", { method: "POST", body: JSON.stringify({ display_name: "Me", ...body }) }));
      return { status: res.status, ...(await res.json()) };
    },
  };
}
const slugs = (t) => t.tables.bio_pages.filter((p) => p.team_id === "t1").map((p) => p.slug);

test("changing the handle renames the page", async () => {
  const t = setup([page("p1", "old", "2026-01-01")], [link("l1", "p1", "https://a.com", 7)]);
  const r = await t.save({ slug: "new", links: [{ id: "l1", title: "A", url: "https://a.com" }] });
  assert.equal(r.ok, true);
  assert.deepEqual(slugs(t), ["new"]);
  assert.equal((await t.get()).page.slug, "new");
  assert.equal(t.tables.bio_links[0].clicks, 7);
});

test("a page can be saved without a plan, or with a payment overdue", async () => {
  for (const plan of ["none", "canceled", "past_due", null]) {
    const first = setup([], [], plan);
    assert.equal((await first.save({ slug: "me1", links: [{ title: "A", url: "a.com" }] })).ok, true, String(plan));
    assert.equal((await first.visit("me1")).links.length, 1);
    const t = setup([page("p1", "mine", "2026-01-01")], [link("l1", "p1", "https://a.com", 1)], plan);
    assert.equal((await t.save({ slug: "mine", display_name: "changed", links: [] })).ok, true, String(plan));
    assert.equal(t.tables.bio_pages[0].display_name, "changed");
    assert.equal(t.tables.bio_links.length, 0);
  }
});

const listOf = (n, from = []) => [...from, ...Array.from({ length: n - from.length }, (_, i) => ({ title: `n${i}`, url: `https://n${i}.com` }))];

test("a page takes up to 50 links, and a refused save changes nothing", async () => {
  const t = setup([]);
  assert.equal((await t.save({ slug: "me1", links: listOf(51) })).status, 400);
  assert.equal(t.tables.bio_pages.length, 0);
  assert.equal((await t.save({ slug: "me1", links: listOf(50) })).ok, true);
  assert.equal(t.tables.bio_links.length, 50);
});

test("a page that already has more than 50 links loads and saves, as long as it doesn't grow", async () => {
  const old = Array.from({ length: 60 }, (_, i) => link(`l${i}`, "p1", `https://l${i}.com`, i, i));
  const t = setup([page("p1", "mine", "2026-01-01")], old);
  const { links } = await t.get();
  assert.equal(links.length, 60);
  const grown = await t.save({ slug: "mine", links: listOf(61, links) });
  assert.equal(grown.status, 400);
  assert.match(grown.error, /up to 60 links/);
  assert.equal(t.tables.bio_links.length, 60);
  assert.equal((await t.save({ slug: "mine", links })).ok, true);
  assert.equal((await t.save({ slug: "mine", links: links.slice(0, 55) })).ok, true);
  assert.equal(t.tables.bio_links.length, 55);
});

test("a click counts only for a link on the page it was made on", async () => {
  const t = setup([page("p1", "mine", "2026-01-01"), page("px", "theirs", "2026-03-01", "t2")],
    [link("l1", "p1", "https://a.com", 3), link("lx", "px", "https://x.com", 8)]);
  await t.click("mine", "l1");
  await t.click("mine", "lx");
  await t.click("nowhere", "l1");
  assert.deepEqual(t.tables.bio_links.map((l) => l.clicks), [4, 8]);
  assert.deepEqual(t.tables.bio_link_clicks.map((c) => c.bio_link_id), ["l1"]);
});

test("the first save creates the page", async () => {
  const t = setup([]);
  assert.equal((await t.get()).page, null);
  assert.equal((await t.save({ slug: "me1", links: [{ title: "A", url: "a.com" }] })).ok, true);
  const got = await t.get();
  assert.equal(got.page.slug, "me1");
  assert.equal(got.links[0].url, "https://a.com");
});

test("with several rows the last saved one opens, and saving deletes nothing", async () => {
  const t = setup([page("p1", "old", "2026-01-01"), page("p2", "new", "2026-02-01"), page("px", "theirs", "2026-03-01", "t2")],
    [link("l1", "p1", "https://a.com", 1), link("l2", "p2", "https://b.com", 5)]);
  const got = await t.get();
  assert.equal(got.page.slug, "new");
  assert.deepEqual(got.links.map((l) => l.id), ["l2"]);
  await t.save({ slug: "new", links: got.links });
  assert.deepEqual(slugs(t), ["old", "new"]);
  assert.deepEqual(t.tables.bio_links.map((l) => l.id), ["l1", "l2"]);
  assert.ok(!t.calls.some((c) => c.op === "delete"));
});

test("going back to a handle the team still has on another row works, keeps clicks and loses no link", async () => {
  const t = setup([page("p1", "old", "2026-01-01"), page("p2", "new", "2026-02-01")],
    [link("l1", "p1", "https://a.com", 4), link("l2", "p2", "https://b.com", 5), link("l3", "p2", "https://c.com", 6, 1)]);
  const r = await t.save({ slug: "old", links: [{ id: "l2", title: "B", url: "https://b.com" }, { title: "C", url: "https://c.com" }] });
  assert.equal(r.ok, true);
  const got = await t.get();
  assert.equal(got.page.slug, "old");
  assert.deepEqual(got.links.map((l) => [l.id, l.clicks]), [["l2", 5], ["l3", 6]]);
  assert.ok(t.tables.bio_links.some((l) => l.id === "l1"), "the old row's own link is set aside, not deleted");
  assert.ok(!t.calls.some((c) => c.op === "delete"));
  assert.equal((await t.visit("old")).ok, true);
  assert.equal((await t.visit("new")).movedTo, "old");
});

test("only the current page is public; an old handle points to it", async () => {
  const t = setup([page("p1", "old", "2026-01-01"), page("p2", "new", "2026-02-01"), page("px", "theirs", "2026-03-01", "t2")]);
  const old = await t.visit("old");
  assert.deepEqual([old.status, old.ok, old.movedTo, old.page], [404, false, "new", undefined]);
  assert.equal((await t.visit("new")).page.display_name, "p2");
  assert.equal((await t.visit("theirs")).page.display_name, "px");
  assert.equal((await t.visit("nobody")).movedTo, undefined);
});

test("a page stays up when the team's rows can't be read", async () => {
  assert.equal(await bioPages.movedToSlug({ from: () => { throw new Error("down"); } }, { id: "p1", team_id: "t1" }), null);
  const b = new Proxy({}, { get: (_, p) => (p === "then" ? (r) => r({ data: null, error: { message: "timeout" } }) : () => b) });
  assert.equal(await bioPages.movedToSlug({ from: () => b }, { id: "p1", team_id: "t1" }), null);
});

test("another team's handle is refused and nothing changes", async () => {
  const t = setup([page("p1", "mine", "2026-01-01"), page("px", "theirs", "2026-03-01", "t2")]);
  const r = await t.save({ slug: "theirs", links: [] });
  assert.equal(r.status, 409);
  assert.deepEqual(slugs(t), ["mine"]);
});

test("saving keeps counts, reorders, adds and removes links", async () => {
  const t = setup([page("p1", "me1", "2026-01-01")], [link("l1", "p1", "https://a.com", 7, 0), link("l2", "p1", "https://b.com", 3, 1), link("l3", "p1", "https://c.com", 9, 2)]);
  await t.save({ slug: "me1", links: [{ id: "l2", title: "B2", url: "https://b.com" }, { title: "New", url: "https://n.com" }, { title: "A", url: "https://a.com" }] });
  const got = await t.get();
  assert.deepEqual(got.links.map((l) => [l.title, l.clicks ?? 0]), [["B2", 3], ["New", 0], ["A", 7]]);
});

test("a database error is an error, not an empty page", async () => {
  const { exports } = loadModule("src/app/api/bio/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: () => { const b = new Proxy({}, { get: (_, p) => (p === "then" ? (r) => r({ data: null, error: { message: "down" } }) : () => b) }); return b; } } },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/bioPages": bioPages,
  });
  const res = await exports.GET(new Request("https://clipdash.test/api/bio"));
  assert.equal(res.status, 500);
});

test("the public page only shows posts published as public", async () => {
  const post = (id, provider, extra) => ({ id, group_id: id, team_id: "t1", status: "posted", title: id, description: "secret", provider, platform_post_id: "1", posted_at: `2026-01-0${id.length}`, platform_accounts: {}, ...extra });
  const fake = fakeSupabase({
    bio_pages: [page("p1", "me", "2026-01-01")], bio_links: [],
    scheduled_posts: [
      post("yt-public", "youtube", { privacy_status: "public" }),
      post("yt-private", "youtube", { privacy_status: "private" }),
      post("yt-unlisted", "youtube", { privacy_status: "unlisted" }),
      post("ig", "instagram", { privacy_status: "private" }),
      post("tt-self", "tiktok", { tiktok_settings: { privacy_level: "SELF_ONLY" } }),
      post("li", "linkedin", {}),
      post("li-public", "linkedin", { linkedin_settings: { visibility: "PUBLIC" } }),
      post("li-contacts", "linkedin", { linkedin_settings: { visibility: "CONNECTIONS" } }),
      post("li-members", "linkedin", { linkedin_settings: { visibility: "LOGGED_IN" } }),
      post("tt-public", "tiktok", { tiktok_settings: { privacy_level: "PUBLIC_TO_EVERYONE" } }),
    ],
  });
  const { exports } = loadModule("src/app/api/bio/[slug]/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fake.client },
    "@/lib/bioHelpers": bioHelpers,
    "@/lib/bioPages": bioPages,
  });
  const body = await (await exports.GET(new Request("https://clipdash.test"), { params: Promise.resolve({ slug: "me" }) })).json();
  assert.deepEqual(body.recentPosts.map((p) => p.id).sort(), ["ig", "li", "li-public", "tt-public", "yt-public"]);
  assert.ok(!JSON.stringify(body).includes("secret"));
});
