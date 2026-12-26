// Says in plain words which posts the comments inbox looked at. Client-safe.

const POST_BY_POST: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", bluesky: "Bluesky" };

const joinNames = (names: string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The posts of one account whose comments were read. */
export type PostsRead = {
  platform: string;
  posts: number;
  /** False when the account has older posts that weren't looked at. */
  allPosts: boolean;
  /** Date of the oldest post looked at. */
  oldest: string | null;
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function postsSentence(reads: PostsRead[], latestPosts: number): string {
  const partial = reads.filter((r) => !r.allPosts);
  if (partial.length === 0) return "all your posts";
  // With several accounts, the date every one of them reaches back to.
  const dates = partial.map((r) => r.oldest).filter((d): d is string => !!d).sort();
  const back = dates.length === partial.length ? `, back to ${day(dates[dates.length - 1])}` : "";
  // A list can also stop before the cap, when the platform is slow or stops answering.
  const count = partial.every((r) => r.posts >= latestPosts) ? `${latestPosts} posts` : "posts";
  return `your latest ${count}${reads.length > 1 ? " per account" : ""}${back}`;
}

/**
 * `platforms`: everything connected. `reads`: one entry per account that answered; a platform
 * without one gets no line, because its error is shown instead. `cut`: platforms with more
 * comments in the period than were read. `xSaved`: X's replies come from the last hour's copy.
 */
export function commentCoverage(platforms: string[], reads: PostsRead[], cut: Set<string>, latestPosts: number, xSaved = false): string[] {
  const notes: string[] = [];
  if (platforms.includes("youtube")) {
    notes.push(
      cut.has("youtube")
        ? "YouTube: all your videos, newest comments only. Older ones in this period are not shown."
        : "YouTube: all your videos."
    );
  }
  const bySentence = new Map<string, string[]>();
  for (const [platform, name] of Object.entries(POST_BY_POST)) {
    const own = reads.filter((r) => r.platform === platform);
    if (own.length === 0) continue;
    const sentence = postsSentence(own, latestPosts);
    bySentence.set(sentence, [...(bySentence.get(sentence) ?? []), name]);
  }
  for (const [sentence, names] of bySentence) notes.push(`${joinNames(names)}: ${sentence}.`);
  if (platforms.includes("x")) {
    notes.push(`X: replies from the last 7 days to your recent video posts${xSaved ? ", checked within the last hour" : ""}.`);
  }
  const cutNames = Object.keys(POST_BY_POST).filter((p) => platforms.includes(p) && cut.has(p));
  if (cutNames.length > 0) {
    notes.push(`Some comments on ${joinNames(cutNames.map((p) => POST_BY_POST[p]))} are not shown, because there were too many to read at once.`);
  }
  return notes;
}
