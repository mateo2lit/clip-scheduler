// Run: node --test scripts/test-api-setup-snippets.mjs
// Settings → AI & API: the pure logic in src/lib/apiSetupSnippets.ts (snippets, labels, the key form,
// the keys reducer, activity paging) and static checks on the tab's wiring. The React component itself
// is covered by the typecheck and the owner's browser check.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";
import { plain } from "./apiFixtures.mjs";
import { SETTINGS_TAB_IDS } from "../src/lib/settingsTabs.ts";

const s = () => loadTs("src/lib/apiSetupSnippets.ts");
const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const REAL_KEY = `cd_live_${"A".repeat(43)}`;
/** Everything a tab shows: its text plus any separately copyable blocks. */
const allText = (c) => [c.text, ...(c.blocks ?? []).map((b) => b.text)].join("\n");

test("snippets use the site URL and a placeholder, never a real key", () => {
  const m = s();
  for (const text of [m.curlSnippet("https://clipdash.test"), m.agentSnippet("https://clipdash.test")]) {
    assert.match(text, /https:\/\/clipdash\.test\/api\/v1/);
    assert.match(text, /cd_live_YOUR_KEY/);
    assert.doesNotMatch(text, /cd_live_[A-Za-z0-9_-]{43}/);
  }
  assert.match(m.agentSnippet("https://clipdash.test"), /approval_url/);
  assert.match(m.agentSnippet("https://clipdash.test"), /Idempotency-Key/);
  assert.match(m.curlSnippet("https://clipdash.test"), /\/api\/v1\/me/);
});

test("Settings has the AI & API tab, shown only when the API is enabled; the tab never stores keys in the browser", () => {
  const page = fs.readFileSync(path.join(root, "src/app/settings/page.tsx"), "utf8");
  assert.ok(SETTINGS_TAB_IDS.includes("api"));
  assert.match(page, /\{ id: "api", label: "AI & API", subtitle: "Keys and activity" \}/);
  assert.match(page, /tab\.id !== "api" \|\| showApi/);
  assert.match(page, /<SettingsTabs showApi=\{apiTabEnabled\}/);
  assert.match(page, /activeTab === "api" && <ApiAccessTab \/>/);
  const tab = fs.readFileSync(path.join(root, "src/components/settings/ApiAccessTab.tsx"), "utf8");
  assert.match(tab, /\/api\/api-keys\/activity/);
  assert.doesNotMatch(tab, /localStorage|sessionStorage/);
});

test("the snippets match the agreed text exactly and drop a trailing slash from the origin", () => {
  const m = s();
  assert.equal(m.KEY_PLACEHOLDER, "cd_live_YOUR_KEY");
  assert.equal(
    m.curlSnippet("https://clipdash.test/"),
    [
      "# 1. Check the key",
      'curl -s https://clipdash.test/api/v1/me -H "Authorization: Bearer cd_live_YOUR_KEY"',
      "",
      "# 2. List the accounts this key can post to",
      'curl -s https://clipdash.test/api/v1/accounts -H "Authorization: Bearer cd_live_YOUR_KEY"',
      "",
      "# 3. Start an upload, PUT the file to put.url, then call complete_url",
      'curl -s -X POST https://clipdash.test/api/v1/uploads -H "Authorization: Bearer cd_live_YOUR_KEY" \\',
      '  -H "Content-Type: application/json" \\',
      `  -d '{"filename":"clip.mp4","size_bytes":12345678,"content_type":"video/mp4"}'`,
      "",
      "# 4. Create the post. If the answer has an approval_url, open it to approve.",
      'curl -s -X POST https://clipdash.test/api/v1/posts -H "Authorization: Bearer cd_live_YOUR_KEY" \\',
      '  -H "Content-Type: application/json" -H "Idempotency-Key: any-unique-text" \\',
      `  -d '{"upload_id":"UPLOAD_ID","caption":"Your caption","targets":[{"account_id":"ACCOUNT_ID"}],"schedule":{"type":"now"}}'`,
    ].join("\n"),
  );
  assert.equal(
    m.agentSnippet("https://clipdash.test"),
    [
      "You can post my videos through the ClipDash API.",
      'Base URL: https://clipdash.test/api/v1. Send the header "Authorization: Bearer cd_live_YOUR_KEY" on every request.',
      "1. GET /accounts lists the accounts you may use. Always pass an explicit account_id; never guess between accounts.",
      '2. To upload a video file: POST /uploads with filename, size_bytes and content_type. PUT the file to put.url with the headers given, then POST complete_url. If you can\'t send files, give me browser_upload_url and I will drop the file there; then poll GET /uploads/{id} until status is "completed".',
      '3. POST /posts with upload_id, caption, targets and schedule ({"type":"now"} or {"type":"at","at":"<ISO-8601 time with a UTC offset>"}). Send an Idempotency-Key header and reuse the same key if you retry.',
      "4. If the response has an approval_url, show it to me: nothing is published until I approve it there. Check progress with GET /post-groups/{group_id}.",
      "5. Errors have error.code and error.message; the message says what to do next.",
    ].join("\n"),
  );
});

