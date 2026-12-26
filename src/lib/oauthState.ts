import crypto from "node:crypto";

/**
 * Connecting a social account: ties the trip to the platform and back to one browser and one team.
 *
 * `beginOAuthFlow` makes a random secret per attempt. The browser keeps it in an httpOnly cookie;
 * the signed `state` that travels through the platform carries only its hash, together with the
 * user, the team and the platform it was started for. `readOAuthFlow` accepts a callback only when
 * all of that lines up. Each attempt has its own cookie, so several connections can be open in
 * several tabs at once.
 *
 * The secret doubles as the PKCE code_verifier (its S256 challenge is the hash in the state), so
 * the verifier never leaves the browser and this server.
 */

const STATE_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes
const COOKIE_PREFIX = "clip-oauth-";
const COOKIE_PATH = "/api/auth";
const OTHER_BROWSER = "started in another browser";

export type OAuthPlatform =
  | "youtube"
  | "tiktok"
  | "facebook"
  | "instagram"
  | "linkedin"
  | "pinterest"
  | "snapchat"
  | "x";

type CookieOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
  domain?: string;
};

type StatePayload = {
  userId: string;
  teamId: string;
  /** Platform the attempt was started for. */
  p: OAuthPlatform;
  /** Id of the attempt; names its cookie. */
  f: string;
  /** Hash of the secret in that cookie. */
  h: string;
  /** Domain the cookie was set on, when it isn't just the host that set it. */
  d?: string;
  ts: number;
};

/** The part of NextResponse these helpers need. */
type CookieResponse = { cookies: { set(name: string, value: string, options: CookieOptions): unknown } };

function getSecret(): string {
  const secret = process.env.OAUTH_STATE_SECRET;
  if (!secret) throw new Error("Missing OAUTH_STATE_SECRET env var");
  return secret;
}

function sign(encoded: string): string {
  return crypto.createHmac("sha256", getSecret()).update(encoded).digest("base64url");
}

/** Constant-time comparison; hashing first makes the lengths equal. */
function sameValue(a: string, b: string): boolean {
  const digest = (v: string) => crypto.createHash("sha256").update(v).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function hashSecret(secret: string): string {
  return crypto.createHash("sha256").update(secret).digest("base64url");
}

/** The host in the browser's own address bar, from the Origin it sends with a POST; null without one. */
function browserHost(req: Request): string | null {
  const origin = req.headers.get("origin");
  return origin && URL.canParse(origin) ? new URL(origin).host || null : null;
}

function requestHost(req: Request): string {
  const browser = browserHost(req);
  if (browser) return browser;
  const forwarded = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  return forwarded || req.headers.get("host") || new URL(req.url).host;
}

/**
 * The start request and the callback normally share a host, and then the cookie belongs to that
 * host alone. When one is the apex domain and the other its www name, it is set on the apex so
 * both see it. Any other pair of hosts can't share a cookie.
 */
export function oauthCookieDomain(startHost: string, callbackUrl: string): string | undefined {
  const bare = (host: string) => host.toLowerCase().replace(/:\d+$/, "");
  const start = bare(startHost);
  const callback = bare(new URL(callbackUrl).host);
  if (start === callback) return undefined;
  const apex = callback.replace(/^www\./, "");
  return start.replace(/^www\./, "") === apex && apex.includes(".") ? apex : undefined;
}

/**
 * Where to send someone who presses Connect on an address that can't share a cookie with the
 * callback (a preview or the .vercel.app address): Settings on the right one, which explains it.
 * Null when this address works. Only the browser's own Origin counts, so a proxy that rewrites the
 * Host header can't stop everybody from connecting.
 */
export function rightAddressUrl(req: Request, callbackUrl: string): string | null {
  const host = browserHost(req);
  if (!host) return null;
  const callback = new URL(callbackUrl);
  const sameHost = host.replace(/:\d+$/, "").toLowerCase() === callback.hostname.toLowerCase();
  if (sameHost || oauthCookieDomain(host, callbackUrl)) return null;
  return `${callback.origin}/settings?error=wrong_address`;
}

/** The `/settings?error=` code for a callback refused by readOAuthFlow, or null for another error. */
export function oauthStateErrorCode(message: string): "expired" | "other_browser" | "invalid" | null {
  if (message.includes("expired")) return "expired";
  if (message.includes(OTHER_BROWSER)) return "other_browser";
  return message.includes("OAuth state") ? "invalid" : null;
}

function cookieOptions(maxAge: number, domain?: string): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge,
    ...(domain ? { domain } : {}),
  };
}

