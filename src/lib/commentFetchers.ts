import { getYouTubeOAuthClient, getYouTubeApi } from "@/lib/youtube";
import { GRAPH_FACEBOOK, GRAPH_INSTAGRAM } from "@/lib/platformVersions";
import { settleInBatches } from "@/lib/settleInBatches";

export type UnifiedComment = {
  id: string;
  replyId?: string;
  platform: "youtube" | "facebook" | "instagram" | "bluesky" | "x";
  accountId: string;
  accountLabel: string;
  postTitle: string;
  postId: string;
  postUrl?: string;
  commentUrl?: string;
  postThumbnailUrl?: string | null;
  authorName: string;
  authorImageUrl: string | null;
  text: string;
  publishedAt: string;
  likeCount: number;
};

type PostInfo = {
  id: string;
  title: string | null;
  platform_post_id: string | null;
  platform_media_id?: string | null;
  thumbnail_url?: string | null;
  lifetime_metrics?: Record<string, number> | null;
};

type FetchedComments = {
  comments: UnifiedComment[];
  /** True when there were more comments in the period than one load reads. */
  truncated?: boolean;
  error?: string;
};

/** How many posts of one account are read at the same time. */
const POSTS_AT_ONCE = 10;
/** Pages read per post on Facebook and Instagram. */
const PAGES_PER_POST = 3;

/** After this long no more posts are started, so one account always fits in the route's time limit. */
const READ_BUDGET_MS = 18_000;

/** The platform refuses this and every following request, so the remaining posts aren't asked for. */
class StopReading extends Error {}

const rateLimited = () =>
  new StopReading("comments can't be read this often. Some are missing for now; try again later.");

/** Meta's rate limit codes. They come with HTTP 400 or 403, so the status alone doesn't tell. */
const isMetaRateLimit = (status: number, code: unknown): boolean =>
  status === 429 || (typeof code === "number" && ([4, 17, 32, 613].includes(code) || (code >= 80000 && code <= 80014)));

/** Runs `read` for each post, a few at a time. `stopped` is true when not every post got its turn. */
async function readPostByPost(posts: PostInfo[], read: (post: PostInfo) => Promise<UnifiedComment[]>) {
  const startedAt = Date.now();
  const results = await settleInBatches(posts, POSTS_AT_ONCE, read, (batch) =>
    Date.now() - startedAt > READ_BUDGET_MS ||
    batch.some((r) => r.status === "rejected" && r.reason instanceof StopReading) ||
    batch.every((r) => r.status === "rejected")
  );
  const comments: UnifiedComment[] = [];
  const errors: string[] = [];
  for (const r of results) {
    if (r.status === "fulfilled") comments.push(...r.value);
    else if (r.reason instanceof StopReading) errors.unshift(r.reason.message);
    else errors.push(r.reason?.message || "Unknown error");
  }
  return { comments, errors, stopped: results.length < posts.length };
}

const isBefore = (dateIso: string | null | undefined, sinceIso: string): boolean =>
  !!dateIso && new Date(dateIso).getTime() < new Date(sinceIso).getTime();

/**
 * Reads one post's comments from the period, up to the page cap. `newestFirst` lists stop at the
 * first older comment; the others are read on, because newer ones may still follow.
 */
async function readCommentPages(
  sinceIso: string,
  dateOf: (item: any) => string | undefined,
  newestFirst: boolean,
  loadPage: (cursor: string | null) => Promise<any>
): Promise<{ items: any[]; truncated: boolean }> {
  const items: any[] = [];
  let cursor: string | null = null;
  for (let page = 1; ; page++) {
    let json: any;
    try {
      json = await loadPage(cursor);
    } catch (e) {
      if (page === 1) throw e;
      return { items, truncated: true }; // keep the pages already read
    }
    const list: any[] = json?.data ?? [];
    const inside = list.filter((item) => !isBefore(dateOf(item), sinceIso));
    items.push(...inside);
    cursor = json?.paging?.next ? json.paging.cursors?.after ?? null : null;
    if (!cursor || (newestFirst && inside.length < list.length)) return { items, truncated: false };
    if (page >= PAGES_PER_POST) return { items, truncated: true };
  }
}

