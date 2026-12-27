const PLATFORMS = ["youtube", "tiktok", "instagram", "facebook", "linkedin", "bluesky", "x", "pinterest"];

export type SetupAccount = {
  id: string;
  provider: string;
  profile_name?: string | null;
  label?: string | null;
  needs_reconnect?: boolean;
};

/** A platform can have both a working account and one that needs to reconnect. */
export function setupAccounts(rows: SetupAccount[]) {
  const accounts = rows.filter((a) => PLATFORMS.includes(a.provider));
  const connected = accounts.filter((a) => !a.needs_reconnect);
  const providers = [...new Set(connected.map((a) => a.provider))];
  const choices = PLATFORMS.map((provider) => ({
    provider,
    reconnect: accounts.filter((a) => a.provider === provider && a.needs_reconnect),
  })).filter((choice) => choice.reconnect.length || !providers.includes(choice.provider));

  return { connected, providers, choices };
}

export function setupAccountName(account: SetupAccount) {
  return account.profile_name?.trim() || account.label?.trim();
}
