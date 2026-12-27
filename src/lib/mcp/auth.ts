// Who may reach /api/mcp: Clip Dash API keys (Authorization: Bearer cd_live_…), resolved by
// resolveActor on channel "mcp", and, while OAUTH_SIGN_IN is on, AI apps that signed in
// (cd_oat_…, src/lib/oauth/connectionActor.ts). Then the 401 also says where to sign in.
import { resolveActor, type Actor } from "@/lib/auth/actor";
import { isApiEnabledForAnyone } from "@/lib/apiV1/rollout";
import { siteUrl } from "@/lib/apiV1/urls";
import { isApiError } from "@/lib/apiV1/errors";
import { RESOURCE_METADATA_PATH, SCOPE, signInEnabled } from "@/lib/oauth/config";
import { connectionDoor } from "@/lib/oauth/connectionActor";
import { ACCESS_PREFIX } from "@/lib/oauth/tokens";
import { jsonRpcErrorResponse } from "./errors";

export const MCP_MAX_BODY_BYTES = 262_144;

const KEY_PREFIX = "cd_live_";
const REALM = 'Bearer realm="Clip Dash"';

/** /api/mcp exists only while API_ACCESS_TEAM_IDS lists at least one team (else the route answers 404). */
export function mcpEndpointEnabled(): boolean {
  return isApiEnabledForAnyone();
}

/** Same rule as resolveActor's (private) bearerToken, so the door and resolveActor agree on the token. */
function bearerToken(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : "";
}

/** null = allowed (no Origin header, or the site's own origin); otherwise a 403 JSON-RPC error. */
export function checkOrigin(req: Request): Response | null {
  const origin = req.headers.get("origin");
  if (origin === null) return null;
  try {
    if (new URL(origin).origin === new URL(siteUrl()).origin) return null;
  } catch {
    // An unparseable Origin (such as "null") is not the site's own.
  }
  return jsonRpcErrorResponse(403, -32600, "Origin not allowed");
}

/** `getActor`: set for a signed-in AI app, which the door has already looked up. */
export type McpDoor = { ok: true; getActor?: () => Promise<Actor> } | { ok: false; response: Response };

const CONNECTION_REFUSED: Record<string, string> = {
  invalid: "This sign-in is not valid. Connect Clip Dash again in your AI app.",
  expired: "This sign-in has expired. Refresh it, or connect Clip Dash again in your AI app.",
  revoked: "Clip Dash was disconnected from this AI app. Connect it again in the app to use it.",
};

function refusal(message: string, reason: string): McpDoor {
  const challenge = [REALM, ...(reason === "missing" ? [] : ['error="invalid_token"'])];
  if (signInEnabled()) challenge.push(`resource_metadata="${siteUrl()}${RESOURCE_METADATA_PATH}"`, `scope="${SCOPE}"`);
  return {
    ok: false,
    response: jsonRpcErrorResponse(401, -32001, message, { code: "unauthorized", reason }, { "WWW-Authenticate": challenge.join(", ") }),
  };
}

/**
 * The HTTP-level key check. A cd_live_ token passes without a database call (its real checks run
 * per tool call through resolveMcpActor). Anything else goes to resolveActor, which refuses it
 * before any lookup; the refusal becomes HTTP 401 with a Bearer challenge.
 */
export async function checkMcpDoor(req: Request): Promise<McpDoor> {
  const token = bearerToken(req);
  if (token.startsWith(KEY_PREFIX)) return { ok: true };
  if (signInEnabled() && token.startsWith(ACCESS_PREFIX)) {
    const door = await connectionDoor(req, token);
    return "refused" in door ? refusal(CONNECTION_REFUSED[door.refused] ?? CONNECTION_REFUSED.invalid, door.refused) : { ok: true, getActor: door.getActor };
  }
  try {
    await resolveActor(req, "mcp");
    return { ok: true };
  } catch (err) {
    if (!isApiError(err) || err.code !== "unauthorized") throw err;
    return refusal(err.message, String(err.details?.reason ?? "invalid"));
  }
}

/** The Actor for one tool call; every audit row it writes carries channel "mcp". */
export async function resolveMcpActor(req: Request): Promise<Actor> {
  return resolveActor(req, "mcp");
}
