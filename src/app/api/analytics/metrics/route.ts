import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import {
  fetchYouTubeMetrics,
  fetchFacebookMetrics,
  fetchInstagramMetrics,
  fetchBlueskyMetrics,
  fetchTikTokMetrics,
  fetchXMetrics,
  fetchPinterestMetrics,
  type UnifiedMetric,
} from "@/lib/metricsFetchers";
import {
  fetchRecentYouTubePosts,
  fetchRecentFacebookPosts,
  fetchRecentInstagramPosts,
  fetchRecentBlueskyPosts,
  fetchRecentTikTokPosts,
  fetchRecentXPosts,
  fetchRecentPinterestPosts,
  type RecentPosts,
} from "@/lib/recentPlatformPosts";
import { getXAccessToken } from "@/lib/x";
import { getTikTokAccessToken } from "@/lib/tiktok";
import { freshAccountToken, type TokenRefresher } from "@/lib/freshAccountToken";
import { settleProviders } from "@/lib/settleProviders";
import { X_METRICS_MAX_AGE_MS, cachedXRead } from "@/lib/xReadCache";
import { withDeadline } from "@/lib/withDeadline";
import type { AccountCoverage } from "@/lib/analyticsCoverage";

export const runtime = "nodejs";
export const maxDuration = 60;

/** An account that hasn't answered by then is reported as an error and the rest is shown. */
const ACCOUNT_DEADLINE_MS = 35_000;

/**
 * Most posts read per account in one load. Lower where the platform needs a request per post
 * (Instagram, Pinterest) or charges per post read (X).
 */
const POST_CAP: Record<string, number> = {
  youtube: 300,
  tiktok: 300,
  bluesky: 300,
  facebook: 200,
  instagram: 100,
  pinterest: 100,
  x: 100,
};

