// GET /oauth/authorize: an AI app sends the person's browser here. Until the app and its return address
// are proven, a mistake is shown on our own page and never sent anywhere; after that, mistakes go back
// to the app. Nobody is ever connected here without seeing the permission page.
import { siteUrl } from "@/lib/apiV1/urls";
import { answerUrl, redirectAllowed } from "./addresses";
import { resolveClient } from "./clients";
import { issuer, ownResource } from "./config";
import { clientIp, singleValues } from "./http";
import { KNOWN_APPS } from "./knownApps";
import { signInLimit } from "./limits";
import { saveRequest } from "./requests";
import type { ErrorReason } from "./errorTexts";

const goTo = (url: string, cookie?: string): Response =>
  new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", ...(cookie ? { "Set-Cookie": cookie } : {}) } });

const errorPage = (reason: ErrorReason): Response => goTo(`${siteUrl()}/oauth/error?reason=${reason}`);

export async function authorize(req: Request): Promise<Response> {
  if (!(await signInLimit(clientIp(req), "oauth_authorize")).allowed) return errorPage("busy");
  const q = singleValues(new URL(req.url).searchParams);
  if (!q) return errorPage("bad_request");

  const found = await resolveClient(q.client_id);
  if (!found.ok) return errorPage(found.reason);
  const { client } = found;
  const redirectUri = q.redirect_uri;
  if (!redirectAllowed(redirectUri, client.redirectUris)) return errorPage("bad_address");

  // From here on the address is the app's own, so the app hears about its mistakes.
  const state = q.state ?? null;
  const tellApp = (error: string, description: string) =>
    goTo(answerUrl(redirectUri, { error, error_description: description, state: state !== null && state.length <= 4000 ? state : null, iss: issuer() }));
  if (state !== null && state.length > 4000) return tellApp("invalid_request", "state is too long");
  if (q.response_type !== "code") return tellApp("unsupported_response_type", "response_type must be code");
  if (q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge ?? "")) {
    return tellApp("invalid_request", "PKCE with code_challenge_method S256 is required");
  }
  // Which server the tokens are for (RFC 8707). Checked on 27 December 2026: Claude, Claude Code and ChatGPT
  // say in their documentation that they send it, Codex and VS Code do in their source, and Cursor uses the
  // MCP library that does.
  if (!q.resource && !KNOWN_APPS.find((a) => a.id === client.appId)?.mayOmitResource) return tellApp("invalid_target", "resource is required");
  const resource = ownResource(q.resource);
  if (!resource) return tellApp("invalid_target", "resource is not this server");

  const { id, cookie } = await saveRequest({ clientId: client.clientId, redirectUri, state, challenge: q.code_challenge, resource });
  console.info("[oauth] permission page opened", client.appId);
  return goTo(`${siteUrl()}/oauth/consent?r=${id}`, cookie);
}
