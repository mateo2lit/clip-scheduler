// Who may reach /api/mcp. Phase 1b: Clip Dash API keys only (Authorization: Bearer cd_live_…),
// resolved by Phase 1a's resolveActor on channel "mcp". Phase 2 adds one branch here for
// non-cd_live_ tokens (OAuth) and a resource_metadata parameter on the 401.
import { resolveActor, type Actor } from "@/lib/auth/actor";
import { isApiEnabledForAnyone } from "@/lib/apiV1/rollout";
import { siteUrl } from "@/lib/apiV1/urls";
import { isApiError } from "@/lib/apiV1/errors";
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

/**
 * The HTTP-level key check. A cd_live_ token passes without a database call (its real checks run
 * per tool call through resolveMcpActor). Anything else goes to resolveActor, which refuses it
 * before any lookup; the refusal becomes HTTP 401 with a Bearer challenge.
 */
export async function checkMcpDoor(req: Request): Promise<{ ok: true } | { ok: false; response: Response }> {
  if (bearerToken(req).startsWith(KEY_PREFIX)) return { ok: true };
  try {
    await resolveActor(req, "mcp");
    return { ok: true };
  } catch (err) {
    if (!isApiError(err) || err.code !== "unauthorized") throw err;
    const reason = String(err.details?.reason ?? "invalid");
    const challenge = reason === "missing" ? REALM : `${REALM}, error="invalid_token"`;
    return {
      ok: false,
      response: jsonRpcErrorResponse(401, -32001, err.message, { code: "unauthorized", reason }, { "WWW-Authenticate": challenge }),
    };
  }
}

/** The Actor for one tool call; every audit row it writes carries channel "mcp". */
export async function resolveMcpActor(req: Request): Promise<Actor> {
  return resolveActor(req, "mcp");
}
