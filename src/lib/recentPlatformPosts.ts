import { getYouTubeApi, getYouTubeOAuthClient } from "@/lib/youtube";
import { GRAPH_FACEBOOK, GRAPH_INSTAGRAM } from "@/lib/platformVersions";

export type RecentPost = {
  id: string;
  title: string | null;
  platform_post_id: string | null;
  platform_media_id?: string | null;
  posted_at: string | null;
  thumbnail_url?: string | null;
  /** Lifetime counters the listing call already returned, keyed by the platform's own names. */
  lifetime_metrics?: Record<string, number> | null;
  /** From the full caption or description, because `title` is shortened. Lowercase, each one once. */
  hashtags?: string[];
};

function hashtagsIn(...texts: (string | null | undefined)[]): string[] {
  const tags = texts.join("\n").match(/#[\p{L}\p{N}_]+/gu) ?? [];
  return [...new Set(tags.map((t) => t.toLowerCase()))];
}

export type RecentPosts = {
  posts: RecentPost[];
  /** True when a cap, the time budget or an error stopped the listing before the whole period was read. */
  truncated?: boolean;
  /** Date of the oldest post read, so the page can say how far back the numbers go. */
  oldest?: string | null;
  error?: string;
};

type ListParams = {
  /** Most posts to return. */
  maxResults: number;
  /** Only posts from this date on. Without it: the latest `maxResults` posts, whatever their age. */
  sinceIso?: string;
};

function isAfterSince(dateIso: string | null | undefined, sinceIso?: string): boolean {
  if (!sinceIso) return true;
  if (!dateIso) return false;
  return new Date(dateIso).getTime() >= new Date(sinceIso).getTime();
}

// ── Paging ───────────────────────────────────────────────────────────

/** No listing keeps asking for pages after this long; what was read by then is used. */
const LISTING_BUDGET_MS = 12_000;

type Page = {
  /** `post` is null for entries that count for the date but aren't shown (a photo, a repost). */
  items: { postedAt: string | null; post: RecentPost | null }[];
  next: string | null;
};

/** Reads pages, newest first, until the period, the cap or the time budget is used up. */
async function collectPages(
  label: string,
  { maxResults, sinceIso }: ListParams,
  loadPage: (cursor: string | null) => Promise<Page>,
  { maxPages = 20, looseOrder = false }: { maxPages?: number; looseOrder?: boolean } = {}
): Promise<RecentPosts> {
  const startedAt = Date.now();
  const posts: RecentPost[] = [];
  let oldest: string | null = null;
  let cursor: string | null = null;

  for (let page = 1; ; page++) {
    let result: Page;
    try {
      result = await loadPage(cursor);
    } catch (e: any) {
      const error = `${label} recent posts: ${e?.message || "Unknown error"}`;
      return page === 1 ? { posts: [], error } : { posts, truncated: true, oldest, error };
    }

    let inside = 0;
    let older = 0;
    for (const { postedAt, post } of result.items) {
      if (!isAfterSince(postedAt, sinceIso)) {
        older++;
        continue;
      }
      inside++;
      if (posts.length >= maxResults) return { posts, truncated: true, oldest };
      if (postedAt && (!oldest || postedAt < oldest)) oldest = postedAt;
      if (post) posts.push(post);
    }

    // Lists are newest first, so an older post means the period is covered. YouTube lists by
    // upload time, not publish time, so there a whole page has to be older.
    const periodCovered = older > 0 && (!looseOrder || inside === 0);
    if (!result.next || periodCovered) return { posts, truncated: false, oldest };
    if (posts.length >= maxResults || page >= maxPages || Date.now() - startedAt > LISTING_BUDGET_MS) {
      return { posts, truncated: true, oldest };
    }
    cursor = result.next;
  }
}

const pageSize = (maxResults: number, limit: number) => String(Math.min(Math.max(maxResults, 1), limit));

// ── YouTube ──────────────────────────────────────────────────────────

/**
 * Reads the channel's uploads playlist: 1 quota unit for the channel and 1 per 50 videos.
 * search.list is not used because Google allows only about 100 of those calls a day for the
 * whole app. Like search with forMine, the owner's playlist includes private and unlisted videos.
 */
export async function fetchRecentYouTubePosts(
  params: ListParams & { refreshToken: string }
): Promise<RecentPosts> {
  try {
    const auth = await getYouTubeOAuthClient({ refreshToken: params.refreshToken });
    const youtube = getYouTubeApi(auth);

    const channels = await youtube.channels.list({ part: ["contentDetails"], mine: true });
    const channel = channels.data.items?.[0];
    const playlistId =
      channel?.contentDetails?.relatedPlaylists?.uploads || channel?.id?.replace(/^UC/, "UU");
    if (!playlistId) return { posts: [], truncated: false, oldest: null };

    return await collectPages(
      "YouTube",
      params,
      async (cursor) => {
        let data;
        try {
          const res = await youtube.playlistItems.list({
            part: ["snippet", "contentDetails"],
            playlistId,
            maxResults: 50,
            ...(cursor ? { pageToken: cursor } : {}),
          });
          data = res.data;
        } catch (e: any) {
          // A channel that never uploaded has no uploads playlist yet.
          if ((e?.code ?? e?.status ?? e?.response?.status) == 404) return { items: [], next: null };
          throw e;
        }
        return {
          next: data.nextPageToken ?? null,
          items: (data.items ?? []).map((item) => {
            const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId ?? null;
            // videoPublishedAt is missing on videos that were never public.
            const postedAt = item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt ?? null;
            return {
              postedAt,
              post: videoId
                ? {
                    id: `yt-${videoId}`,
                    title: item.snippet?.title ?? "Untitled",
                    platform_post_id: videoId,
                    posted_at: postedAt,
                    thumbnail_url:
                      item.snippet?.thumbnails?.medium?.url ||
                      item.snippet?.thumbnails?.high?.url ||
                      item.snippet?.thumbnails?.default?.url ||
                      null,
                    hashtags: hashtagsIn(item.snippet?.title, item.snippet?.description),
                  }
                : null,
            };
          }),
        };
      },
      { looseOrder: true }
    );
  } catch (e: any) {
    return { posts: [], error: `YouTube recent posts: ${e?.message || "Unknown error"}` };
  }
}

// ── Facebook ─────────────────────────────────────────────────────────

/** The cursor for the next page of a Graph API list, or null on the last page. */
const graphNext = (json: any): string | null =>
  json.paging?.next ? json.paging?.cursors?.after ?? null : null;

export async function fetchRecentFacebookPosts(
  params: ListParams & { pageId: string; pageAccessToken: string }
): Promise<RecentPosts> {
  const basic = "id,message,created_time,full_picture";
  // The counters come with the list, which saves one request per post.
  const withCounts = `${basic},shares,comments.limit(0).summary(true),reactions.limit(0).summary(true)`;
  let fields = withCounts;

  return collectPages("Facebook", params, async (cursor) => {
    const load = () => {
      const qs = new URLSearchParams({
        fields,
        limit: pageSize(params.maxResults, 50),
        access_token: params.pageAccessToken,
      });
      if (cursor) qs.set("after", cursor);
      return fetch(`${GRAPH_FACEBOOK}/${params.pageId}/posts?${qs}`);
    };

    let res = await load();
    if (!res.ok && fields === withCounts) {
      // Facebook can refuse a list that asks for too much; the plain list is enough, and
      // fetchFacebookMetrics then reads the counters post by post.
      fields = basic;
      res = await load();
    }
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
    }

    const json = await res.json();
    return {
      next: graphNext(json),
      items: (json.data ?? []).map((item: any) => ({
        postedAt: item.created_time ?? null,
        post: {
          id: `fb-${item.id}`,
          title: item.message?.slice(0, 120) ?? "Facebook post",
          platform_post_id: item.id ?? null,
          posted_at: item.created_time ?? null,
          thumbnail_url: item.full_picture ?? null,
          hashtags: hashtagsIn(item.message),
          lifetime_metrics:
            item.reactions?.summary && item.comments?.summary
              ? {
                  reactions: item.reactions.summary.total_count ?? 0,
                  comments: item.comments.summary.total_count ?? 0,
                  shares: item.shares?.count ?? 0,
                }
              : null,
        },
      })),
    };
  });
}

