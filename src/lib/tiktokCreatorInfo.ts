// TikTok's creator info for one connected account (nickname, privacy options, interaction settings,
// max video length, whether it can post), fetched with the account's refreshed token. Used by
// /api/tiktok/creator-info (composer and approval page) and by the approval itself, which checks
// the person's TikTok choices against it on the server. Tokens are never returned.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTikTokAccessToken } from "@/lib/tiktok";
import type { TtCreatorInfo } from "@/lib/tiktokChoices";

export type CreatorInfoResult = { ok: true; accountId: string; info: TtCreatorInfo } | { ok: false; status: number; error: string };

/**
 * Creator info for the team's TikTok account `accountId` (the first one when absent), narrowed to
 * accounts connected by `userId` when given. Refreshes and stores the account's tokens first.
 * A failed token refresh throws.
 */
export async function fetchTikTokCreatorInfo(scope: { teamId: string; accountId?: string | null; userId?: string | null }): Promise<CreatorInfoResult> {
  // Multiple accounts per team are allowed, so take one row rather than .maybeSingle().
  let query = supabaseAdmin
    .from("platform_accounts")
    .select("id, user_id, access_token, refresh_token, expiry")
    .eq("team_id", scope.teamId)
    .eq("provider", "tiktok");
  if (scope.accountId) query = query.eq("id", scope.accountId);
  if (scope.userId) query = query.eq("user_id", scope.userId);

  const { data: rows, error: acctErr } = await query.limit(1);
  const acct = rows?.[0];
  if (acctErr || !acct) return { ok: false, status: 404, error: "TikTok account not connected" };
  if (!acct.refresh_token) return { ok: false, status: 400, error: "TikTok account missing refresh token. Please reconnect." };

  // Get a fresh access token and store the refreshed pair.
  const tokens = await getTikTokAccessToken({
    refreshToken: acct.refresh_token,
    accessToken: acct.access_token,
    expiresAt: acct.expiry,
  });
  await supabaseAdmin
    .from("platform_accounts")
    .update({
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expiry: tokens.expiresAt.toISOString(),
    })
    .eq("id", acct.id);

  const res = await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
  });
  if (!res.ok) {
    const text = await res.text();
    return { ok: false, status: 502, error: `TikTok creator info failed: ${res.status} ${text}` };
  }
  const data = await res.json();
  if (data.error?.code && data.error.code !== "ok") {
    return { ok: false, status: 502, error: `TikTok error: ${data.error.code} - ${data.error.message}` };
  }

  const info = data.data || {};
  return {
    ok: true,
    accountId: acct.id,
    info: {
      nickname: info.creator_nickname || null,
      privacy_level_options: info.privacy_level_options || [],
      comment_disabled: info.comment_disabled ?? false,
      duet_disabled: info.duet_disabled ?? false,
      stitch_disabled: info.stitch_disabled ?? false,
      max_video_post_duration_sec: info.max_video_post_duration_sec ?? 0,
      can_post: info.can_post ?? true,
    },
  };
}
