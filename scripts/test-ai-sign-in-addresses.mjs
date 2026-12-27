// Run: node --test scripts/test-ai-sign-in-addresses.mjs
// "Sign in with Clip Dash": return addresses, the list of known apps, and the two public documents.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { plain, ENV } from "./apiFixtures.mjs";
import { DOCUMENTS } from "./signInFixtures.mjs";

const A = loadTs("src/lib/oauth/addresses.ts");
const K = loadTs("src/lib/oauth/knownApps.ts");
const lib = (file, env = { ...ENV, OAUTH_SIGN_IN: "on" }) => loadTs(`src/lib/oauth/${file}.ts`, { env });

test("a return address must be the registered one, letter for letter", () => {
  const registered = ["https://claude.ai/api/mcp/auth_callback"];
  assert.equal(A.redirectAllowed(registered[0], registered), true);
  for (const bad of [
    "https://claude.ai/api/mcp/auth_callback/", "https://claude.ai/api/mcp/auth_callback?x=1", "https://claude.ai/api/mcp/auth_callback#x", "https://claude.ai/api/mcp/../mcp/auth_callback",
    "https://CLAUDE.ai/api/mcp/auth_callback", "https://claude.ai:443/api/mcp/auth_callback", "https://claude.ai:8443/api/mcp/auth_callback", "http://claude.ai/api/mcp/auth_callback",
    "https://claude.ai.evil.com/api/mcp/auth_callback", "https://claude.ai@evil.com/api/mcp/auth_callback", "https://evil.com/api/mcp/auth_callback", "https://claude.ai\\@evil.com/api/mcp/auth_callback",
    "https://claude.ai/other", "javascript:alert(1)", "data:text/html,x", "cursor://anysphere.cursor-mcp/oauth/callback", "//claude.ai/api/mcp/auth_callback", "", null, undefined, 7, registered, `https://claude.ai/${"a".repeat(1000)}`,
  ]) assert.equal(A.redirectAllowed(bad, registered), false, String(bad));
});

test("on the person's own computer only the port may differ", () => {
  const registered = ["http://localhost/callback", "http://127.0.0.1:8787/callback", "http://[::1]/cb?a=1"];
  for (const good of ["http://localhost:3118/callback", "http://localhost/callback", "http://127.0.0.1:1/callback", "http://127.0.0.1:65535/callback", "http://[::1]:9/cb?a=1"]) assert.equal(A.redirectAllowed(good, registered), true, good);
  for (const bad of [
    "http://localhost:3118/other", "http://localhost:3118/callback/", "http://localhost:3118/callback?x=1", "http://localhost:3118/callback#x", "http://localhost.evil.com/callback", "http://localhost:3@evil.com/callback",
    "http://127.0.0.1.evil.com/callback", "http://127.0.0.2/callback", "http://2130706433/callback", "http://0x7f.1/callback", "http://0.0.0.0/callback", "http://LOCALHOST/callback", "http://localhost\\@evil.com/callback",
    "https://localhost:3118/callback", "http://localhost:0/callback", "http://localhost:65536/callback", "http://localhost:/callback", "http://[::1]:9/cb", "http://[::ffff:127.0.0.1]/callback", "http://localhost:80 /callback", "http://user@localhost/callback",
  ]) assert.equal(A.redirectAllowed(bad, registered), false, bad);
  assert.equal(A.redirectAllowed("http://evil.com/callback", ["http://evil.com/callback"]), false, "plain http elsewhere is refused even when registered");
  assert.equal(A.redirectAllowed("cursor://x/y", ["cursor://x/y"]), false, "so is any other scheme");
});

test("answers are added to the address without changing it", () => {
  assert.equal(A.answerUrl("https://a.test/cb", { code: "c d", state: "a&b=1", iss: "https://clipdash.test" }), "https://a.test/cb?code=c+d&state=a%26b%3D1&iss=https%3A%2F%2Fclipdash.test");
  assert.equal(A.answerUrl("http://localhost:3/cb?x=1", { error: "access_denied", state: null }), "http://localhost:3/cb?x=1&error=access_denied");
});

test("every known app's published document gives it a way in, on its own hosts only", () => {
  for (const [address, d] of Object.entries(DOCUMENTS)) {
    const app = K.appByMetadata(address);
    assert.ok(app, address);
    assert.deepEqual(plain(K.usableRedirects(app, d.redirect_uris)), d.redirect_uris, app.id);
    assert.deepEqual(plain(K.usableRedirects(app, ["https://evil.example/cb", "https://claude.ai.evil.example/cb", "javascript:x"])), [], app.id);
  }
  assert.deepEqual(plain(K.usableRedirects(K.appByMetadata("https://claude.ai/oauth/mcp-oauth-client-metadata"), ["http://localhost/callback"])), [], "Claude on the web never returns to a computer");
  for (const other of ["https://claude.ai/oauth/other", "https://claude.ai/oauth/mcp-oauth-client-metadata/", "https://evil.example/oauth/client.json", ""]) assert.equal(K.appByMetadata(other), null, other);
});