// ── YouTube ─────────────────────────────────────────────────────────

/**
 * Reads the newest comments across the whole channel, so a comment on an old video shows up too.
 * Costs 1 quota unit per 100 comments plus 1 per 50 videos for the titles.
 */
export async function fetchYouTubeComments(params: {
  refreshToken: string;
  sinceIso: string;
  accountId: string;
  accountLabel: string;
}): Promise<FetchedComments> {
  const { refreshToken, sinceIso, accountId, accountLabel } = params;
  const MAX_PAGES = 3;
  try {
    const auth = await getYouTubeOAuthClient({ refreshToken });
    const youtube = getYouTubeApi(auth);

    const channels = await youtube.channels.list({ part: ["id"], mine: true });
    const channelId = channels.data.items?.[0]?.id;
    if (!channelId) return { comments: [] };

    const threads: any[] = [];
    let truncated = false;
    let pageToken: string | undefined;
    for (let page = 1; ; page++) {
      const res: { data: any } = await youtube.commentThreads.list({
        part: ["snippet"],
        allThreadsRelatedToChannelId: channelId,
        order: "time",
        maxResults: 100,
        ...(pageToken ? { pageToken } : {}),
      });
      const items: any[] = res.data.items ?? [];
      const inside = items.filter((t) => !isBefore(t.snippet?.topLevelComment?.snippet?.publishedAt, sinceIso));
      threads.push(...inside.filter((t) => t.snippet?.videoId && t.snippet?.topLevelComment?.snippet));
      pageToken = res.data.nextPageToken ?? undefined;
      if (!pageToken || inside.length < items.length) break;
      if (page >= MAX_PAGES) {
        truncated = true;
        break;
      }
    }

    // The threads only carry video ids. A failure here costs the titles, not the comments.
    const titles = new Map<string, { title: string; thumbnail: string | null }>();
    const videoIds = [...new Set(threads.map((t) => t.snippet.videoId as string))];
    try {
      for (let i = 0; i < videoIds.length; i += 50) {
        const res = await youtube.videos.list({ part: ["snippet"], id: videoIds.slice(i, i + 50) });
        for (const v of res.data.items ?? []) {
          if (v.id) titles.set(v.id, { title: v.snippet?.title ?? "Untitled", thumbnail: v.snippet?.thumbnails?.medium?.url ?? null });
        }
      }
    } catch (e: any) {
      console.error("[comments] YouTube video titles failed:", e?.message);
    }

    const comments = threads.map((item): UnifiedComment => {
      const videoId: string = item.snippet.videoId;
      const snippet = item.snippet.topLevelComment.snippet;
      const topLevelCommentId: string = item.snippet.topLevelComment.id ?? item.id ?? "";
      const postUrl = `https://www.youtube.com/watch?v=${videoId}`;
      return {
        id: item.id ?? `yt-${videoId}-${Math.random()}`,
        replyId: topLevelCommentId || undefined,
        platform: "youtube",
        accountId,
        accountLabel,
        postTitle: titles.get(videoId)?.title ?? "Untitled",
        postId: videoId,
        postUrl,
        commentUrl: topLevelCommentId ? `${postUrl}&lc=${encodeURIComponent(topLevelCommentId)}` : undefined,
        postThumbnailUrl: titles.get(videoId)?.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        authorName: snippet.authorDisplayName ?? "Unknown",
        authorImageUrl: snippet.authorProfileImageUrl ?? null,
        text: snippet.textOriginal ?? snippet.textDisplay ?? "",
        publishedAt: snippet.publishedAt ?? new Date().toISOString(),
        likeCount: snippet.likeCount ?? 0,
      };
    });

    return { comments, truncated };
  } catch (e: any) {
    return { comments: [], error: `YouTube: ${e?.message || "Unknown error"}` };
  }
}