const LABELS: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  bluesky: "Bluesky",
  facebook: "Facebook",
  instagram: "Instagram",
  pinterest: "Pinterest",
  x: "X",
};

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId } = result.ctx;

    // Load all platform accounts for this team, grouped by provider
    const { data: accounts, error: accountsError } = await supabaseAdmin
      .from("platform_accounts")
      .select("id, provider, refresh_token, access_token, expiry, page_id, page_access_token, ig_user_id, platform_user_id, profile_name, label")
      .eq("team_id", teamId)
      .in("provider", ["youtube", "facebook", "instagram", "bluesky", "tiktok", "x", "pinterest"]);

    // Not an empty page: that would read as "you have none".
    if (accountsError) throw new Error("Couldn't load your connected accounts. Please try again.");

    const acctsByProvider = new Map<string, any[]>();
    for (const a of accounts ?? []) {
      if (!acctsByProvider.has(a.provider)) acctsByProvider.set(a.provider, []);
      acctsByProvider.get(a.provider)!.push(a);
    }

    const url = new URL(req.url);
    const range = (url.searchParams.get("range") || "1w").toLowerCase();
    const now = Date.now();
    const rangeMs: Record<string, number> = {
      "24h": 24 * 60 * 60 * 1000,
      "1w": 7 * 24 * 60 * 60 * 1000,
      "1m": 30 * 24 * 60 * 60 * 1000,
      "2m": 60 * 24 * 60 * 60 * 1000,
      "1y": 365 * 24 * 60 * 60 * 1000,
    };
    const windowMs = rangeMs[range] ?? rangeMs["1w"];
    const sinceIso = new Date(now - windowMs).toISOString();
    const coverage: AccountCoverage[] = [];

    type AccountRead = {
      metrics: UnifiedMetric[];
      errors: string[];
      truncated: boolean;
      oldest: string | null;
      viewsRefused?: boolean;
      checkedAt?: string;
    };
    type ReadNumbers = (posts: RecentPosts["posts"]) => Promise<{ metrics: UnifiedMetric[]; error?: string; viewsRefused?: boolean }>;
    type ListPosts = (window: { maxResults: number; sinceIso: string }) => Promise<RecentPosts>;

    /** Lists one account's posts, then reads their numbers. */
    async function readNumbers(a: any, list: ListPosts, read: ReadNumbers): Promise<AccountRead> {
      const recent = await list({ maxResults: POST_CAP[a.provider] ?? 50, sinceIso });
      const r: Awaited<ReturnType<ReadNumbers>> = recent.posts.length > 0 ? await read(recent.posts) : { metrics: [] };
      // Instagram's numbers are listed by media id, the others by post id.
      const tags = new Map(recent.posts.map((p) => [p.platform_media_id ?? p.platform_post_id, p.hashtags]));
      return {
        metrics: r.metrics.map((m) => (tags.get(m.videoId)?.length ? { ...m, hashtags: tags.get(m.videoId) } : m)),
        errors: [recent.error, r.error].filter((e): e is string => !!e),
        truncated: recent.truncated === true,
        oldest: recent.oldest ? new Date(recent.oldest).toISOString() : null,
        ...(r.viewsRefused ? { viewsRefused: true } : {}),
      };
    }

    /** Waits for one account's numbers, up to the time limit, and records what was covered. */
    async function finishAccount(a: any, errors: string[], work: Promise<AccountRead>): Promise<UnifiedMetric[]> {
      const r = await withDeadline(
        work,
        ACCOUNT_DEADLINE_MS,
        `${LABELS[a.provider]} took too long to answer. Try again in a few minutes.`
      );
      errors.push(...r.errors);
      coverage.push({
        platform: a.provider,
        accountName: a.label || a.profile_name || "",
        posts: r.metrics.length,
        truncated: r.truncated,
        oldest: r.oldest,
        ...(r.viewsRefused ? { viewsRefused: true } : {}),
        ...(r.checkedAt ? { checkedAt: r.checkedAt } : {}),
      });
      return r.metrics;
    }

    const readAccount = (a: any, errors: string[], list: ListPosts, read: ReadNumbers) =>
      finishAccount(a, errors, readNumbers(a, list, read));

    /** The account's access token, renewed when it has expired. */
    async function freshToken(a: any, refresh: TokenRefresher): Promise<string> {
      try {
        return await freshAccountToken(supabaseAdmin, a, refresh);
      } catch (e: any) {
        console.error(`[analytics] ${a.provider} login renewal failed for account ${a.id}:`, e?.message);
        const name = a.label || a.profile_name;
        throw new Error(
          `${LABELS[a.provider]}${name ? ` (${name})` : ""}: ClipDash couldn't sign in. If this keeps happening, reconnect the account in Settings.`
        );
      }
    }

    // All platforms run at once; results and errors are merged in this order.
    const { items: allMetrics, errors } = await settleProviders<UnifiedMetric>([
      {
        accounts: (acctsByProvider.get("youtube") ?? [])
          .filter((a) => a.refresh_token),
        fetchError: "YouTube fetch error",
        run: (a, errors) => readAccount(a, errors,
          (w) => fetchRecentYouTubePosts({ refreshToken: a.refresh_token, ...w }),
          (posts) => fetchYouTubeMetrics(posts, a.refresh_token)),
      },
      {
        accounts: (acctsByProvider.get("facebook") ?? [])
          .filter((a) => a.page_id && a.page_access_token),
        fetchError: "Facebook fetch error",
        run: (a, errors) => readAccount(a, errors,
          (w) => fetchRecentFacebookPosts({ pageId: a.page_id, pageAccessToken: a.page_access_token, ...w }),
          (posts) => fetchFacebookMetrics(posts, a.page_access_token)),
      },
      {
        accounts: (acctsByProvider.get("instagram") ?? [])
          .filter((a) => a.ig_user_id && a.access_token),
        fetchError: "Instagram fetch error",
        run: (a, errors) => readAccount(a, errors,
          (w) => fetchRecentInstagramPosts({ igUserId: a.ig_user_id, accessToken: a.access_token, ...w }),
          (posts) => fetchInstagramMetrics(posts, a.access_token)),
      },
      // TikTok: the video.list API discovers all videos (not just Clip Dash ones)
      {
        accounts: (acctsByProvider.get("tiktok") ?? [])
          .filter((a) => a.refresh_token || a.access_token),
        fetchError: "TikTok fetch error",
        run: async (a, errors) => {
          // TikTok access tokens are short-lived, so the stored one may have expired.
          const accessToken = await freshToken(a, getTikTokAccessToken);
          return readAccount(a, errors,
            (w) => fetchRecentTikTokPosts({ accessToken, ...w }),
            (posts) => fetchTikTokMetrics(posts, accessToken));
        },
      },
      {
        accounts: (acctsByProvider.get("bluesky") ?? [])
          .filter((a) => a.platform_user_id),
        fetchError: "Bluesky fetch error",
        run: (a, errors) => readAccount(a, errors,
          (w) => fetchRecentBlueskyPosts({ did: a.platform_user_id, ...w }),
          (posts) => fetchBlueskyMetrics(posts)),
      },
      {
        accounts: (acctsByProvider.get("x") ?? [])
          .filter((a) => a.refresh_token && a.platform_user_id),
        fetchError: "X fetch error",
        run: (a, errors) => finishAccount(a, errors, cachedXRead(
          supabaseAdmin, a.id, `metrics:${windowMs / 86_400_000}d`, X_METRICS_MAX_AGE_MS,
          async () => {
            // X access tokens last 2 hours, so the stored one is usually stale.
            const accessToken = await freshToken(a, getXAccessToken);
            return readNumbers(a,
              (w) => fetchRecentXPosts({ accessToken, platformUserId: a.platform_user_id, ...w }),
              (posts) => fetchXMetrics(posts, accessToken));
          }
        )),
      },
      {
        accounts: (acctsByProvider.get("pinterest") ?? [])
          .filter((a) => a.access_token),
        fetchError: "Pinterest fetch error",
        run: (a, errors) => readAccount(a, errors,
          (w) => fetchRecentPinterestPosts({ accessToken: a.access_token, ...w }),
          (posts) => fetchPinterestMetrics(posts, a.access_token)),
      },
    ]);

    // Sort by most recent first
    allMetrics.sort(
      (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime()
    );

    const totals = {
      views: allMetrics.reduce((sum, m) => sum + (m.views ?? 0), 0),
      likes: allMetrics.reduce((sum, m) => sum + (m.likes ?? 0), 0),
      comments: allMetrics.reduce((sum, m) => sum + (m.comments ?? 0), 0),
      shares: allMetrics.reduce((sum, m) => sum + (m.shares ?? 0), 0),
    };

    return NextResponse.json({ ok: true, errors, range, metrics: allMetrics, totals, coverage });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