// ── Instagram ────────────────────────────────────────────────────────

export async function fetchRecentInstagramPosts(
  params: ListParams & { igUserId: string; accessToken: string }
): Promise<RecentPosts> {
  return collectPages("Instagram", params, async (cursor) => {
    const qs = new URLSearchParams({
      fields: "id,caption,timestamp,permalink,media_type,media_url,thumbnail_url,like_count,comments_count",
      limit: pageSize(params.maxResults, 50),
      access_token: params.accessToken,
    });
    if (cursor) qs.set("after", cursor);
    const res = await fetch(`${GRAPH_INSTAGRAM}/${params.igUserId}/media?${qs}`);
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
    }

    const json = await res.json();
    return {
      next: graphNext(json),
      items: (json.data ?? []).map((item: any) => ({
        postedAt: item.timestamp ?? null,
        post: {
          id: `ig-${item.id}`,
          title: item.caption?.slice(0, 120) ?? "Instagram post",
          platform_post_id: item.permalink || item.id || null,
          platform_media_id: item.id ?? null,
          posted_at: item.timestamp ?? null,
          thumbnail_url: item.thumbnail_url || item.media_url || null,
          hashtags: hashtagsIn(item.caption),
          // like_count is left out when the owner hides likes.
          lifetime_metrics:
            typeof item.comments_count === "number"
              ? {
                  ...(typeof item.like_count === "number" ? { like_count: item.like_count } : {}),
                  comments_count: item.comments_count,
                }
              : null,
        },
      })),
    };
  });
}