// ── Facebook ────────────────────────────────────────────────────────

export async function fetchFacebookComments(
  posts: PostInfo[],
  pageAccessToken: string,
  accountId: string,
  accountLabel: string,
  sinceIso: string
): Promise<FetchedComments> {
  try {
    let truncated = false;
    const { comments, errors, stopped } = await readPostByPost(
      // No request for posts the listing already said have no comments.
      posts.filter((p) => p.lifetime_metrics?.comments !== 0),
      async (post) => {
        const postId = post.platform_post_id;
        if (!postId) return [];

        const { items, truncated: more } = await readCommentPages(sinceIso, (c) => c.created_time, false, async (cursor) => {
          const qs = new URLSearchParams({
            fields: "from{id,name},message,created_time,like_count",
            // Both are requests, not guarantees, so readCommentPages checks every date itself.
            order: "reverse_chronological",
            since: String(Math.floor(new Date(sinceIso).getTime() / 1000)),
            limit: "100",
            access_token: pageAccessToken,
          });
          if (cursor) qs.set("after", cursor);
          const res = await fetch(`${GRAPH_FACEBOOK}/${postId}/comments?${qs}`);
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            if (isMetaRateLimit(res.status, errBody?.error?.code)) throw rateLimited();
            throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
          }
          return res.json();
        });
        if (more) truncated = true;

        return items.map((item): UnifiedComment => {
          const postParts = postId.split("_");
          const postPath =
            postParts.length >= 2 ? `${postParts[0]}/posts/${postParts[1]}` : postId;
          const postUrl = `https://www.facebook.com/${postPath}`;
          const commentUrl = item.id ? `${postUrl}?comment_id=${encodeURIComponent(item.id)}` : undefined;

          return {
            id: item.id ?? `fb-${postId}-${Math.random()}`,
            replyId: item.id ?? undefined,
            platform: "facebook",
            accountId,
            accountLabel,
            postTitle: post.title ?? "Untitled",
            postId: postId,
            postUrl,
            commentUrl,
            postThumbnailUrl: post.thumbnail_url ?? null,
            authorName: item.from?.name ?? "Unknown",
            authorImageUrl: null,
            text: item.message ?? "",
            publishedAt: item.created_time ?? new Date().toISOString(),
            likeCount: item.like_count ?? 0,
          };
        });
      }
    );

    return {
      comments,
      truncated: truncated || stopped,
      error: errors.length > 0 ? `Facebook: ${errors[0]}` : undefined,
    };
  } catch (e: any) {
    return { comments: [], error: `Facebook: ${e?.message || "Unknown error"}` };
  }
}

// ── Instagram ───────────────────────────────────────────────────────

