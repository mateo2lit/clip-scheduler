// Run: node --test scripts/test-settings-tabs.mjs
// Links into Settings must open a tab that exists.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./harness.mjs";
import { settingsTabFor } from "../src/lib/settingsTabs.ts";
import { countPostGroups } from "../src/lib/failedPosts.ts";

const tab = (q, hash) => settingsTabFor(new URLSearchParams(q), hash);

test("tab names, older names and hashes", () => {
  assert.equal(tab("tab=queue"), "queue");
  assert.equal(tab("tab=connections"), "connected");
  assert.equal(tab("tab=billing"), "subscription");
  assert.equal(tab("", "#team"), "team");
  assert.equal(tab("tab=constructor"), null);
  assert.equal(tab(""), null);
});

test("coming back from connecting an account or from checkout opens the matching tab", () => {
  assert.equal(tab("connected=youtube"), "connected");
  assert.equal(tab("error=expired"), "connected");
  assert.equal(tab("checkout=canceled"), "subscription");
  assert.equal(tab("tab=team&connected=x"), "team");
});

test("every Settings link in the app names a real tab", () => {
  const files = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => /\.(tsx?|mdx)$/.test(f));
  let links = 0;
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, "src", file), "utf8");
    for (const [, name] of text.matchAll(/(?<!facebook\.com)\/settings\?tab=([a-z_-]+)/g)) {
      links++;
      assert.ok(tab(`tab=${name}`), `${file}: tab=${name}`);
    }
  }
  assert.ok(links > 0);
});

test("the dashboard counts failed posts per group, not per platform", () => {
  assert.equal(countPostGroups([{ id: "1", group_id: "g" }, { id: "2", group_id: "g" }, { id: "3", group_id: null }]), 2);
  assert.equal(countPostGroups(null), 0);
});
