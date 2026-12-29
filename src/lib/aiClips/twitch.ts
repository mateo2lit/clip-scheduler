/** Store only the VOD identifier. Share links often contain unrelated tracking parameters. */
export function normaliseTwitchUrl(input: string): string | null {
  const raw = input.trim();
  if (!/^(?:https?:\/\/)?(?:(?:www|m)\.)?twitch\.tv\/videos\/[0-9]+\/?(?:[?#].*)?$/i.test(raw)) return null;
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
  return "https://www.twitch.tv/videos/" + url.pathname.split("/")[2];
}