test("an app that registers itself must bring addresses of one known app, and only those", () => {
  const match = (...uris) => { const m = K.matchRegistration(uris); return m && [m.app.name, plain(m.redirectUris)]; };
  const grok = "https://grok.com/connectors-oauth-exchange-code/";
  assert.deepEqual(match(grok), ["Grok", [grok]]);
  assert.equal(match(grok.slice(0, -1)), null, "the slash matters");
  assert.deepEqual(match("https://chatgpt.com/connector/oauth/AbC_-9")[0], "ChatGPT");
  assert.equal(match("https://chatgpt.com/connector/oauth/a/b"), null);
  assert.deepEqual(match("https://claude.com/api/mcp/auth_callback")[0], "Claude");
  // Next to addresses only its owner has, those on the computer and cursor:// belong to the same app; cursor:// is left out.
  const cursor = ["https://www.cursor.com/agents/mcp/oauth/callback", "http://localhost:8787/callback"];
  assert.deepEqual(match(...cursor, "cursor://anysphere.cursor-mcp/oauth/callback"), ["Cursor", cursor]);
  assert.equal(match("cursor://anysphere.cursor-mcp/oauth/callback"), null, "nothing left that we can use");
  assert.deepEqual(match("https://vscode.dev/redirect", "http://127.0.0.1:33418/")[0], "Visual Studio Code");
  // Any address that is not the app's own spoils the whole registration.
  assert.equal(match(grok, "https://evil.example/cb"), null);
  assert.equal(match(grok, "https://claude.ai/api/mcp/auth_callback"), null, "two apps at once");
  assert.equal(match("https://claude.ai/api/mcp/auth_callback", "http://localhost/callback"), null);
  assert.equal(match("https://evil.example/cb"), null);
  assert.equal(match(), null);
  // This computer alone proves nothing, so it gets no app's name.
  assert.deepEqual(match("http://localhost:4000/callback", "http://127.0.0.1:4000/callback")[0], "An app on your computer");
  assert.equal(match("http://localhost:4000/evil"), null);
  assert.equal(match("http://localhost:4000/callback?next=x"), null);
});

test("approving in the chat is offered only when the app returns to claude.ai, claude.com or chatgpt.com, and nowhere else", () => {
  const may = K.mayOfferChatApproval;
  assert.equal(may("claude.ai", ["https://claude.ai/api/mcp/auth_callback"]), true);
  assert.equal(may("chatgpt.com", ["https://chatgpt.com/connector_platform_oauth_redirect"]), true);
  assert.equal(may("localhost", ["http://localhost/callback"]), false);
  assert.equal(may("claude.ai", ["https://claude.ai/api/mcp/auth_callback", "http://localhost/callback"]), false, "one address on a computer is enough to refuse");
  assert.equal(may("grok.com", ["https://grok.com/connectors-oauth-exchange-code/"]), false);
  assert.equal(may("claude.ai", []), false);
});

test("the documents AI apps read", () => {
  const m = lib("metadata");
  const r = plain(m.resourceMetadata()), s = plain(m.serverMetadata());
  assert.deepEqual(r, { resource: "https://clipdash.test/api/mcp", authorization_servers: ["https://clipdash.test"], scopes_supported: ["clipdash"], bearer_methods_supported: ["header"], resource_name: "Clip Dash" });
  assert.equal(s.issuer, r.authorization_servers[0]);
  assert.deepEqual([s.code_challenge_methods_supported, s.token_endpoint_auth_methods_supported, s.response_types_supported, s.grant_types_supported], [["S256"], ["none"], ["code"], ["authorization_code", "refresh_token"]]);
  assert.deepEqual([s.client_id_metadata_document_supported, s.authorization_response_iss_parameter_supported], [true, true]);
  for (const k of ["authorization_endpoint", "token_endpoint", "revocation_endpoint", "registration_endpoint"]) assert.match(s[k], /^https:\/\/clipdash\.test\/(oauth|api\/oauth)\//, k);
});

test("resource: ours, forgiving the host's case and one slash; everything else is refused", () => {
  const { ownResource, signInEnabled } = lib("config");
  const ours = "https://clipdash.test/api/mcp";
  for (const ok of [undefined, null, "", ours, `${ours}/`, "https://CLIPDASH.test/api/mcp"]) assert.equal(ownResource(ok), ours, String(ok));
  for (const bad of ["https://clipdash.test", "https://clipdash.test/api/v1", "http://clipdash.test/api/mcp", "https://clipdash.test:8443/api/mcp", `${ours}//`, `${ours}?x=1`, `${ours}#x`, "https://a@clipdash.test/api/mcp", "https://evil.test/api/mcp", `${ours}/Codex (abc)`, "nonsense"]) assert.equal(ownResource(bad), null, bad);
  assert.equal(signInEnabled(), true);
  for (const off of [undefined, "", "off", "true", "1", "yes"]) assert.equal(lib("config", { OAUTH_SIGN_IN: off }).signInEnabled(), false, String(off));
});

test("where the browser may go after an answer", () => {
  const { isReturnAddress } = loadTs("src/lib/oauth/accessForm.ts");
  for (const ok of ["https://claude.ai/api/mcp/auth_callback?code=x", "http://localhost:3118/callback?code=x", "http://127.0.0.1:1/?x", "http://[::1]:5/cb?x"]) assert.equal(isReturnAddress(ok), true, ok);
  for (const bad of ["javascript:alert(1)", "http://evil.example/", "http://localhost.evil.example/", "https:/x", "//evil", "data:x", undefined, null]) assert.equal(isReturnAddress(bad), false, String(bad));
});
