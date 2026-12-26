// Says in plain words which posts the comments inbox looked at. Client-safe.

const POST_BY_POST: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", bluesky: "Bluesky" };

const joinNames = (names: string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export function commentCoverage(platforms: string[], truncated: Set<string>, latestPosts: number): string[] {
  const notes: string[] = [];
  if (platforms.includes("youtube")) {
    notes.push(
      truncated.has("youtube")
        ? "YouTube: all your videos, newest comments only. Older ones in this period are not shown."
        : "YouTube: all your videos."
    );
  }
  const byPost = Object.keys(POST_BY_POST).filter((p) => platforms.includes(p));
  if (byPost.length > 0) {
    notes.push(`${joinNames(byPost.map((p) => POST_BY_POST[p]))}: your latest ${latestPosts} posts.`);
  }
  if (platforms.includes("x")) {
    notes.push("X: replies from the last 7 days to your recent video posts.");
  }
  const cut = byPost.filter((p) => truncated.has(p));
  if (cut.length > 0) {
    notes.push(`Some older comments on busy ${joinNames(cut.map((p) => POST_BY_POST[p]))} posts are not shown.`);
  }
  return notes;
}