/**
 * Starts one connection attempt. Send `state` (and `codeChallenge` where the platform uses PKCE,
 * method S256) to the platform, and call `keep(response)` on the response that goes back to the
 * browser so it holds its half.
 */
export function beginOAuthFlow(input: {
  platform: OAuthPlatform;
  userId: string;
  teamId: string;
  req: Request;
  /** The redirect URI registered with the platform. */
  callbackUrl: string;
}) {
  const secret = crypto.randomBytes(32).toString("base64url");
  const flowId = crypto.randomBytes(8).toString("hex");
  const domain = oauthCookieDomain(requestHost(input.req), input.callbackUrl);

  const payload: StatePayload = {
    userId: input.userId,
    teamId: input.teamId,
    p: input.platform,
    f: flowId,
    h: hashSecret(secret),
    ...(domain ? { d: domain } : {}),
    ts: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");

  return {
    state: `${encoded}.${sign(encoded)}`,
    codeChallenge: payload.h,
    keep<T extends CookieResponse>(response: T): T {
      response.cookies.set(COOKIE_PREFIX + flowId, secret, cookieOptions(STATE_MAX_AGE_MS / 1000, domain));
      return response;
    },
  };
}

/** The payload of a state this server signed; throws for anything else. Says nothing about age. */
function decodeState(state: string): StatePayload {
  const dotIdx = state.indexOf(".");
  if (dotIdx === -1) throw new Error("Invalid OAuth state format");

  const encoded = state.slice(0, dotIdx);
  if (!sameValue(state.slice(dotIdx + 1), sign(encoded))) throw new Error("Invalid OAuth state signature");

  const payload = JSON.parse(Buffer.from(encoded, "base64url").toString()) as StatePayload;
  const complete =
    payload.userId && payload.teamId && payload.p && payload.h &&
    /^[0-9a-f]{16}$/.test(payload.f ?? "") && typeof payload.ts === "number";
  if (!complete) throw new Error("Invalid OAuth state payload");
  return payload;
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * Checks a callback and returns who started it. Throws ("… OAuth state …" or "… expired") unless
 * the state is genuine, recent, meant for this platform, and this browser holds the matching cookie.
 */
export function readOAuthFlow(
  platform: OAuthPlatform,
  state: string,
  req: Request
): { userId: string; teamId: string; codeVerifier: string } {
  const payload = decodeState(state);
  if (payload.p !== platform) throw new Error("Invalid OAuth state platform");
  if (Date.now() - payload.ts > STATE_MAX_AGE_MS) throw new Error("OAuth state expired");

  const secret = readCookie(req, COOKIE_PREFIX + payload.f);
  if (!secret || !sameValue(hashSecret(secret), payload.h)) {
    throw new Error(`Invalid OAuth state: ${OTHER_BROWSER}`);
  }
  return { userId: payload.userId, teamId: payload.teamId, codeVerifier: secret };
}

/**
 * Ends the attempt whatever its outcome: drops its cookie, so the same callback link can't be used
 * again. Call it last, on the response that is returned.
 */
export function endOAuthFlow<T extends CookieResponse>(req: Request, response: T): T {
  const state = new URL(req.url).searchParams.get("state");
  if (!state) return response;
  try {
    const { f, d } = decodeState(state);
    response.cookies.set(COOKIE_PREFIX + f, "", cookieOptions(0, d));
  } catch {
    // Not a state from this server: there is no cookie to drop.
  }
  return response;
}