// ── TikTok ───────────────────────────────────────────────────────────

export async function fetchRecentTikTokPosts(
  params: ListParams & { accessToken: string }
): Promise<RecentPosts> {
  return collectPages("TikTok", params, async (cursor) => {
    const res = await fetch(
      "https://open.tiktokapis.com/v2/video/list/?fields=id,title,create_time,cover_image_url,view_count,like_count,comment_count,share_count",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          "Content-Type": "application/json",
        },
        // TikTok returns at most 20 videos per page.
        body: JSON.stringify({
          max_count: Number(pageSize(params.maxResults, 20)),
          ...(cursor ? { cursor: Number(cursor) } : {}),
        }),
      }
    );

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
    }

    const json = await res.json();
    return {
      next: json.data?.has_more && json.data?.cursor ? String(json.data.cursor) : null,
      items: (json.data?.videos ?? []).map((item: any) => {
        const postedAt = item.create_time ? new Date(item.create_time * 1000).toISOString() : null;
        return {
          postedAt,
          post: {
            id: `tt-${item.id}`,
            title: item.title || "TikTok video",
            platform_post_id: item.id ?? null,
            posted_at: postedAt,
            thumbnail_url: item.cover_image_url ?? null,
            hashtags: hashtagsIn(item.title),
            lifetime_metrics:
              typeof item.view_count === "number"
                ? {
                    view_count: item.view_count,
                    like_count: item.like_count ?? 0,
                    comment_count: item.comment_count ?? 0,
                    share_count: item.share_count ?? 0,
                  }
                : null,
          },
        };
      }),
    };
  });
}

// ── Bluesky ──────────────────────────────────────────────────────────

export async function fetchRecentBlueskyPosts(
  params: ListParams & { did: string }
): Promise<RecentPosts> {
  return collectPages("Bluesky", params, async (cursor) => {
    const qs = new URLSearchParams({
      actor: params.did,
      filter: "posts_no_replies",
      limit: pageSize(params.maxResults, 100),
    });
    if (cursor) qs.set("cursor", cursor);
    const res = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const json = await res.json();
    return {
      next: json.cursor ?? null,
      items: (json.feed ?? [])
        // The feed also carries reposts of other people's posts; those aren't this account's numbers.
        .filter((item: any) => item.post?.uri && !item.reason && (!item.post.author?.did || item.post.author.did === params.did))
        .map(({ post }: any) => {
          const postedAt: string | null = post.record?.createdAt ?? post.indexedAt ?? null;
          return {
            postedAt,
            post: {
              id: `bsky-${post.uri}`,
              title: (post.record?.text ?? "").slice(0, 120) || "Bluesky post",
              platform_post_id: post.uri,
              posted_at: postedAt,
              thumbnail_url: null,
              hashtags: hashtagsIn(post.record?.text),
              lifetime_metrics:
                typeof post.likeCount === "number"
                  ? { likeCount: post.likeCount, replyCount: post.replyCount ?? 0 }
                  : null,
            },
          };
        }),
    };
  });
}

