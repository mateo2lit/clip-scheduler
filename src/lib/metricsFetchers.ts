import { getYouTubeOAuthClient, getYouTubeApi } from "@/lib/youtube";
import { GRAPH_FACEBOOK, GRAPH_INSTAGRAM } from "@/lib/platformVersions";

export type UnifiedMetric = {
  videoId: string;
  platform: "youtube" | "facebook" | "instagram" | "bluesky" | "tiktok" | "x" | "pinterest";
  title: string;
  views: number;
  likes: number;
  comments: number;
  shares?: number;
  /** Times the post was shown. Only reported where the platform exposes it (Pinterest). */
  impressions?: number;
  /** Clicks on the post plus clicks through to its link (Pinterest). */
  clicks?: number;
  thumbnailUrl?: string | null;
  postedAt: string;
};

type PostInfo = {
  id: string;
  title: string | null;
  platform_post_id: string | null;
  platform_media_id?: string | null;
  posted_at: string | null;
  thumbnail_url?: string | null;
  lifetime_metrics?: Record<string, number> | null;
};

// ── YouTube ─────────────────────────────────────────────────────────

export async function fetchYouTubeMetrics(
  posts: PostInfo[],
  refreshToken: string
): Promise<{ metrics: UnifiedMetric[]; error?: string }> {
  try {
    const auth = await getYouTubeOAuthClient({ refreshToken });
    const youtube = getYouTubeApi(auth);

    const videoIds = posts
      .map((p) => p.platform_post_id)
      .filter((id): id is string => !!id);

    if (videoIds.length === 0) return { metrics: [] };

    // YouTube allows up to 50 IDs per request
    const metrics: UnifiedMetric[] = [];
    for (let i = 0; i < videoIds.length; i += 50) {
      const batch = videoIds.slice(i, i + 50);
      const res = await youtube.videos.list({
        part: ["statistics", "snippet"],
        id: batch,
      });

      for (const item of res.data.items ?? []) {
        const stats = item.statistics;
        const post = posts.find((p) => p.platform_post_id === item.id);
        metrics.push({
          videoId: item.id ?? "",
          platform: "youtube",
          title: post?.title ?? item.snippet?.title ?? "Untitled",
          views: parseInt(stats?.viewCount ?? "0", 10),
          likes: parseInt(stats?.likeCount ?? "0", 10),
          comments: parseInt(stats?.commentCount ?? "0", 10),
          postedAt: post?.posted_at ?? new Date().toISOString(),
        });
      }
    }

    return { metrics };
  } catch (e: any) {
    return { metrics: [], error: `YouTube: ${e?.message || "Unknown error"}` };
  }
}

// ── Facebook ────────────────────────────────────────────────────────

export async function fetchFacebookMetrics(
  posts: PostInfo[],
  pageAccessToken: string
): Promise<{ metrics: UnifiedMetric[]; error?: string }> {
  try {
    const results = await Promise.allSettled(
      posts.map(async (post) => {
        const postId = post.platform_post_id;
        if (!postId) return null;

        const url = `${GRAPH_FACEBOOK}/${postId}?fields=shares,comments.summary(true),reactions.summary(true)&access_token=${encodeURIComponent(pageAccessToken)}`;
        const res = await fetch(url);
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
        }

        const json = await res.json();
        return {
          videoId: postId,
          platform: "facebook" as const,
          title: post.title ?? "Untitled",
          views: 0, // Facebook doesn't expose video views via this endpoint
          likes: json.reactions?.summary?.total_count ?? 0,
          comments: json.comments?.summary?.total_count ?? 0,
          postedAt: post.posted_at ?? new Date().toISOString(),
        };
      })
    );

    const metrics: UnifiedMetric[] = [];
    const errors: string[] = [];
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) metrics.push(r.value);
      else if (r.status === "rejected") errors.push(r.reason?.message);
    }

    return {
      metrics,
      error: errors.length > 0 ? `Facebook: ${errors[0]}` : undefined,
    };
  } catch (e: any) {
    return { metrics: [], error: `Facebook: ${e?.message || "Unknown error"}` };
  }
}

// ── Instagram ───────────────────────────────────────────────────────

