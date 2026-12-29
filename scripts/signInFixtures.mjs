// Shared by scripts/test-ai-sign-in-*.mjs (not a test itself): the real route handlers of "Sign in with
// ClipDash" on an in-memory database, and an AI app and a browser that use them.
import crypto from "node:crypto";
import * as realFetcher from "../src/lib/oauth/fetchDocument.ts";
import { COLUMNS, ENV, NOW, T, U, UNIQUE, emailMock, iso, loadService, seedWorkspace } from "./apiFixtures.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { SIGN_IN_COLUMNS, SIGN_IN_RPCS, SIGN_IN_UNIQUE } from "./fakeSignIn.mjs";
import { mcpLibMocks } from "./mcpFixtures.mjs";

export const SITE = "https://clipdash.test";
export const RESOURCE = `${SITE}/api/mcp`;
export const ON = { ...ENV, OAUTH_SIGN_IN: "on" };
export const CONSENT = "2026-12-27";

export const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
export const CLAUDE_CODE = "https://claude.ai/oauth/claude-code-client-metadata";
export const CHATGPT = "https://chatgpt.com/oauth/client.json";
export const CLAUDE_BACK = "https://claude.ai/api/mcp/auth_callback";
const doc = (client_id, redirect_uris, extra = {}) => ({ client_id, client_name: "whatever it says", redirect_uris, response_types: ["code"], token_endpoint_auth_method: "none", ...extra });
/** The apps' own documents as published on 27 December 2026 (the parts that matter). */
export const DOCUMENTS = {
  [CLAUDE]: doc(CLAUDE, [CLAUDE_BACK]),
  [CLAUDE_CODE]: doc(CLAUDE_CODE, ["http://localhost/callback", "http://127.0.0.1/callback"]),
  [CHATGPT]: doc(CHATGPT, ["https://chatgpt.com/connector_platform_oauth_redirect"], { token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] }),
  "https://chatgpt.com/oauth/codex/client.json": doc("https://chatgpt.com/oauth/codex/client.json", ["http://127.0.0.1/callback", "http://localhost/callback"]),
  "https://cursor.com/oauth/mcp-client.json": doc("https://cursor.com/oauth/mcp-client.json", ["https://www.cursor.com/agents/mcp/oauth/callback", "https://www.cursor.com/bot/mcp/oauth/callback", "https://grok.com/connectors-oauth-exchange-code/", "http://localhost:8787/callback", "http://127.0.0.1:8787/callback"]),
  "https://vscode.dev/oauth/client-metadata.json": doc("https://vscode.dev/oauth/client-metadata.json", ["http://127.0.0.1:33418/", "https://vscode.dev/redirect"]),
  "https://grok.com/oauth/mcp-client.json": doc("https://grok.com/oauth/mcp-client.json", ["https://grok.com/connectors-oauth-exchange-code/", "https://console.x.ai/connectors-oauth-exchange-code/", "http://localhost:8787/callback", "http://127.0.0.1:8787/callback"]),
};

