import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import {
  fetchYouTubeComments,
  fetchFacebookComments,
  fetchInstagramComments,
  fetchBlueskyComments,
  fetchXComments,
  type UnifiedComment,
} from "@/lib/commentFetchers";
import {
  fetchRecentFacebookPosts,
  fetchRecentInstagramPosts,
  fetchRecentBlueskyPosts,
  fetchRecentXPosts,
} from "@/lib/recentPlatformPosts";
import { getXAccessToken } from "@/lib/x";
import { freshAccountToken } from "@/lib/freshAccountToken";
import { settleProviders } from "@/lib/settleProviders";
import { withDeadline } from "@/lib/withDeadline";
import { commentCoverage } from "@/lib/commentCoverage";

export const runtime = "nodejs";
export const maxDuration = 60;

/** An account that hasn't answered by then is reported as an error and the rest is shown. */
const ACCOUNT_DEADLINE_MS = 35_000;

/** Facebook, Instagram and Bluesky are read post by post, so only the newest posts are checked. */
const LATEST_POSTS = 25;
/** X charges per read: only recent posts are checked, and fewer of them. */
const X_POSTS = 20;

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId } = result.ctx;

    // Load all platform accounts for this team
    const { data: accounts } = await supabaseAdmin
      .from("platform_accounts")
      .select("id, provider, refresh_token, access_token, page_id, page_access_token, ig_user_id, platform_user_id, profile_name, label, expiry")
      .eq("team_id", teamId)
      .in("provider", ["youtube", "facebook", "instagram", "bluesky", "x"]);

    const acctsByProvider = new Map<string, any[]>();
    for (const a of accounts ?? []) {
      if (!acctsByProvider.has(a.provider)) acctsByProvider.set(a.provider, []);
      acctsByProvider.get(a.provider)!.push(a);
    }

    // Parse date range from query params — all platforms use the same range
    const url = new URL(req.url);
    const rangeParam = url.searchParams.get("range") || "7d";
    const rangeDays: Record<string, number> = { "3d": 3, "7d": 7, "14d": 14, "30d": 30 };
    const days = rangeDays[rangeParam] || 7;
    const now = new Date();
    const sinceIso = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

    const truncatedPlatforms = new Set<string>();

    /** Runs one account's fetch with a time limit and records its errors and whether it was cut short. */
    async function readAccount(
      a: any,
      errors: string[],
      platformLabel: string,
      load: (label: string) => Promise<{
        comments: UnifiedComment[];
        errors: (string | undefined)[];
        truncated?: boolean;
      }>
    ): Promise<UnifiedComment[]> {
      const r = await withDeadline(
        load(a.profile_name || a.label || platformLabel),
        ACCOUNT_DEADLINE_MS,
        `${platformLabel} took too long to answer. Try again in a few minutes.`
      );
      errors.push(...r.errors.filter((e): e is string => !!e));
      if (r.truncated) truncatedPlatforms.add(a.provider);
      return r.comments;
    }

    // All platforms run at once; results and errors are merged in this order.
    const { items: allComments, errors } = await settleProviders<UnifiedComment>([
      // ── YouTube ──
      {
        accounts: (acctsByProvider.get("youtube") ?? [])
          .filter((a) => a.refresh_token),
        fetchError: "YouTube comment fetch error",
        run: (a, errors) => readAccount(a, errors, "YouTube", async (label) => {
          const r = await fetchYouTubeComments({ refreshToken: a.refresh_token, sinceIso, accountId: a.id, accountLabel: label });
          return { comments: r.comments, errors: [r.error], truncated: r.truncated };
        }),
      },
      // ── Facebook ──
      {
        accounts: (acctsByProvider.get("facebook") ?? [])
          .filter((a) => a.page_id && a.page_access_token),
        fetchError: "Facebook comment fetch error",
        run: (a, errors) => readAccount(a, errors, "Facebook", async (label) => {
          const recent = await fetchRecentFacebookPosts({ pageId: a.page_id, pageAccessToken: a.page_access_token, maxResults: LATEST_POSTS });
          const r = await fetchFacebookComments(recent.posts, a.page_access_token, a.id, label, sinceIso);
          return { comments: r.comments, errors: [recent.error, r.error], truncated: r.truncated };
        }),
      },
      // ── Instagram ──
      {
        accounts: (acctsByProvider.get("instagram") ?? [])
          .filter((a) => a.ig_user_id && a.access_token),
        fetchError: "Instagram comment fetch error",
        run: (a, errors) => readAccount(a, errors, "Instagram", async (label) => {
          const recent = await fetchRecentInstagramPosts({ igUserId: a.ig_user_id, accessToken: a.access_token, maxResults: LATEST_POSTS });
          const r = await fetchInstagramComments(recent.posts, a.access_token, a.ig_user_id, a.id, label, sinceIso);
          return { comments: r.comments, errors: [recent.error, r.error], truncated: r.truncated };
        }),
      },
      // ── Bluesky ──
      {
        accounts: (acctsByProvider.get("bluesky") ?? [])
          .filter((a) => a.platform_user_id),
        fetchError: "Bluesky comment fetch error",
        run: (a, errors) => readAccount(a, errors, "Bluesky", async (label) => {
          const recent = await fetchRecentBlueskyPosts({ did: a.platform_user_id, maxResults: LATEST_POSTS });
          const r = await fetchBlueskyComments(recent.posts, a.id, label, sinceIso);
          return { comments: r.comments, errors: [recent.error, r.error], truncated: r.truncated };
        }),
      },
      // ── X (Twitter) ──
      {
        accounts: (acctsByProvider.get("x") ?? [])
          .filter((a) => a.refresh_token && a.platform_user_id),
        fetchError: "X comment fetch error",
        run: async (a, errors) => {
          let accessToken: string;
          try {
            accessToken = await freshAccountToken(supabaseAdmin, a, getXAccessToken);
          } catch (e: any) {
            console.error(`[comments] X login renewal failed for account ${a.id}:`, e?.message);
            throw new Error("ClipDash couldn't sign in to X. If this keeps happening, reconnect X in Settings.");
          }
          return readAccount(a, errors, "X", async (label) => {
            const recent = await fetchRecentXPosts({ accessToken, platformUserId: a.platform_user_id, maxResults: X_POSTS, sinceIso });
            const r = await fetchXComments(recent.posts, accessToken, a.id, label);
            return { comments: r.comments, errors: [recent.error, r.error], truncated: r.truncated };
          });
        },
      },
    ]);

    // Sort by most recent first
    allComments.sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );

    return NextResponse.json({
      ok: true,
      errors,
      commentCount: allComments.length,
      comments: allComments,
      coverage: commentCoverage([...acctsByProvider.keys()], truncatedPlatforms, LATEST_POSTS),
    });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