/** Lifetime media insights by metric name, or null when Instagram refuses the request. */
async function fetchInstagramInsights(
  mediaId: string,
  metrics: string[],
  accessToken: string
): Promise<Record<string, number> | null> {
  const url = `${GRAPH_INSTAGRAM}/${mediaId}/insights?metric=${metrics.join(",")}&access_token=${encodeURIComponent(accessToken)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const json = await res.json();
  const byName: Record<string, number> = {};
  for (const d of json.data ?? []) {
    byName[d.name] = d.values?.[0]?.value ?? d.total_value?.value ?? 0;
  }
  return byName;
}

export async function fetchInstagramMetrics(
  posts: PostInfo[],
  accessToken: string
): Promise<{ metrics: UnifiedMetric[]; error?: string }> {
  try {
    const results = await Promise.allSettled(
      posts.map(async (post) => {
        let mediaId = post.platform_media_id;
        if (!mediaId && post.platform_post_id && !post.platform_post_id.startsWith("https://")) {
          mediaId = post.platform_post_id;
        }
        if (!mediaId) return null;

        // "views" replaced "plays" (removed from every API version on 2025-04-21) and is valid
        // for Reels, feed posts and Stories. likes/comments are not Story metrics, and one
        // metric the media type doesn't support fails the whole call.
        const insights = await fetchInstagramInsights(mediaId, ["views", "likes", "comments"], accessToken);
        let views = insights?.views ?? 0;
        let likes = insights?.likes ?? 0;
        let comments = insights?.comments ?? 0;

        if (!insights) {
          // Degrade per number: views on its own, likes and comments from the media's fields.
          const basicUrl = `${GRAPH_INSTAGRAM}/${mediaId}?fields=like_count,comments_count&access_token=${encodeURIComponent(accessToken)}`;
          const [viewsOnly, basicRes] = await Promise.all([
            fetchInstagramInsights(mediaId, ["views"], accessToken),
            fetch(basicUrl),
          ]);
          const basicJson = basicRes.ok ? await basicRes.json() : null;
          if (!viewsOnly && !basicJson) return null;
          views = viewsOnly?.views ?? 0;
          likes = basicJson?.like_count ?? 0;
          comments = basicJson?.comments_count ?? 0;
        }

        return {
          videoId: mediaId,
          platform: "instagram" as const,
          title: post.title ?? "Untitled",
          views,
          likes,
          comments,
          postedAt: post.posted_at ?? new Date().toISOString(),
        };
      })
    );

    const metrics: UnifiedMetric[] = [];
    const errors: string[] = [];
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) metrics.push(r.value);
      else if (r.status === "rejected") errors.push(r.reason?.message);
    }

    return {
      metrics,
      error: errors.length > 0 ? `Instagram: ${errors[0]}` : undefined,
    };
  } catch (e: any) {
    return { metrics: [], error: `Instagram: ${e?.message || "Unknown error"}` };
  }
}

// ── TikTok ──────────────────────────────────────────────────────────

export async function fetchTikTokMetrics(
  posts: PostInfo[],
  accessToken: string
): Promise<{ metrics: UnifiedMetric[]; error?: string }> {
  try {
    const videoIds = posts
      .map((p) => p.platform_post_id)
      .filter((id): id is string => !!id);

    if (videoIds.length === 0) return { metrics: [] };

    const metrics: UnifiedMetric[] = [];
    // TikTok allows up to 20 video IDs per request
    for (let i = 0; i < videoIds.length; i += 20) {
      const batch = videoIds.slice(i, i + 20);
      const res = await fetch(
        "https://open.tiktokapis.com/v2/video/query/?fields=id,title,create_time,cover_image_url,view_count,like_count,comment_count,share_count",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ filters: { video_ids: batch } }),
        }
      );

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
      }

      const json = await res.json();
      for (const item of json.data?.videos ?? []) {
        const post = posts.find((p) => p.platform_post_id === item.id);
        metrics.push({
          videoId: item.id,
          platform: "tiktok",
          title: post?.title ?? item.title ?? "TikTok video",
          views: item.view_count ?? 0,
          likes: item.like_count ?? 0,
          comments: item.comment_count ?? 0,
          shares: item.share_count ?? 0,
          thumbnailUrl: item.cover_image_url ?? post?.thumbnail_url ?? null,
          postedAt: post?.posted_at ?? (item.create_time
            ? new Date(item.create_time * 1000).toISOString()
            : new Date().toISOString()),
        });
      }
    }

    return { metrics };
  } catch (e: any) {
    return { metrics: [], error: `TikTok: ${e?.message || "Unknown error"}` };
  }
}

// ── Bluesky ─────────────────────────────────────────────────────────

export async function fetchBlueskyMetrics(
  posts: PostInfo[]
): Promise<{ metrics: UnifiedMetric[]; error?: string }> {
  try {
    const uris = posts.map((p) => p.platform_post_id).filter((u): u is string => !!u);
    if (uris.length === 0) return { metrics: [] };

    const metrics: UnifiedMetric[] = [];
    // Bluesky allows up to 25 URIs per getPosts call
    for (let i = 0; i < uris.length; i += 25) {
      const batch = uris.slice(i, i + 25);
      const qs = batch.map((u) => `uris[]=${encodeURIComponent(u)}`).join("&");
      const res = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?${qs}`);
      if (!res.ok) continue;

      const json = await res.json();
      for (const bPost of json.posts ?? []) {
        const post = posts.find((p) => p.platform_post_id === bPost.uri);
        metrics.push({
          videoId: bPost.uri,
          platform: "bluesky",
          title: post?.title ?? (bPost.record?.text ?? "").slice(0, 120) ?? "Bluesky post",
          views: 0,
          likes: bPost.likeCount ?? 0,
          comments: bPost.replyCount ?? 0,
          postedAt: post?.posted_at ?? bPost.record?.createdAt ?? new Date().toISOString(),
        });
      }
    }

    return { metrics };
  } catch (e: any) {
    return { metrics: [], error: `Bluesky: ${e?.message || "Unknown error"}` };
  }
}

