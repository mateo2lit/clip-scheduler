// The permission page's server side: what it shows, and Allow or Cancel. The browser sends only the
// request's id and the person's choices; the app, its address and everything else come from the row we
// saved, and are checked again here.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { siteUrl } from "@/lib/apiV1/urls";
import { isApiEnabledForTeam } from "@/lib/apiV1/rollout";
import type { WebActor } from "@/lib/auth/actor";
import { audit, auditEntryFor } from "@/lib/services/audit";
import { accountChoices, publishModes, readAccountIds, readMode, type AccountChoice } from "./access";
import { answerUrl, redirectAllowed, returnHost } from "./addresses";
import { resolveClient, type OAuthClient } from "./clients";
import { issuer, LIFETIMES, MAX_CONNECTIONS } from "./config";
import { dbFailure } from "./db";
import { AI_CONSENT_VERSION } from "./consentText";
import { tellAboutConnection } from "./emails";
import { PageError } from "./http";
import { signInLimit } from "./limits";
import { declineRequest, openRequest, type SavedRequest } from "./requests";
import { CODE_PREFIX, randomSecret, sha256 } from "./tokens";

/** Why someone cannot connect an app now: their workspace is not on the access list, is paused, or has no accounts. */
export type Unavailable = "not_enabled" | "paused" | "no_accounts";

export type ConsentView = {
  app: { id: string; name: string };
  return_to: { host: string; loopback: boolean };
  user: { email: string | null };
  workspace: { name: string };
  unavailable: Unavailable | null;
  accounts: AccountChoice[];
  publish_modes: Record<string, string>;
  settings_url: string;
};

const GONE = () => new PageError("request_gone", "This sign-in has expired, was already answered, or was opened in another browser. Go back to your AI app and start connecting again.", 410);

async function load(req: Request, id: unknown): Promise<{ request: SavedRequest; client: OAuthClient }> {
  const request = await openRequest(req, id);
  if (!request) throw GONE();
  const found = await resolveClient(request.client_id);
  // Blocked, taken off the list, or changed its addresses since the page was opened.
  if (!found.ok || !redirectAllowed(request.redirect_uri, found.client.redirectUris)) throw GONE();
  return { request, client: found.client };
}

const ACTIVE = ["trialing", "active"];

async function workspaceState(web: WebActor, accounts: AccountChoice[]): Promise<{ name: string; unavailable: Unavailable | null }> {
  const { data, error } = await supabaseAdmin.from("teams").select("name, plan_status").eq("id", web.teamId).maybeSingle<{ name: string | null; plan_status: string | null }>();
  if (error || !data) throw dbFailure("workspace lookup", error);
  const unavailable = !isApiEnabledForTeam(web.teamId) ? "not_enabled" : !ACTIVE.includes(data.plan_status ?? "") ? "paused" : accounts.length === 0 ? "no_accounts" : null;
  return { name: data.name || "My Team", unavailable };
}

export async function consentView(req: Request, web: WebActor): Promise<ConsentView> {
  const { request, client } = await load(req, new URL(req.url).searchParams.get("r"));
  const [accounts, user] = await Promise.all([accountChoices(web), supabaseAdmin.auth.admin.getUserById(web.userId)]);
  const { name, unavailable } = await workspaceState(web, accounts);
  return {
    app: { id: client.appId, name: client.name },
    return_to: returnHost(request.redirect_uri),
    user: { email: user.data?.user?.email ?? null },
    workspace: { name },
    unavailable,
    accounts: unavailable === "not_enabled" ? [] : accounts,
    publish_modes: publishModes(web.teamId),
    settings_url: `${siteUrl()}/settings?tab=api`,
  };
}

export async function answerConsent(req: Request, web: WebActor, body: Record<string, unknown>): Promise<{ redirect_to: string }> {
  if (body.decision !== "allow" && body.decision !== "cancel") throw new PageError("bad_request", "That request could not be read. Reload the page and try again.");
  const { request, client } = await load(req, body.r);
  const back = (answer: Record<string, string>) => ({ redirect_to: answerUrl(request.redirect_uri, { ...answer, state: request.state, iss: issuer() }) });
  if (body.decision === "cancel") {
    if (!(await declineRequest(request))) throw GONE();
    return back({ error: "access_denied", error_description: "The person pressed Cancel." });
  }

  if (!(await signInLimit(`user:${web.userId}`, "oauth_consent")).allowed) throw new PageError("busy", "Too many tries. Wait an hour and start again from your AI app.", 429);
  const accounts = await accountChoices(web);
  const { name: workspace, unavailable } = await workspaceState(web, accounts);
  if (unavailable) throw new PageError(unavailable, "Your account can't connect AI apps yet. Reload the page to see why.", 403);
  const mode = readMode(body.mode);
  const ids = await readAccountIds(web, body.account_ids);
  if (body.consent !== AI_CONSENT_VERSION) throw new PageError("consent_missing", "Tick the box to agree before you press Allow.");
  if (mode === "auto" && body.auto_consent !== true) throw new PageError("auto_consent_missing", "Tick the box that says posts can go out without you checking them.");

  const code = CODE_PREFIX + randomSecret();
  const { data, error } = await supabaseAdmin.rpc("oauth_approve", {
    p_request_hash: request.request_hash,
    p_browser_hash: request.browser_hash,
    p_user_id: web.userId,
    p_team_id: web.teamId,
    p_client_name: client.name,
    p_redirect_host: returnHost(request.redirect_uri).host,
    p_mode: mode,
    p_account_ids: ids,
    p_consent_version: AI_CONSENT_VERSION,
    p_code_hash: sha256(code),
    p_code_seconds: LIFETIMES.codeSeconds,
    p_connection_days: LIFETIMES.connectionDays,
    p_max_connections: MAX_CONNECTIONS,
  });
  const result = (Array.isArray(data) ? data[0] : data) as { result: string; connection_id: string | null } | undefined;
  if (error || !result) throw dbFailure("oauth approve", error);
  if (result.result === "limit") {
    throw new PageError("too_many_connections", `You already have ${MAX_CONNECTIONS} connected apps in this workspace. Disconnect one in Settings, under AI & API, then press Allow again.`, 409);
  }
  if (result.result !== "ok" || !result.connection_id) throw GONE();

  const target = { type: "oauth_connection" as const, id: result.connection_id };
  const about = { clientId: client.clientId, connectionId: result.connection_id };
  await audit({ ...auditEntryFor(web, "ai_consent", "ok", target, `text version ${AI_CONSENT_VERSION}, ${client.name}`), ...about });
  await audit({ ...auditEntryFor(web, "connection_created", "ok", target, `${client.name}: ${mode}, ${ids.length} account${ids.length === 1 ? "" : "s"}`), ...about });
  await tellAboutConnection({
    userId: web.userId, appName: client.name, workspace, access: mode,
    accounts: accounts.filter((a) => ids.includes(a.id)).map((a) => a.display_name),
  });
  return back({ code });
}
