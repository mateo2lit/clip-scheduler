type XAuthConfig = {
  clientId: string;
  clientSecret: string;
};

export function getXAuthConfig(): XAuthConfig {
  const clientId = process.env.TWITTER_CLIENT_ID || process.env.X_CLIENT_ID;
  const clientSecret = process.env.TWITTER_CLIENT_SECRET || process.env.X_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("Missing X/Twitter client credentials. Set TWITTER_CLIENT_ID and TWITTER_CLIENT_SECRET (or X_CLIENT_ID and X_CLIENT_SECRET) in your environment.");
  }

  return { clientId, clientSecret };
}

/**
 * Longest wait for a renewal. The answer carries a new refresh token that exists nowhere else, so
 * giving up early can cost the login; 20 s is the most that fits the 60 s routes, which may then
 * spend 35 s reading the platform.
 */
const REFRESH_TIMEOUT_MS = 20_000;

export async function refreshXTokens(refreshToken: string): Promise<{
  access_token: string;
  refresh_token: string;
  expires_in: number;
}> {
  const { clientId, clientSecret } = getXAuthConfig();

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
  // Worded so it reads neither as "log in again" nor as "the post may have gone out".
  const noAnswer = (e: any): never => {
    throw signal.aborted ? new Error("X token refresh failed: no answer within 20 seconds") : e;
  };

  const res = await fetch("https://api.twitter.com/2/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
    signal,
  }).catch(noAnswer);

  if (!res.ok) {
    const text = await res.text().catch(noAnswer);
    throw new Error(`X token refresh failed: ${res.status} ${text}`);
  }

  const data = await res.json().catch(noAnswer);

  if (data.error) {
    throw new Error(`X token refresh error: ${data.error} - ${data.error_description}`);
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: data.expires_in,
  };
}

export async function getXAccessToken(params: {
  refreshToken: string;
  accessToken?: string | null;
  expiresAt?: string | null;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}> {
  const { refreshToken, accessToken, expiresAt } = params;

  // If we have a valid access token that's not expired, use it
  if (accessToken && expiresAt) {
    const expiry = new Date(expiresAt);
    // Add 5 minute buffer
    if (expiry.getTime() - 5 * 60 * 1000 > Date.now()) {
      return {
        accessToken,
        refreshToken,
        expiresAt: expiry,
      };
    }
  }

  // Otherwise refresh
  const tokens = await refreshXTokens(refreshToken);

  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
  };
}
