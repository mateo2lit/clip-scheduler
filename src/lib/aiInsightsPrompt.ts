import { AI_TEXT_LIMITS, MAX_AI_METRICS, aiNumber, aiText } from "@/lib/aiInput";
import { averageInteractions, compareKnown, engagementRate, knownTotal, knownViews } from "@/lib/engagement";

/** Fewest posts in one weekday or hour before it may support posting-time advice. */
const MIN_POSTS_PER_SLOT = 3;
const TOP_POSTS = 10;

const RANGE_LABELS: Record<string, string> = {
  "24h": "last 24 hours",
  "1w": "last 7 days",
  "1m": "last 30 days",
};

/** A number is null when the platform didn't report it. */
type Row = { title: string; platform: string; views: number | null; likes: number | null; comments: number | null; postedAt: Date | null };
type Totals = { views: number; likes: number; comments: number };

const orUnknown = (value: unknown): number | null => (value === null || value === undefined ? null : aiNumber(value));

function toRow(value: unknown): Row | null {
  if (typeof value !== "object" || value === null) return null;
  const m = value as Record<string, unknown>;
  const postedAt = typeof m.postedAt === "string" ? new Date(m.postedAt) : null;
  return {
    title: aiText(m.title, AI_TEXT_LIMITS.title),
    platform: aiText(m.platform, AI_TEXT_LIMITS.word) || "unknown",
    views: orUnknown(m.views),
    likes: orUnknown(m.likes),
    comments: orUnknown(m.comments),
    postedAt: postedAt && !Number.isNaN(postedAt.getTime()) ? postedAt : null,
  };
}

function toTotals(value: unknown): Totals {
  const t = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return { views: aiNumber(t.views), likes: aiNumber(t.likes), comments: aiNumber(t.comments) };
}

const interactions = (r: Row) => knownTotal([r.views, r.likes, r.comments]);
const countText = (n: number | null, name: string) => (n === null ? `${name} not reported` : `${n} ${name}`);
const numbersText = (n: { views: number | null; likes: number | null; comments: number | null }) =>
  [countText(n.views, "views"), countText(n.likes, "likes"), countText(n.comments, "comments")].join(", ");

function groupBy(rows: Row[], keyOf: (r: Row) => string): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  return groups;
}

/** "Thursday: 4 posts, 120 views, likes and comments on average", for slots with enough posts. */
function postingTimes(rows: Row[], timeZone: string): string[] {
  let day: Intl.DateTimeFormat;
  let hour: Intl.DateTimeFormat;
  try {
    day = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone });
    hour = new Intl.DateTimeFormat("en-US", { hour: "numeric", timeZone });
  } catch {
    return []; // not a time zone
  }
  const dated = rows.filter((r) => r.postedAt);
  return [day, hour].flatMap((format) =>
    [...groupBy(dated, (r) => format.format(r.postedAt!))]
      // Posts with unknown likes or comments can't be compared with the others.
      .map(([slot, group]) => [slot, group.filter((r) => r.likes !== null && r.comments !== null)] as const)
      .filter(([, group]) => group.length >= MIN_POSTS_PER_SLOT)
      .map(([slot, group]) => {
        const average = averageInteractions(group);
        return `${slot}: ${group.length} posts, ${average} views, likes and comments on average`;
      })
  );
}

const percentChange = (now: number, before: number): string => {
  if (before <= 0) return "";
  const change = ((now - before) / before) * 100;
  return ` (${change >= 0 ? "+" : ""}${change.toFixed(1)}% vs prev period)`;
};

/**
 * The prompt for AI Insights, built only from what the page sent: top posts are the ones with the
 * most views, likes and comments, and posting-time advice is asked for only when there is a time
 * zone and enough posts to support it. Null when there are no posts.
 *
 * `body.metrics` may be a part of the posts (the totals then add up to more); the prompt says so.
 */
export function buildInsightsPrompt(body: Record<string, unknown>): string | null {
  const rows = (Array.isArray(body.metrics) ? body.metrics.slice(0, MAX_AI_METRICS) : [])
    .map(toRow)
    .filter((r): r is Row => r !== null);
  if (rows.length === 0) return null;

  const totals = toTotals(body.totals);
  const prev = toTotals(body.prevTotals);
  // The totals cover every post in the period; the rows may not.
  const isSample = (knownViews(rows) ?? 0) < totals.views;
  const rate = engagementRate(rows);

  const topPosts = [...rows]
    .sort((a, b) => compareKnown(interactions(a), interactions(b)))
    .slice(0, TOP_POSTS)
    .map((r) => `"${r.title}" on ${r.platform}: ${numbersText(r)}`);

  const platforms = [...groupBy(rows, (r) => r.platform)].map(([platform, group]) => {
    const sum = (pick: (r: Row) => number | null) => knownTotal(group.map(pick));
    return `${platform}: ${group.length} posts, ${numbersText({ views: sum((r) => r.views), likes: sum((r) => r.likes), comments: sum((r) => r.comments) })}`;
  });

  const times = postingTimes(rows, aiText(body.timeZone, 64) || "invalid");
  // The page adds unknown numbers up as 0, so a total no post reported is named as unknown here.
  const total = (key: "views" | "likes" | "comments") =>
    totals[key] === 0 && knownTotal(rows.map((r) => r[key])) === null
      ? "not reported"
      : `${totals[key].toLocaleString("en-US")}${key === "comments" ? "" : percentChange(totals[key], prev[key])}`;
  const sampleNote = isSample ? ` (from ${rows.length} of the posts)` : "";

  return `You are a social media analytics expert. Analyze this creator's performance data and give actionable insights.

Time period: ${RANGE_LABELS[aiText(body.range, AI_TEXT_LIMITS.word)] ?? "last year"}
${isSample ? `Posts described below: ${rows.length}, not all of them. The totals cover every post in the period.` : `Total posts: ${rows.length}`}
Total views: ${total("views")}
Total likes: ${total("likes")}
Total comments: ${total("comments")}
Engagement rate: ${rate === null ? "not available" : `${rate.toFixed(2)}% (posts with reported views only)`}

Platform breakdown${sampleNote}:
${platforms.join("\n")}

Top performing posts${sampleNote}:
${topPosts.join("\n")}
${times.length ? `\nPosting times, in the creator's time zone${sampleNote}:\n${times.join("\n")}\n` : ""}
Respond with ONLY valid JSON (no markdown, no code blocks):
{
  "insights": [
    "insight 1 — specific, actionable, references actual data",
    "insight 2 — specific, actionable, references actual data",
    "insight 3 — specific, actionable, references actual data"
  ]
}

Rules:
- Return exactly 3-5 insights
- Each insight should be 1 sentence, max 25 words
- Reference specific numbers, platforms, or posts
- Focus on: what's working and what to improve${times.length ? ", and timing recommendations based only on the posting times above" : ""}
${times.length ? "" : "- Do not give posting-time advice: there is not enough data for it\n"}- "Not reported" means the platform didn't share the number, not that it is zero. "Views not reported" doesn't mean nobody watched
- Be encouraging but honest
- Use plain text, no markdown or emojis`;
}