// ── X (Twitter) ──────────────────────────────────────────────────────

export async function fetchRecentXPosts(
  params: ListParams & { accessToken: string; platformUserId: string }
): Promise<RecentPosts> {
  return collectPages(
    "X",
    params,
    async () => {
      const qs = new URLSearchParams({
        "tweet.fields": "created_at,attachments,public_metrics",
        expansions: "attachments.media_keys",
        "media.fields": "type",
        max_results: String(Math.max(Number(pageSize(params.maxResults, 100)), 5)),
      });
      // X charges per post read, so don't read posts from before the period.
      if (params.sinceIso) qs.set("start_time", params.sinceIso.replace(/\.\d+Z$/, "Z"));
      const res = await fetch(
        `https://api.twitter.com/2/users/${encodeURIComponent(params.platformUserId)}/tweets?${qs}`,
        { headers: { Authorization: `Bearer ${params.accessToken}` } }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.errors?.[0]?.message || `HTTP ${res.status}`);
      }

      const json = await res.json();
      const mediaTypes = new Map<string, string>(); // media_key -> type
      for (const m of json.includes?.media ?? []) mediaTypes.set(m.media_key, m.type);

      return {
        next: json.meta?.next_token ?? null,
        items: (json.data ?? []).map((tweet: any) => {
          // Only include tweets with video attachments
          const mediaKeys: string[] = tweet.attachments?.media_keys ?? [];
          const hasVideo = mediaKeys.some((k) => mediaTypes.get(k) === "video");
          const postedAt: string | null = tweet.created_at ?? null;
          return {
            postedAt,
            post: hasVideo
              ? {
                  id: `x-${tweet.id}`,
                  title: tweet.text?.slice(0, 120) ?? "X post",
                  platform_post_id: tweet.id,
                  posted_at: postedAt,
                  thumbnail_url: null,
                  hashtags: hashtagsIn(tweet.text),
                  lifetime_metrics: tweet.public_metrics ?? null,
                }
              : null,
          };
        }),
      };
    },
    // One page only, because every post read is charged.
    { maxPages: 1 }
  );
}

// ── Pinterest ────────────────────────────────────────────────────────

export async function fetchRecentPinterestPosts(
  params: ListParams & { accessToken: string }
): Promise<RecentPosts> {
  // `pin_type` only accepts PRIVATE, so video pins are picked out by media_type
  // below. `pin_metrics=true` returns lifetime counters with the listing, which
  // fetchPinterestMetrics uses for pins older than the analytics API's 90-day window.
  return collectPages(
    "Pinterest",
    params,
    async (cursor) => {
      const qs = new URLSearchParams({ page_size: "100", pin_metrics: "true" });
      if (cursor) qs.set("bookmark", cursor);
      const res = await fetch(`https://api.pinterest.com/v5/pins?${qs}`, {
        headers: { Authorization: `Bearer ${params.accessToken}` },
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.message || `HTTP ${res.status}`);
      }

      const json = await res.json();
      return {
        next: json.bookmark ?? null,
        items: (json.items ?? []).map((item: any) => {
          const postedAt: string | null = item.created_at ?? null;
          const mediaType = String(item.media?.media_type ?? "");
          const isVideo = mediaType === "video" || mediaType === "multiple_videos";
          return {
            postedAt,
            post: isVideo
              ? {
                  id: `pt-${item.id}`,
                  title: item.title || "Pinterest pin",
                  platform_post_id: item.id ?? null,
                  posted_at: postedAt,
                  thumbnail_url: item.media?.cover_image_url ?? item.media?.images?.["150x150"]?.url ?? null,
                  hashtags: hashtagsIn(item.title, item.description),
                  lifetime_metrics: item.pin_metrics?.lifetime_metrics ?? null,
                }
              : null,
          };
        }),
      };
    },
    { maxPages: 10 }
  );
}
