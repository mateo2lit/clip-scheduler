// TikTok's creator info for one connected account (nickname, privacy options, interaction settings,
// max video length, whether it can post), asked with a fresh access token. Used by
// /api/tiktok/creator-info (composer and approval page) and by the approval itself, which checks
// the person's TikTok choices against it on the server. Tokens are never returned.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTikTokAccessToken } from "@/lib/tiktok";
import { freshAccountToken } from "@/lib/freshAccountToken";
import { isReconnectError } from "@/lib/postingRules";
import { humanizePostError } from "@/lib/postErrorMessages";
import type { TtCreatorInfo } from "@/lib/tiktokChoices";

/**
 * How TikTok says "this account can't post right now". It has no field for it: the answer is an
 * error code, usually without any of the account's settings.
 * https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
 */
const CANNOT_POST = ["spam_risk_too_many_posts", "spam_risk_user_banned_from_posting", "reached_active_user_cap"];

const UNREADABLE = "Couldn't load this account's TikTok settings";

export type CreatorInfoResult = { ok: true; accountId: string; info: TtCreatorInfo } | { ok: false; status: number; error: string };

function failed(raw: string): CreatorInfoResult {
  console.error("[tiktok/creator-info]", raw.slice(0, 500));
  return { ok: false, status: 502, error: humanizePostError("tiktok", raw) };
}

/**
 * Creator info for the team's TikTok account `accountId` (the first one when absent), narrowed to
 * accounts connected by `userId` when given. The access token is renewed, and saved, when needed.
 * `error` is one plain sentence for the user. Never throws for an answer from TikTok.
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

  // Get fresh access token (saved to the account when it was renewed)
  let accessToken: string;
  try {
    accessToken = await freshAccountToken(supabaseAdmin, acct, getTikTokAccessToken);
  } catch (e: any) {
    console.error("[tiktok/creator-info] token refresh failed:", e?.message);
    return {
      ok: false,
      status: 502,
      error: isReconnectError(e?.message) ? "Your TikTok login has expired. Reconnect TikTok in Settings." : "Couldn't reach TikTok. Please try again.",
    };
  }

  // Query TikTok creator info
  let status: number;
  let text: string;
  try {
    const res = await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
    });
    status = res.status;
    text = await res.text();
  } catch (e: any) {
    return failed(e?.message || "fetch failed");
  }

  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Not JSON: reported below like any other unexpected answer.
  }

  const code: string = data?.error?.code || "";
  const cannotPost = CANNOT_POST.includes(code);
  if (!cannotPost) {
    if (status < 200 || status > 299) return failed(`${UNREADABLE}: ${status} ${text}`);
    if (code && code !== "ok") return failed(`${UNREADABLE}: ${code} ${data.error.message ?? ""}`);
    if (!data?.data) return failed(UNREADABLE);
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
      can_post: !cannotPost,
      ...(cannotPost ? { reason: humanizePostError("tiktok", code) } : {}),
    },
  };
}
