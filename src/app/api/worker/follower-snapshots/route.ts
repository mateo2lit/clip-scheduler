import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchPublicProfile } from "@/lib/competitorFetchers";
import { getXAccessToken } from "@/lib/x";
import { getTikTokAccessToken } from "@/lib/tiktok";
import { freshAccountToken, type TokenRefresher, type TokenRow } from "@/lib/freshAccountToken";
import { getWorkerSecret, getCronSecret } from "@/lib/workerSecret";
import { maybeSendReconnectEmail } from "@/lib/reconnectNotice";
import { alertNightlyJob } from "@/lib/nightlyJobAlert";
import { GRAPH_FACEBOOK, GRAPH_INSTAGRAM } from "@/lib/platformVersions";

export const runtime = "nodejs";
export const maxDuration = 300;

function requireWorkerAuth(req: Request): boolean {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const url = new URL(req.url);
  const queryToken = (url.searchParams.get("token") || "").trim();
  // pg_cron sends the worker secret, the GitHub workflow the cron secret; unset ones never match.
  return [getWorkerSecret(), getCronSecret()].some((secret) => secret !== "" && (token === secret || queryToken === secret));
}

/**
 * This job already asks YouTube and TikTok about every login each night, so it is also where a dead
 * one is noticed. Set only by the platform's own "this login is gone" answer; an outage, a rate
 * limit or a mistake in our own settings never sets it.
 */
type LoginCheck = { dead: boolean; works: boolean };

/** While an account stays disconnected, its owner is reminded this often. */
const RECONNECT_REMINDER_DAYS = 7;

async function fetchYouTubeFollowers(refreshToken: string, login: LoginCheck): Promise<number | null> {
  try {
    // Refresh access token
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      login.dead = tokenData.error === "invalid_grant";
      return null;
    }
    login.works = true;

    const res = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=statistics&mine=true",
      { headers: { Authorization: `Bearer ${tokenData.access_token}` } }
    );
    const data = await res.json();
    const count = data.items?.[0]?.statistics?.subscriberCount;
    return count ? parseInt(count, 10) : null;
  } catch {
    return null;
  }
}

async function fetchTikTokFollowers(accessToken: string, login: LoginCheck): Promise<number | null> {
  try {
    const res = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=follower_count", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await res.json();
    // A missing permission is refused with another code (scope_not_authorized).
    login.dead = data?.error?.code === "access_token_invalid";
    login.works = res.ok;
    if (!res.ok) {
      // TikTok only returns this count to apps with the user.info.stats permission.
      console.error("[follower-snapshots] TikTok follower count refused:", data?.error?.code ?? res.status);
      return null;
    }
    return data.data?.user?.follower_count ?? null;
  } catch {
    return null;
  }
}

async function fetchInstagramFollowers(accessToken: string): Promise<number | null> {
  try {
    // Instagram Login tokens only work on graph.instagram.com, not graph.facebook.com.
    const res = await fetch(
      `${GRAPH_INSTAGRAM}/me?fields=followers_count&access_token=${encodeURIComponent(accessToken)}`
    );
    const data = await res.json();
    return data.followers_count ?? null;
  } catch {
    return null;
  }
}

async function fetchFacebookFollowers(pageId: string, pageAccessToken: string): Promise<number | null> {
  try {
    const res = await fetch(
      `${GRAPH_FACEBOOK}/${pageId}?fields=followers_count&access_token=${pageAccessToken}`
    );
    const data = await res.json();
    return data.followers_count ?? null;
  } catch {
    return null;
  }
}

async function fetchBlueskyFollowers(did: string): Promise<number | null> {
  try {
    const res = await fetch(
      `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`
    );
    const data = await res.json();
    return data.followersCount ?? null;
  } catch {
    return null;
  }
}