export async function fetchInstagramComments(
  posts: PostInfo[],
  accessToken: string,
  igUserId: string,
  accountId: string,
  accountLabel: string,
  sinceIso: string
): Promise<FetchedComments> {
  try {
    let truncated = false;
    // Build permalink → media ID lookup for posts missing platform_media_id
    let permalinkToMediaId: Map<string, string> | null = null;
    const needsLookup = posts.some((p) => !p.platform_media_id && p.platform_post_id?.startsWith("https://"));

    if (needsLookup) {
      try {
        const mediaRes = await fetch(
          `${GRAPH_INSTAGRAM}/${igUserId}/media?fields=id,permalink&limit=50&access_token=${encodeURIComponent(accessToken)}`
        );
        if (mediaRes.ok) {
          const mediaJson = await mediaRes.json();
          permalinkToMediaId = new Map();
          for (const m of mediaJson.data ?? []) {
            if (m.permalink) permalinkToMediaId.set(m.permalink, m.id);
          }
        }
      } catch {
        // Fall through — posts without media IDs just won't get comments
      }
    }

    const { comments, errors, stopped } = await readPostByPost(
      posts.filter((p) => p.lifetime_metrics?.comments_count !== 0),
      async (post) => {
        let mediaId = post.platform_media_id;

        if (!mediaId && post.platform_post_id?.startsWith("https://") && permalinkToMediaId) {
          mediaId = permalinkToMediaId.get(post.platform_post_id) ?? null;
        }

        // If platform_post_id is a numeric ID (not a URL), use it directly as the media ID
        if (!mediaId && post.platform_post_id && !post.platform_post_id.startsWith("https://")) {
          mediaId = post.platform_post_id;
        }

        if (!mediaId) return [];

        const { items, truncated: more } = await readCommentPages(sinceIso, (c) => c.timestamp, true, async (cursor) => {
          const qs = new URLSearchParams({
            fields: "id,text,username,timestamp,like_count",
            limit: "50",
            access_token: accessToken,
          });
          if (cursor) qs.set("after", cursor);
          const res = await fetch(`${GRAPH_INSTAGRAM}/${mediaId}/comments?${qs}`);

          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const code = errBody?.error?.code;
            if (isMetaRateLimit(res.status, code)) throw rateLimited();
            // Permission error — user needs to reconnect
            if (code === 190 || code === 10 || res.status === 403) {
              throw new Error("reconnect_required");
            }
            throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
          }
          return res.json();
        });
        if (more) truncated = true;

        return items.map((item): UnifiedComment => ({
          id: item.id ?? `ig-${mediaId}-${Math.random()}`,
          replyId: item.id ?? undefined,
          platform: "instagram",
          accountId,
          accountLabel,
          postTitle: post.title ?? "Untitled",
          postId: post.platform_post_id ?? mediaId!,
          postUrl: post.platform_post_id?.startsWith("https://") ? post.platform_post_id : undefined,
          postThumbnailUrl: post.thumbnail_url ?? null,
          authorName: item.username ?? "Unknown",
          authorImageUrl: null,
          text: item.text ?? "",
          publishedAt: item.timestamp ?? new Date().toISOString(),
          likeCount: item.like_count ?? 0,
        }));
      }
    );

    return {
      comments,
      truncated: truncated || stopped,
      error: errors.includes("reconnect_required")
        ? "Reconnect Instagram to see comments"
        : errors.length > 0
        ? `Instagram: ${errors[0]}`
        : undefined,
    };
  } catch (e: any) {
    if (e?.message === "reconnect_required") {
      return { comments: [], error: "Reconnect Instagram to see comments" };
    }
    return { comments: [], error: `Instagram: ${e?.message || "Unknown error"}` };
  }
}

// ── Bluesky ─────────────────────────────────────────────────────────

