// Run: node --test scripts/test-meta-webhooks.mjs
// The Facebook and Instagram webhooks take only what Meta signed, and never log what it says.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { loadTs, callRoute, nextServer } from "./harness.mjs";

const env = { FACEBOOK_APP_SECRET: "fb", INSTAGRAM_APP_SECRET: "ig" };
const body = JSON.stringify({ object: "page", entry: [{ text: "a private comment" }] });
const signed = (secret, text = body) => `sha256=${crypto.createHmac("sha256", secret).update(text).digest("hex")}`;

for (const name of ["facebook", "instagram"]) {
  const post = async (signature, over = env) => {
    const logs = [];
    const log = (...a) => logs.push(a.join(" "));
    const route = loadTs(`src/app/api/webhooks/${name}/route.ts`, { env: over, mocks: { "next/server": nextServer }, console: { log, warn: log, error: log, info: log } });
    const res = await callRoute(route.POST, { method: "POST", body, headers: signature ? { "x-hub-signature-256": signature } : {} });
    assert.deepEqual(logs, []);
    return res.status;
  };
  test(`${name}: a signed event is acknowledged, anything else is refused, and nothing is logged`, async () => {
    assert.equal(await post(signed("fb")), 200);
    assert.equal(await post(signed("ig")), 200);
    for (const bad of [null, "", "sha256=", signed("other"), signed("fb", "{}"), signed("fb").slice(7)]) assert.equal(await post(bad), 403, String(bad));
    assert.equal(await post(signed(""), {}), 403, "no secret set");
  });
}