test("a just-created key replaces the placeholder everywhere; anything that is not a key keeps the placeholder", () => {
  const m = s();
  for (const text of [m.curlSnippet("https://clipdash.test", REAL_KEY), m.agentSnippet("https://clipdash.test", REAL_KEY)]) {
    assert.ok(text.includes(REAL_KEY));
    assert.doesNotMatch(text, /YOUR_KEY/);
  }
  for (const notAKey of ["", "hello", null, undefined]) {
    assert.match(m.curlSnippet("https://clipdash.test", notAKey), /cd_live_YOUR_KEY/);
  }
});

test("mode wording: three options, Prepare is the default, Auto names only the platforms that really publish without approval", () => {
  const m = s();
  assert.equal(m.DEFAULT_MODE, "prepare");
  const modes = { youtube: "off", tiktok: "off", instagram: "approval", facebook: "approval", linkedin: "off", bluesky: "auto", x: "approval", pinterest: "off" };
  const opts = plain(m.modeOptions(modes));
  assert.deepEqual(opts.map((o) => o.value), ["read", "prepare", "auto"]);
  assert.equal(opts[0].label, "Read only");
  assert.equal(opts[1].label, "Prepare posts — you approve each one");
  assert.equal(opts[2].label, "Auto-publish where allowed");
  assert.match(opts[0].description, /can't create or change anything/i);
  assert.match(opts[2].description, /Bluesky/);
  assert.match(opts[2].description, /Every other platform needs your approval or isn't available through the API yet\. A post you approved or made yourself waits for you again if it is moved earlier\.$/);
  assert.doesNotMatch(opts[2].description, /Instagram|YouTube/);

  const two = plain(m.modeOptions({ ...modes, x: "auto" }));
  assert.match(two[2].description, /Bluesky and X/);
  const none = plain(m.modeOptions({ ...modes, bluesky: "approval" }));
  assert.match(none[2].description, /no platform allows this yet/i);
  assert.doesNotMatch(none[2].description, /Bluesky/);

  assert.equal(m.modeLabel("read"), "Read only");
  assert.equal(m.modeLabel("auto"), "Auto-publish where allowed");
  assert.equal(m.modeLabel("prepare"), "Prepare posts — you approve each one");
});

test("activity wording: every audit action, outcome and channel has plain words", () => {
  const m = s();
  const actions = [
    "request_denied", "key_created", "key_updated", "key_revoked", "upload_ticket_created", "upload_completed",
    "upload_rejected", "post_created", "post_updated", "post_cancelled", "post_retried", "group_approved",
    "group_rejected", "group_expired", "approval_denied", "ai_consent",
  ];
  for (const a of actions) {
    const label = m.actionLabel(a);
    assert.ok(label && !label.includes("_"), `${a} -> ${label}`);
  }
  assert.equal(m.actionLabel("key_created"), "Key created");
  assert.equal(m.actionLabel("something_new"), "Something new");
  assert.equal(m.outcomeLabel("ok"), "Done");
  assert.equal(m.outcomeLabel("denied"), "Refused");
  assert.equal(m.outcomeLabel("error"), "Failed");
  assert.equal(m.channelLabel("rest", "post_created"), "API");
  assert.equal(m.channelLabel("mcp", "post_created"), "AI app (MCP)");
  assert.equal(m.channelLabel(null, "key_created"), "Website");
  assert.equal(m.channelLabel(null, "group_expired"), ""); // the nightly worker, not the website
  assert.equal(m.publishModeText("auto"), "Publishes without approval with an Auto key");
  assert.equal(m.publishModeText("approval"), "Needs your approval");
  assert.equal(m.publishModeText("off"), "Not available through the API right now");
});

const key = (over = {}) => ({
  id: "k1", name: "Bot", key_prefix: "cd_live_abcd", mode: "prepare", allowed_account_ids: null,
  expires_at: null, last_used_at: null, revoked_at: null, created_at: "2026-12-01T00:00:00.000Z",
  user_id: "u1", is_mine: true, ...over,
});

test("key state and account summary", () => {
  const m = s();
  assert.equal(m.keyState(key(), NOW), "active");
  assert.equal(m.keyState(key({ revoked_at: "2026-12-05T00:00:00.000Z" }), NOW), "revoked");
  assert.equal(m.keyState(key({ expires_at: "2026-12-09T00:00:00.000Z" }), NOW), "expired");
  assert.equal(m.keyState(key({ expires_at: "2027-01-09T00:00:00.000Z" }), NOW), "active");
  assert.equal(m.keyState(key({ expires_at: "not a date" }), NOW), "expired"); // fail closed, like the server

  const accounts = [{ id: "a1", platform: "bluesky", display_name: "me.bsky" }, { id: "a2", platform: "x", display_name: "@me" }];
  assert.equal(m.accountsSummary(null, accounts), "All my accounts");
  assert.equal(m.accountsSummary(["a1"], accounts), "Bluesky · me.bsky");
  assert.equal(m.accountsSummary(["a1", "a2"], accounts), "Bluesky · me.bsky, X · @me");
  assert.equal(m.accountsSummary(["zz1", "zz2"], accounts), "2 accounts"); // a teammate's key: not my accounts
  assert.equal(m.accountsSummary(["a1", "zz"], accounts), "2 accounts");
  assert.equal(m.accountsSummary(["zz"], accounts), "1 account");
});

test("create form: trims the name, needs at least one picked account, builds the server's body", () => {
  const m = s();
  const unticked = plain(m.emptyKeyForm());
  assert.equal(unticked.consent, false, "the consent box is never pre-ticked");
  assert.match(m.validateKeyForm({ ...unticked, name: "Bot" }).error, /Tick the box/);
  const empty = { ...unticked, consent: true };
  assert.deepEqual(unticked, { name: "", mode: "prepare", allAccounts: true, accountIds: [], expiresInDays: null, consent: false });
  assert.deepEqual(plain(m.EXPIRY_OPTIONS).map((o) => o.value), [null, 30, 90, 365]);

  assert.equal(m.validateKeyForm({ ...empty, name: "   " }).ok, false);
  assert.match(m.validateKeyForm({ ...empty, name: "   " }).error, /name/i);
  assert.equal(m.validateKeyForm({ ...empty, name: "x".repeat(61) }).ok, false);
  assert.match(m.validateKeyForm({ ...empty, name: "Bot", allAccounts: false, accountIds: [] }).error, /at least one account/i);

  assert.deepEqual(plain(m.validateKeyForm({ ...empty, name: "  My bot " })), {
    ok: true,
    body: { name: "My bot", mode: "prepare", allowed_account_ids: null, expires_in_days: null },
  });
  assert.deepEqual(
    plain(m.validateKeyForm({ name: "Bot", mode: "auto", allAccounts: false, accountIds: ["a1", "a1", "a2"], expiresInDays: 90, consent: true })),
    { ok: true, body: { name: "Bot", mode: "auto", allowed_account_ids: ["a1", "a2"], expires_in_days: 90 } },
  );
  // A picked list is ignored when "All my accounts" is on: null, never [].
  assert.equal(m.validateKeyForm({ ...empty, name: "Bot", accountIds: ["a1"] }).body.allowed_account_ids, null);
});

test("edit form: starts from the key, sends only what changed, never the expiry", () => {
  const m = s();
  const k = key({ allowed_account_ids: ["a1"], mode: "read", expires_at: "2027-01-01T00:00:00.000Z" });
  const form = plain(m.formFromKey(k));
  assert.deepEqual(form, { name: "Bot", mode: "read", allAccounts: false, accountIds: ["a1"], expiresInDays: null, consent: false });
  assert.match(m.keyUpdateBody(k, form).error, /nothing changed/i);
  assert.deepEqual(plain(m.keyUpdateBody(k, { ...form, name: " Bot 2 " })), { ok: true, body: { name: "Bot 2" } });
  assert.deepEqual(plain(m.keyUpdateBody(k, { ...form, mode: "prepare", allAccounts: true })), {
    ok: true,
    body: { mode: "prepare", allowed_account_ids: null },
  });
  assert.deepEqual(plain(m.keyUpdateBody(k, { ...form, accountIds: ["a2", "a1"] })), { ok: true, body: { allowed_account_ids: ["a2", "a1"] } });
  assert.equal(m.keyUpdateBody(k, { ...form, accountIds: ["a1"], expiresInDays: 30 }).ok, false); // expiry is not editable: no change
  assert.match(m.keyUpdateBody(k, { ...form, accountIds: [] }).error, /at least one account/i);
  assert.equal("expires_in_days" in m.keyUpdateBody(k, { ...form, name: "New" }).body, false);
});

test("keys reducer: load, create, update, revoke keep the active count right", () => {
  const m = s();
  let st = m.keysReducer(m.EMPTY_KEYS, { type: "loaded", keys: [key()], activeCount: 1, limit: 2 }, NOW);
  assert.deepEqual(plain(st), { keys: [key()], activeCount: 1, limit: 2 });

  st = m.keysReducer(st, { type: "created", key: key({ id: "k2", name: "New" }) }, NOW);
  assert.deepEqual(plain(st.keys.map((k) => k.id)), ["k2", "k1"]);
  assert.equal(st.activeCount, 2);
  // the same create twice (double response) does not duplicate or double count
  st = m.keysReducer(st, { type: "created", key: key({ id: "k2", name: "New" }) }, NOW);
  assert.equal(st.keys.length, 2);
  assert.equal(st.activeCount, 2);

  st = m.keysReducer(st, { type: "updated", key: key({ id: "k1", name: "Renamed" }) }, NOW);
  assert.equal(st.keys.find((k) => k.id === "k1").name, "Renamed");
  assert.equal(st.activeCount, 2);

  st = m.keysReducer(st, { type: "revoked", id: "k1", revokedAt: "2026-12-10T12:00:00.000Z" }, NOW);
  assert.equal(st.keys.find((k) => k.id === "k1").revoked_at, "2026-12-10T12:00:00.000Z");
  assert.equal(st.activeCount, 1);
  // revoking again (already revoked) changes nothing
  st = m.keysReducer(st, { type: "revoked", id: "k1", revokedAt: "2026-12-10T12:05:00.000Z" }, NOW);
  assert.equal(st.keys.find((k) => k.id === "k1").revoked_at, "2026-12-10T12:00:00.000Z");
  assert.equal(st.activeCount, 1);

  // revoking an expired key does not lower the count (it was not counted)
  let ex = m.keysReducer(m.EMPTY_KEYS, { type: "loaded", keys: [key({ expires_at: "2026-12-01T00:00:00.000Z" })], activeCount: 0, limit: 2 }, NOW);
  ex = m.keysReducer(ex, { type: "revoked", id: "k1", revokedAt: "2026-12-10T12:00:00.000Z" }, NOW);
  assert.equal(ex.activeCount, 0);
});

test("activity paging: next pages append in order, a repeated event is not shown twice", () => {
  const m = s();
  const ev = (id) => ({ id, at: "2026-12-10T00:00:00.000Z", action: "post_created", outcome: "ok", target_type: null, target_id: null, key_name: "Bot", detail: null, channel: "rest" });
  const first = m.appendEvents([], [ev("e3"), ev("e2")]);
  assert.deepEqual(plain(first.map((e) => e.id)), ["e3", "e2"]);
  const more = m.appendEvents(first, [ev("e2"), ev("e1")]);
  assert.deepEqual(plain(more.map((e) => e.id)), ["e3", "e2", "e1"]);
  assert.equal(m.activityUrl("/api/api-keys/activity", null), "/api/api-keys/activity");
  assert.equal(m.activityUrl("/api/api-keys/activity", "opaque cursor/+="), "/api/api-keys/activity?before=opaque%20cursor%2F%2B%3D");
});

test("error text: v1 envelope message, website string errors, and neutral fallbacks", () => {
  const m = s();
  assert.equal(m.errorText({ ok: false, error: { code: "too_many_keys", message: "You already have 2 active keys, the most this workspace allows. Revoke one first." } }, "x"),
    "You already have 2 active keys, the most this workspace allows. Revoke one first.");
  assert.equal(m.errorText({ ok: false, error: "Server error" }, "Could not load."), "Server error");
  assert.equal(m.errorText(null, "Could not load."), "Could not load.");
  assert.equal(m.errorText({ ok: false, error: { code: "x" } }, "Could not load."), "Could not load.");
  assert.equal(m.errorCode({ ok: false, error: { code: "api_access_disabled", message: "m" } }), "api_access_disabled");
  assert.equal(m.errorCode({ ok: false, error: "nope" }), null);
  assert.equal(m.errorCode(null), null);
});

test("the module is import-free and the tab shows no plan, price or sales wording", () => {
  const mod = fs.readFileSync(path.join(root, "src/lib/apiSetupSnippets.ts"), "utf8");
  assert.doesNotMatch(mod, /^\s*import\s/m);
  const tab = fs.readFileSync(path.join(root, "src/components/settings/ApiAccessTab.tsx"), "utf8");
  for (const text of [mod, tab]) {
    assert.doesNotMatch(text, /\b(Creator|Team plan|upgrade|pricing|price|\$\d|contact sales)\b/i);
  }
  assert.doesNotMatch(tab, /console\.(log|info|debug)/); // nothing that could print a key
});

// ── Final fix wave: the Settings tab ──

test("edit form drops allow-list ids that are no longer among the person's accounts", () => {
  const m = s();
  const mine = [{ id: "a1", platform: "bluesky", display_name: "me.bsky" }, { id: "a2", platform: "x", display_name: "@me" }];
  const form = plain(m.formFromKey(key({ allowed_account_ids: ["a1", "gone", "a2"] }), mine));
  assert.deepEqual(form.accountIds, ["a1", "a2"]);
  assert.equal(form.allAccounts, false);
  // Saving it sends the cleaned list (the stale id is not sent back).
  assert.deepEqual(plain(m.keyUpdateBody(key({ allowed_account_ids: ["a1", "gone", "a2"] }), form)), { ok: true, body: { allowed_account_ids: ["a1", "a2"] } });
  // All of them gone: nothing is picked, so the form asks for a pick.
  const none = plain(m.formFromKey(key({ allowed_account_ids: ["gone"] }), mine));
  assert.deepEqual([none.allAccounts, none.accountIds], [false, []]);
  assert.deepEqual(plain(m.formFromKey(key({ allowed_account_ids: null }), mine)).allAccounts, true);
});

test("an account refused on save is taken off the form, with words that say so", () => {
  const m = s();
  const form = { ...m.emptyKeyForm(), allAccounts: false, accountIds: ["a1", "a2"] };
  const out = plain(m.withoutRefusedAccount(form, { ok: false, error: { code: "account_not_allowed", message: "x", details: { account_id: "a2" } } }));
  assert.deepEqual(out.accountIds, ["a1"]);
  assert.equal(m.STALE_ACCOUNT_MESSAGE, "An account you picked is no longer connected to you, so it was taken off the list. Check the accounts and try again.");
  assert.doesNotMatch(m.STALE_ACCOUNT_MESSAGE, /reload/i);
  // Without an account id: the form is unchanged.
  assert.deepEqual(plain(m.withoutRefusedAccount(form, { ok: false, error: { code: "account_not_allowed" } })).accountIds, ["a1", "a2"]);
});

test("revoke and per-key buttons name the key; the panel warns about the key in the text", () => {
  const m = s();
  assert.equal(m.revokePrompt("Night bot"), "Revoke \u201cNight bot\u201d? Anything using it stops working at once.");
  assert.equal(m.keyButtonLabel("Edit", "Night bot"), "Edit key Night bot");
  assert.equal(m.keyButtonLabel("Revoke", "Night bot"), "Revoke key Night bot");
  assert.equal(m.NEW_KEY_TEXT_WARNING, "Anyone who sees this text can use the key. Revoke it here if it leaks.");
});

test("the tab: the shared dialog (it keeps focus inside), focus back to Create key, leave warning, copy cleanup, labels, live Copied, no connector promise", () => {
  const tab = fs.readFileSync(path.join(root, "src/components/settings/ApiAccessTab.tsx"), "utf8");
  assert.match(tab, /<Modal labelledBy="new-key-title"/);
  assert.match(tab, /addEventListener\("beforeunload"/);
  assert.match(tab, /createButtonRef\.current\?\.focus\(\)/);
  assert.match(tab, /finally \{\s*ta\.remove\(\);/);
  assert.match(tab, /aria-label=\{keyButtonLabel\("Edit", k\.name\)\}/);
  assert.match(tab, /aria-label=\{keyButtonLabel\("Revoke", k\.name\)\}/);
  assert.match(tab, /revokePrompt\(k\.name\)/);
  assert.match(tab, /aria-live="polite"[^>]*>\s*\{state === "copied"/);
  assert.match(tab, /has-\[:focus-visible\]:ring/);
  assert.match(tab, /NEW_KEY_TEXT_WARNING/);
  assert.doesNotMatch(tab, /coming separately/);
  assert.doesNotMatch(tab, /Reload the page and pick again/);
});

test("the approval email toggle is shown only when the AI & API tab is on for the workspace", () => {
  const page = fs.readFileSync(path.join(root, "src/app/settings/page.tsx"), "utf8");
  assert.match(page, /\{apiTabEnabled && \(\s*<div className="p-5">\s*<div className="flex items-center justify-between">\s*<div>\s*<div className="font-medium">Post needs your approval<\/div>/);
});

// ── Phase 1b: MCP connector setup ──

test("MCP snippets: the /api/mcp URL, a placeholder key, every client, and why ChatGPT waits", () => {
  const m = s();
  assert.equal(m.mcpUrl("https://clipdash.test"), "https://clipdash.test/api/mcp");
  assert.equal(m.mcpUrl("https://clipdash.test/"), "https://clipdash.test/api/mcp");
  const list = m.mcpClientSnippets("https://clipdash.test");
  assert.deepEqual([...list.map((c) => c.id)], ["claude", "claude_code", "grok", "cursor", "codex", "chatgpt"]);
  for (const c of list) {
    assert.doesNotMatch(allText(c), /cd_live_[A-Za-z0-9_-]{43}/, c.id);
    if (c.id !== "chatgpt") assert.match(allText(c), /https:\/\/clipdash\.test\/api\/mcp/, c.id);
  }
  const by = Object.fromEntries(list.map((c) => [c.id, c.text]));
  assert.match(by.cursor, /"Authorization": "Bearer \$\{env:CLIPDASH_API_KEY\}"/);
  assert.match(by.codex, /bearer_token_env_var = "CLIPDASH_API_KEY"/);
  assert.match(by.chatgpt, /sign-in/);
});

test("MCP snippets print the just-created key only when it is a real key, like curlSnippet", () => {
  const REAL = `cd_live_${"A".repeat(43)}`;
  const withKey = Object.fromEntries(s().mcpClientSnippets("https://clipdash.test", REAL).map((c) => [c.id, allText(c)]));
  for (const id of ["claude", "claude_code", "grok", "cursor", "codex"]) assert.ok(withKey[id].includes(REAL), id);
  for (const notAKey of [null, "", "cd_live_short", "sk-something"]) {
    for (const c of s().mcpClientSnippets("https://clipdash.test", notAKey)) assert.doesNotMatch(allText(c), /cd_live_(?!YOUR_KEY)/, c.id);
  }
});

test("Claude Code: one copyable block per shell, each with only that shell's lines", () => {
  const blocksOf = (key) => {
    const cc = s().mcpClientSnippets("https://clipdash.test", key).find((c) => c.id === "claude_code");
    assert.ok(Array.isArray(cc.blocks) && cc.blocks.length === 2, "two blocks");
    return cc;
  };
  const cc = blocksOf(undefined);
  const [bash, ps] = cc.blocks;
  assert.equal(bash.label, "macOS / Linux (bash, zsh)");
  assert.equal(ps.label, "Windows (PowerShell)");
  // Each block is exactly: set the variable, then register the connector, in that shell's syntax.
  assert.deepEqual(bash.text.split("\n"), [
    "export CLIPDASH_API_KEY=cd_live_YOUR_KEY",
    'claude mcp add --transport http clipdash https://clipdash.test/api/mcp --header "Authorization: Bearer $CLIPDASH_API_KEY"',
  ]);
  assert.deepEqual(ps.text.split("\n"), [
    '$env:CLIPDASH_API_KEY = "cd_live_YOUR_KEY"',
    'claude mcp add --transport http clipdash https://clipdash.test/api/mcp --header "Authorization: Bearer $env:CLIPDASH_API_KEY"',
  ]);
  assert.doesNotMatch(bash.text, /\$env:/);
  assert.doesNotMatch(ps.text, /\bexport /);
  assert.doesNotMatch(ps.text, /\$CLIPDASH_API_KEY/);
  // No prose inside a block: every line runs in its shell.
  for (const b of cc.blocks) for (const line of b.text.split("\n")) assert.match(line, /^(export |\$env:|claude mcp add )/, line);
  // The command line itself never carries the key; it reads the variable.
  for (const b of cc.blocks) for (const line of b.text.split("\n").filter((l) => l.startsWith("claude mcp add"))) assert.doesNotMatch(line, /cd_live_/);
  // The real key only when it is a real key (the new-key dialog), the placeholder otherwise.
  const real = blocksOf(REAL_KEY).blocks;
  assert.equal(real[0].text.split("\n")[0], `export CLIPDASH_API_KEY=${REAL_KEY}`);
  assert.equal(real[1].text.split("\n")[0], `$env:CLIPDASH_API_KEY = "${REAL_KEY}"`);
  for (const notAKey of [null, "", "cd_live_short"]) {
    for (const b of blocksOf(notAKey).blocks) assert.match(b.text, /cd_live_YOUR_KEY/);
  }
  assert.equal(cc.note, "This saves the key in Claude Code's settings on this computer. Revoke the key here if that computer is shared or lost.");
  // The whole-tab text holds no command of either shell, so nothing copies both at once.
  assert.doesNotMatch(cc.text, /\$env:|export |claude mcp add/);
});

test("no other MCP tab mixes shells in one copyable text", () => {
  const bashOnly = /^\s*export \w+=/m;
  const psOnly = /\$env:\w+\s*=/m;
  for (const c of s().mcpClientSnippets("https://clipdash.test")) {
    for (const text of [c.text, ...(c.blocks ?? []).map((b) => b.text)]) {
      assert.ok(!(bashOnly.test(text) && psOnly.test(text)), `${c.id} mixes bash and PowerShell`);
    }
  }
  const mod = fs.readFileSync(path.join(root, "src/lib/apiSetupSnippets.ts"), "utf8");
  assert.doesNotMatch(mod, /^\s*import\s/m);
});

test("the tab gives each Claude Code block its own label and Copy button, and shows the note", () => {
  const tab = fs.readFileSync(path.join(root, "src/components/settings/ApiAccessTab.tsx"), "utf8");
  assert.match(tab, /blocks\.map\(/);
  assert.match(tab, /<CopyButton text=\{b\.text\}/);
  assert.match(tab, /\.note/);
});

test("agent instructions cover account ids, both upload paths, idempotency and approval", () => {
  const text = s().mcpAgentInstructions();
  for (const must of [/list_accounts/, /never guess/i, /complete_upload/, /browser_upload_url/, /idempotency_key/, /duplicate_post/, /approval_url/, /UTC offset/, /warnings/]) assert.match(text, must);
});

test("the AI & API tab shows the MCP clients and no 'coming' wording", () => {
  const tab = fs.readFileSync(path.join(root, "src/components/settings/ApiAccessTab.tsx"), "utf8");
  assert.match(tab, /mcpClientSnippets\(site, apiKey\)/);
  assert.match(tab, /mcpAgentInstructions\(/);
  assert.match(tab, /mcpUrl\(site\)/);
  assert.doesNotMatch(tab, /coming (soon|separately|later)|until then/i);
});