// ── X (Twitter) ──────────────────────────────────────────────────────

export async function fetchXMetrics(
  posts: PostInfo[],
  accessToken: string
): Promise<{ metrics: UnifiedMetric[]; error?: string }> {
  try {
    const tweetIds = posts
      .map((p) => p.platform_post_id)
      .filter((id): id is string => !!id);

    if (tweetIds.length === 0) return { metrics: [] };

    const metrics: UnifiedMetric[] = [];

    // X API allows up to 100 tweet IDs per request
    for (let i = 0; i < tweetIds.length; i += 100) {
      const batch = tweetIds.slice(i, i + 100);
      const url = `https://api.twitter.com/2/tweets?ids=${batch.join(",")}&tweet.fields=public_metrics,created_at`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.errors?.[0]?.message || `HTTP ${res.status}`);
      }

      const json = await res.json();
      for (const tweet of json.data ?? []) {
        const post = posts.find((p) => p.platform_post_id === tweet.id);
        const pm = tweet.public_metrics ?? {};
        metrics.push({
          videoId: tweet.id,
          platform: "x",
          title: post?.title ?? tweet.text?.slice(0, 120) ?? "X post",
          views: pm.impression_count ?? 0,
          likes: pm.like_count ?? 0,
          comments: pm.reply_count ?? 0,
          shares: (pm.retweet_count ?? 0) + (pm.quote_count ?? 0),
          postedAt: post?.posted_at ?? tweet.created_at ?? new Date().toISOString(),
        });
      }
    }

    return { metrics };
  } catch (e: any) {
    return { metrics: [], error: `X: ${e?.message || "Unknown error"}` };
  }
}

// ── Pinterest ────────────────────────────────────────────────────────

function sumDailyMetrics(daily: any[] | undefined): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const day of daily ?? []) {
    for (const [k, v] of Object.entries(day?.metrics ?? {})) {
      if (typeof v === "number") totals[k] = (totals[k] ?? 0) + v;
    }
  }
  return totals;
}

export async function fetchPinterestMetrics(
  posts: PostInfo[],
  accessToken: string
): Promise<{ metrics: UnifiedMetric[]; error?: string }> {
  try {
    // The analytics API only reaches 90 days back, so its numbers are "last 90 days".
    // For older pins, the lifetime counters from the listing call (impressions,
    // clicks, comments) are larger and win. Video views and saves have no lifetime
    // equivalent, so those stay 90-day figures.
    const today = new Date();
    const startDate = new Date(today.getTime() - 89 * 24 * 60 * 60 * 1000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    // Must be valid VideoPinMetricTypes, or Pinterest rejects the whole request.
    const metricTypes = "IMPRESSION,SAVE,VIDEO_MRC_VIEW,PIN_CLICK,OUTBOUND_CLICK,TOTAL_COMMENTS";

    const errors: string[] = [];
    const results = await Promise.allSettled(
      posts.map(async (post) => {
        const pinId = post.platform_post_id;
        if (!pinId) return null;

        const url = `https://api.pinterest.com/v5/pins/${encodeURIComponent(pinId)}/analytics?start_date=${fmt(startDate)}&end_date=${fmt(today)}&metric_types=${metricTypes}`;
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        let period: Record<string, number> = {};
        let lifetimeTotals: Record<string, number> = {};
        if (res.ok) {
          const json = await res.json();
          const block = json.all ?? Object.values(json)[0] ?? {};
          period = block.summary_metrics ?? sumDailyMetrics(block.daily_metrics);
          lifetimeTotals = block.lifetime_metrics ?? {};
        } else {
          // Keep the pin (lifetime counters may still be available) but surface the failure.
          const errBody = await res.json().catch(() => ({}));
          errors.push(errBody?.message || `HTTP ${res.status}`);
        }

        const life = post.lifetime_metrics ?? {};
        const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

        return {
          videoId: pinId,
          platform: "pinterest" as const,
          title: post.title ?? "Pinterest pin",
          views: n(period.VIDEO_MRC_VIEW),
          likes: Math.max(n(period.SAVE), n(life.save)),
          comments: Math.max(n(period.TOTAL_COMMENTS), n(lifetimeTotals.TOTAL_COMMENTS), n(life.comment)),
          impressions: Math.max(n(period.IMPRESSION), n(life.impression)),
          clicks: Math.max(
            n(period.PIN_CLICK) + n(period.OUTBOUND_CLICK),
            n(life.pin_click) + n(life.clickthrough)
          ),
          thumbnailUrl: post.thumbnail_url ?? null,
          postedAt: post.posted_at ?? new Date().toISOString(),
        };
      })
    );

    const metrics: UnifiedMetric[] = [];
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) metrics.push(r.value);
      else if (r.status === "rejected") errors.push(r.reason?.message);
    }

    return {
      metrics,
      error: errors.length > 0 ? `Pinterest: ${errors[0]}` : undefined,
    };
  } catch (e: any) {
    return { metrics: [], error: `Pinterest: ${e?.message || "Unknown error"}` };
  }
}
