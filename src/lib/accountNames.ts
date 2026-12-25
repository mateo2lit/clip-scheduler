/**
 * Account name per platform_accounts id, only for platforms with more than one connected account:
 * that is when "TikTok" alone does not say where a post is going.
 */
export function accountNamesWhenSeveral(
  accounts: { id: string; provider?: string | null; profile_name?: string | null; label?: string | null }[]
): Map<string, string> {
  const perProvider = new Map<string, number>();
  for (const a of accounts) perProvider.set(a.provider ?? "", (perProvider.get(a.provider ?? "") ?? 0) + 1);
  const names = new Map<string, string>();
  for (const a of accounts) {
    const name = a.profile_name || a.label;
    if (name && (perProvider.get(a.provider ?? "") ?? 0) > 1) names.set(a.id, name);
  }
  return names;
}