/** A website session token: shaped like Supabase's, without a client_id claim. */
export const sessionToken = (who) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: who, role: "authenticated" })).toString("base64url")}.sig`;
export const SESSION = { me: sessionToken(U.me), mate: sessionToken(U.mate), outsider: sessionToken(U.outsider) };

export const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");
export const VERIFIER = "v".repeat(20) + "-._~" + "9".repeat(30);
export const challenge = (v = VERIFIER) => crypto.createHash("sha256").update(v).digest("base64url");

/**
 * @param o.env, o.seed (extra rows), o.documents (address -> document, or a function), o.db (another one's database, to look at it with other settings)
 */
export function signIn({ env = ON, seed = {}, documents = DOCUMENTS, now = NOW, db: sharedDb = null, emails = emailMock() } = {}) {
  const users = Object.fromEntries(Object.entries(U).map(([k, id]) => [id, { id, email: `${k}@example.test`, email_confirmed_at: iso(NOW) }]));
  const db = sharedDb ?? fakeSupabase(seedWorkspace(seed), {
    now, users, columns: { ...COLUMNS, api_audit_log: [...COLUMNS.api_audit_log, "connection_id"], ...SIGN_IN_COLUMNS }, unique: { ...UNIQUE, ...SIGN_IN_UNIQUE }, rpcs: SIGN_IN_RPCS,
    sessions: Object.fromEntries(Object.entries(SESSION).map(([k, t]) => [t, users[U[k]]])),
  });
  // This fixture exercises a workspace in which two users both have access.
  if (!sharedDb && !seed.teams) db.tables.teams[0].plan = "team";
  const fetched = [];
  const logs = [];
  const log = (...a) => logs.push(a.map(String).join(" "));
  const fetchDocument = async (url) => {
    fetched.push(url.href);
    const found = documents[url.href];
    if (typeof found === "function") return found();
    if (!found) throw new Error("status 404");
    return { json: structuredClone(found), cacheControl: "public, max-age=300" };
  };
  const loaded = new Map();
  const load = (file) => {
    if (!loaded.has(file)) {
      loaded.set(file, loadService(file, db, { env, emails, mocks: { ...mcpLibMocks(), "./fetchDocument": { ...realFetcher, fetchDocument } }, console: { log, info: log, warn: log, error: log } }));
    }
    return loaded.get(file);
  };
  const s = { db, env, emails, fetched, logs, load, jar: new Map(), rows: (t) => db.tables[t] ?? [] };

  const ip = { "x-forwarded-for": "203.0.113.9" };
  s.authorizeUrl = (over = {}) => {
    const q = { response_type: "code", client_id: CLAUDE, redirect_uri: CLAUDE_BACK, state: "st-1", code_challenge: challenge(), code_challenge_method: "S256", resource: RESOURCE, scope: "clipdash", ...over };
    return `${SITE}/oauth/authorize?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined))}`;
  };
  /** The browser opens the app's link. Keeps the cookie. → { status, location (URL), r } */
  s.open = async (over = {}, { url = s.authorizeUrl(over), headers = {}, jar = s.jar } = {}) => {
    const res = await load("src/app/oauth/authorize/route.ts").GET(new Request(url, { headers: { ...ip, ...headers } }));
    const cookie = res.headers.get("set-cookie");
    if (cookie) jar.set(cookie.split("=")[0], cookie.split(";")[0]);
    const location = res.headers.get("location") ? new URL(res.headers.get("location")) : null;
    return { status: res.status, location, cookie, headers: res.headers, r: location?.searchParams.get("r") ?? null };
  };
  const cookies = (jar) => [...jar.values()].join("; ");
  const answer = async (res) => ({ status: res.status, body: await res.json().catch(() => null), headers: res.headers });
  s.view = async (r, { session = SESSION.me, jar = s.jar } = {}) =>
    answer(await load("src/app/api/oauth/consent/route.ts").GET(new Request(`${SITE}/api/oauth/consent?r=${r}`, { headers: { cookie: cookies(jar), ...(session ? { authorization: `Bearer ${session}` } : {}) } })));
  s.answer = async (r, body = {}, { session = SESSION.me, jar = s.jar, origin = SITE, type = "application/json" } = {}) =>
    answer(await load("src/app/api/oauth/consent/route.ts").POST(new Request(`${SITE}/api/oauth/consent`, {
      method: "POST", headers: { cookie: cookies(jar), "content-type": type, ...(origin ? { origin } : {}), ...(session ? { authorization: `Bearer ${session}` } : {}) },
      body: JSON.stringify({ r, decision: "allow", mode: "prepare", account_ids: [], consent: CONSENT, ...body }),
    })));
  s.token = async (fields, { headers = {}, raw } = {}) =>
    answer(await load("src/app/api/oauth/token/route.ts").POST(new Request(`${SITE}/api/oauth/token`, {
      method: "POST", headers: { ...ip, "content-type": "application/x-www-form-urlencoded", ...headers },
      body: raw ?? new URLSearchParams(Object.entries(fields).filter(([, v]) => v !== undefined)).toString(),
    })));
  s.swap = (code, over = {}) => s.token({ grant_type: "authorization_code", code, client_id: CLAUDE, redirect_uri: CLAUDE_BACK, code_verifier: VERIFIER, resource: RESOURCE, ...over });
  s.refresh = (refresh_token, over = {}) => s.token({ grant_type: "refresh_token", refresh_token, client_id: CLAUDE, resource: RESOURCE, ...over });
  s.revoke = async (token, over = {}) => (await load("src/app/api/oauth/revoke/route.ts").POST(new Request(`${SITE}/api/oauth/revoke`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, ...over }).toString() }))).status;
  s.register = async (redirect_uris, { extra = {}, headers = {} } = {}) =>
    answer(await load("src/app/api/oauth/register/route.ts").POST(new Request(`${SITE}/api/oauth/register`, { method: "POST", headers: { ...ip, "content-type": "application/json", ...headers }, body: JSON.stringify({ redirect_uris, ...extra }) })));
  /** Opens, allows and swaps the code. → { access, refresh, id, code } */
  s.connect = async ({ accounts, mode = "prepare", session = SESSION.me, app = {}, body = {} }) => {
    const { r } = await s.open(app);
    const allowed = await s.answer(r, { account_ids: accounts, mode, ...(mode === "auto" ? { auto_consent: true } : {}), ...body }, { session });
    if (!allowed.body?.ok) throw new Error(`not allowed: ${JSON.stringify(allowed.body)}`);
    const code = new URL(allowed.body.data.redirect_to).searchParams.get("code");
    const got = await s.swap(code, { ...(app.client_id ? { client_id: app.client_id } : {}), ...(app.redirect_uri ? { redirect_uri: app.redirect_uri } : {}) });
    if (got.status !== 200) throw new Error(`no tokens: ${JSON.stringify(got.body)}`);
    return { access: got.body.access_token, refresh: got.body.refresh_token, id: s.rows("oauth_connections").at(-1).id, code };
  };
  s.connection = (id) => s.rows("oauth_connections").find((c) => c.id === id);
  /** Moves rows' times into the past, which is how these tests let time pass. */
  s.age = (table, column, ms, where = () => true) => s.rows(table).filter(where).forEach((row) => { if (row[column]) row[column] = iso(Date.parse(row[column]) - ms); });
  s.page = async (file, method, { session = SESSION.me, body, params = {}, origin = SITE } = {}) =>
    answer(await load(file)[method](new Request(`${SITE}/x`, {
      method, headers: { ...(origin ? { origin } : {}), ...(session ? { authorization: `Bearer ${session}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), { params }));
  s.mcp = (req) => load("src/app/api/mcp/route.ts").POST(req);
  return s;
}
export { T, U, NOW, iso };
