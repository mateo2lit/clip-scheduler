// Gives a usable access token for a connected account and saves the pair when it was renewed.
//
// TikTok, X and Bluesky hand out a new refresh token on each renewal and can stop accepting the
// old one, so losing the new token means the customer has to reconnect. This helper therefore:
//  - reads the row again just before renewing, because the caller's copy can be minutes old;
//  - runs one renewal per account at a time within this server process;
//  - saves by account id, only over the refresh token it started from, so it never overwrites
//    tokens somebody else saved in the meantime (another server, or a reconnect);
//  - when a renewal is refused, reads the row once more and uses a newer token if there is one.
//
// Import-free, so any route can use it with its own database client.

export type TokenRow = {
  id: string;
  access_token?: string | null;
  refresh_token?: string | null;
  expiry?: string | null;
};

export type TokenPair = { accessToken: string; refreshToken: string; expiresAt?: Date | null };

/** getTikTokAccessToken / getXAccessToken: returns the stored token while it is still valid. */
export type TokenRefresher = (params: {
  refreshToken: string;
  accessToken?: string | null;
  expiresAt?: string | null;
}) => Promise<TokenPair>;

const inFlight = new Map<string, Promise<string>>();

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function freshAccountToken(db: any, account: TokenRow, refresh: TokenRefresher): Promise<string> {
  const running = inFlight.get(account.id);
  if (running) return running;
  const promise = renew(db, account, refresh).finally(() => inFlight.delete(account.id));
  inFlight.set(account.id, promise);
  return promise;
}

async function readRow(db: any, id: string): Promise<TokenRow | null> {
  const { data, error } = await db
    .from("platform_accounts")
    .select("id, access_token, refresh_token, expiry")
    .eq("id", id)
    .maybeSingle();
  return error ? null : data ?? null;
}

const renewFrom = (row: TokenRow, refresh: TokenRefresher) =>
  refresh({ refreshToken: row.refresh_token!, accessToken: row.access_token, expiresAt: row.expiry });

async function renew(db: any, account: TokenRow, refresh: TokenRefresher): Promise<string> {
  let row = (await readRow(db, account.id)) ?? account;
  if (!row.refresh_token) {
    if (row.access_token) return row.access_token;
    throw new Error("No saved login for this account");
  }

  let pair: TokenPair;
  try {
    pair = await renewFrom(row, refresh);
  } catch (e) {
    // Another server may have renewed first and be about to save, so give it a moment.
    await wait(1000);
    const latest = await readRow(db, account.id);
    if (!latest?.refresh_token || latest.refresh_token === row.refresh_token) throw e;
    row = latest;
    pair = await renewFrom(row, refresh);
  }

  if (pair.accessToken !== row.access_token || pair.refreshToken !== row.refresh_token) {
    await savePair(db, row, pair);
  }
  return pair.accessToken;
}

async function savePair(db: any, row: TokenRow, pair: TokenPair): Promise<void> {
  const patch: Record<string, string> = { access_token: pair.accessToken, refresh_token: pair.refreshToken };
  if (pair.expiresAt) patch.expiry = pair.expiresAt.toISOString();

  for (let attempt = 0; ; attempt++) {
    const { error } = await db
      .from("platform_accounts")
      .update(patch)
      .eq("id", row.id)
      // Match the actual stored representation, even when the provider sees plain text.
      .eq("refresh_token", (row as any)[Symbol.for("clipdash.refreshMatch")] ?? row.refresh_token);
    if (!error) return;
    if (attempt >= 2) {
      // The token in hand still works for this request, so carry on, but leave a trace.
      console.error(`[freshAccountToken] Could not save the renewed login for account ${row.id}: ${error.message}`);
      return;
    }
    await wait(300 * (attempt + 1));
  }
}