export async function fetchBlueskyComments(
  posts: PostInfo[],
  accountId: string,
  accountLabel: string,
  sinceIso: string
): Promise<FetchedComments> {
  try {
    const { comments, errors, stopped } = await readPostByPost(
      posts.filter((p) => p.lifetime_metrics?.replyCount !== 0),
      async (post) => {
        const uri = post.platform_post_id;
        if (!uri) return [];

        const res = await fetch(
          `https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=1&parentHeight=0`
        );
        if (res.status === 429) throw rateLimited();
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          if (res.status === 400 && errBody?.error === "NotFound") return []; // the post was deleted
          throw new Error(errBody?.message || `HTTP ${res.status}`);
        }

        const json = await res.json();
        const replies: any[] = json.thread?.replies ?? [];

        return replies
          .filter((r) => r.$type === "app.bsky.feed.defs#threadViewPost" && r.post)
          .filter((r) => !isBefore(r.post.record?.createdAt, sinceIso))
          .map((r): UnifiedComment => {
            const rPost = r.post;
            const author = rPost.author ?? {};
            const rUri: string = rPost.uri ?? "";
            const rkey = rUri.split("/").pop() ?? "";
            const handle: string = author.handle ?? "";
            const postUrl = rUri.startsWith("at://")
              ? `https://bsky.app/profile/${encodeURIComponent(handle)}/post/${rkey}`
              : undefined;

            return {
              id: rPost.uri ?? `bsky-reply-${Math.random()}`,
              replyId: rPost.uri ?? undefined,
              platform: "bluesky",
              accountId,
              accountLabel,
              postTitle: post.title ?? "Untitled",
              postId: uri,
              postUrl,
              postThumbnailUrl: null,
              authorName: author.displayName || author.handle || "Unknown",
              authorImageUrl: author.avatar ?? null,
              text: rPost.record?.text ?? "",
              publishedAt: rPost.record?.createdAt ?? new Date().toISOString(),
              likeCount: rPost.likeCount ?? 0,
            };
          });
      }
    );

    return {
      comments,
      truncated: stopped,
      error: errors.length > 0 ? `Bluesky: ${errors[0]}` : undefined,
    };
  } catch (e: any) {
    return { comments: [], error: `Bluesky: ${e?.message || "Unknown error"}` };
  }
}

// ── X (Twitter) ────────────────────────────────────────────────────

export async function fetchXComments(
  posts: PostInfo[],
  accessToken: string,
  accountId: string,
  accountLabel: string
): Promise<FetchedComments> {
  try {
    const { comments, errors } = await readPostByPost(
      // X charges for reads, so skip posts it already said have no replies.
      posts.filter((p) => p.lifetime_metrics?.reply_count !== 0),
      async (post) => {
        const tweetId = post.platform_post_id;
        if (!tweetId) return [];

        // Use the recent search endpoint with conversation_id to find replies
        const query = `conversation_id:${tweetId} is:reply`;
        const url = `https://api.twitter.com/2/tweets/search/recent?query=${encodeURIComponent(query)}&tweet.fields=created_at,public_metrics,author_id,conversation_id&expansions=author_id&user.fields=name,username,profile_image_url&max_results=20`;

        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          if (res.status === 429) throw rateLimited();
          throw new Error(errBody?.errors?.[0]?.message || errBody?.detail || `HTTP ${res.status}`);
        }

        const json = await res.json();
        const tweets: any[] = json.data ?? [];

        // Build author lookup from includes
        const authorMap = new Map<string, { name: string; username: string; image: string | null }>();
        for (const user of json.includes?.users ?? []) {
          authorMap.set(user.id, {
            name: user.name ?? user.username ?? "Unknown",
            username: user.username ?? "",
            image: user.profile_image_url ?? null,
          });
        }

        return tweets.map((tweet): UnifiedComment => {
          const author = authorMap.get(tweet.author_id) ?? { name: "Unknown", username: "", image: null };
          const tweetUrl = author.username
            ? `https://x.com/${author.username}/status/${tweet.id}`
            : undefined;
          return {
            id: tweet.id ?? `x-${tweetId}-${Math.random()}`,
            replyId: tweet.id ?? undefined,
            platform: "x",
            accountId,
            accountLabel,
            postTitle: post.title ?? "Untitled",
            postId: tweetId,
            postUrl: `https://x.com/i/status/${tweetId}`,
            commentUrl: tweetUrl,
            postThumbnailUrl: post.thumbnail_url ?? null,
            authorName: author.name,
            authorImageUrl: author.image,
            text: tweet.text ?? "",
            publishedAt: tweet.created_at ?? new Date().toISOString(),
            likeCount: tweet.public_metrics?.like_count ?? 0,
          };
        });
      }
    );

    return {
      comments,
      error: errors.length > 0 ? `X: ${errors[0]}` : undefined,
    };
  } catch (e: any) {
    return { comments: [], error: `X: ${e?.message || "Unknown error"}` };
  }
}