async function fetchXFollowers(accessToken: string, platformUserId: string): Promise<number | null> {
  try {
    const res = await fetch(
      `https://api.x.com/2/users/${platformUserId}?user.fields=public_metrics`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data = await res.json();
    return data.data?.public_metrics?.followers_count ?? null;
  } catch {
    return null;
  }
}

// X and TikTok access tokens are short-lived, so the stored one is usually stale by the time
// this runs. Returns a usable token, or null when the login can't be renewed.
async function freshToken(acct: TokenRow, refresh: TokenRefresher, login?: LoginCheck): Promise<string | null> {
  try {
    return await freshAccountToken(supabaseAdmin, acct, refresh);
  } catch (e: any) {
    console.error(`[follower-snapshots] Login renewal failed for ${acct.id}:`, e?.message);
    if (login) login.dead = /\binvalid_grant\b/.test(e?.message ?? "");
    return null;
  }
}

/** Tells the owner about a login that is gone, and takes the notice back once it works again. Never throws. */
async function noteLogin(acct: any, login: LoginCheck): Promise<void> {
  try {
    if (login.dead) {
      // The answer was about the login as it was read at the start: skip one replaced since.
      const { data: now, error } = await supabaseAdmin
        .from("platform_accounts")
        .select("id, provider, team_id, refresh_token, last_reconnect_email_at")
        .eq("id", acct.id)
        .maybeSingle();
      if (error || !now || now.refresh_token !== acct.refresh_token) return;
      await maybeSendReconnectEmail(now, { everyDays: RECONNECT_REMINDER_DAYS });
    } else if (login.works) {
      await supabaseAdmin
        .from("platform_accounts")
        .update({ last_reconnect_email_at: null })
        .eq("id", acct.id)
        .not("last_reconnect_email_at", "is", null);
    }
  } catch (e: any) {
    console.error(`[follower-snapshots] reconnect notice for ${acct.id}:`, e?.message);
  }
}

async function fetchPinterestFollowers(accessToken: string): Promise<number | null> {
  try {
    const res = await fetch("https://api.pinterest.com/v5/user_account", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.follower_count === "number" ? data.follower_count : null;
  } catch {
    return null;
  }
}

type PlatformCounts = Record<string, { saved: number; failed: number }>;

function tally(counts: PlatformCounts, platform: string, saved: boolean) {
  counts[platform] ??= { saved: 0, failed: 0 };
  counts[platform][saved ? "saved" : "failed"]++;
}

export async function POST(req: Request) {
  if (!requireWorkerAuth(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    // Get all platform accounts
    const { data: accounts, error: acctErr } = await supabaseAdmin
      .from("platform_accounts")
      .select("id, team_id, provider, refresh_token, access_token, expiry, page_id, page_access_token, ig_user_id, platform_user_id")
      .in("provider", ["youtube", "tiktok", "instagram", "facebook", "bluesky", "x", "pinterest"]);

    if (acctErr || !accounts) {
      console.error("[follower-snapshots] Could not read accounts:", acctErr?.message);
      await alertNightlyJob({ job: "follower-snapshots", problem: "The connected accounts could not be read, so no follower counts were saved." });
      return NextResponse.json({ ok: false, error: "Could not read accounts" });
    }

    // The response is printed in job logs, so it carries platform names and counts only:
    // no ids, handles or follower numbers.
    const accountCounts: PlatformCounts = {};
    const competitorCounts: PlatformCounts = {};

    for (const acct of accounts) {
      let followers: number | null = null;
      const login: LoginCheck = { dead: false, works: false };

      switch (acct.provider) {
        case "youtube":
          if (acct.refresh_token) followers = await fetchYouTubeFollowers(acct.refresh_token, login);
          await noteLogin(acct, login);
          break;
        case "tiktok": {
          const ttToken = await freshToken(acct, getTikTokAccessToken, login);
          if (ttToken) followers = await fetchTikTokFollowers(ttToken, login);
          await noteLogin(acct, login);
          break;
        }
        case "instagram":
          if (acct.access_token) followers = await fetchInstagramFollowers(acct.access_token);
          break;
        case "facebook":
          if (acct.page_id && acct.page_access_token) followers = await fetchFacebookFollowers(acct.page_id, acct.page_access_token);
          break;
        case "bluesky":
          if (acct.platform_user_id) followers = await fetchBlueskyFollowers(acct.platform_user_id);
          break;
        case "x": {
          if (!acct.platform_user_id || !acct.refresh_token) break;
          const xToken = await freshToken(acct, getXAccessToken);
          if (xToken) followers = await fetchXFollowers(xToken, acct.platform_user_id);
          break;
        }
        case "pinterest":
          if (acct.access_token) followers = await fetchPinterestFollowers(acct.access_token);
          break;
      }

      if (followers !== null) {
        // Upsert snapshot (one per account per day)
        const { error } = await supabaseAdmin
          .from("follower_snapshots")
          .upsert(
            {
              team_id: acct.team_id,
              platform_account_id: acct.id,
              provider: acct.provider,
              follower_count: followers,
              snapshot_date: new Date().toISOString().split("T")[0],
            },
            { onConflict: "platform_account_id,snapshot_date" }
          );
        if (error) console.error(`[follower-snapshots] Could not save the ${acct.provider} snapshot:`, error.message);
        tally(accountCounts, acct.provider, !error);
      } else {
        tally(accountCounts, acct.provider, false);
      }
    }

    // Also snapshot competitors — fetch latest public profile and record a snapshot
    const { data: competitors } = await supabaseAdmin
      .from("competitor_profiles")
      .select("id, platform, handle");

    const today = new Date().toISOString().split("T")[0];

    for (const comp of competitors || []) {
      const profile = await fetchPublicProfile(comp.platform, comp.handle);
      if (profile) {
        // Update current profile stats
        await supabaseAdmin
          .from("competitor_profiles")
          .update({
            display_name: profile.display_name,
            avatar_url: profile.avatar_url,
            follower_count: profile.follower_count,
            following_count: profile.following_count,
            post_count: profile.post_count,
            last_fetched_at: new Date().toISOString(),
          })
          .eq("id", comp.id);

        // Record daily snapshot
        await supabaseAdmin.from("competitor_snapshots").upsert(
          {
            competitor_id: comp.id,
            follower_count: profile.follower_count,
            post_count: profile.post_count,
            snapshot_date: today,
          },
          { onConflict: "competitor_id,snapshot_date" }
        );
      }
      tally(competitorCounts, comp.platform, !!profile);
    }

    return NextResponse.json({
      ok: true,
      accounts: accounts.length,
      competitors: (competitors || []).length,
      accountsByPlatform: accountCounts,
      competitorsByPlatform: competitorCounts,
    });
  } catch (e: any) {
    console.error("[follower-snapshots] Job failed:", e?.message);
    await alertNightlyJob({ job: "follower-snapshots", problem: "It stopped with an error before it finished." });
    return NextResponse.json({ ok: false, error: "Follower snapshot job failed" }, { status: 500 });
  }
}
