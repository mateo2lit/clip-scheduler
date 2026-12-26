import { NextResponse } from "next/server";
import { getTeamContext } from "@/lib/teamAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTikTokAccessToken } from "@/lib/tiktok";
import { freshAccountToken } from "@/lib/freshAccountToken";
import { isReconnectError } from "@/lib/postingRules";
import { humanizePostError } from "@/lib/postErrorMessages";

/**
 * How TikTok says "this account can't post right now". It has no field for it: the answer is an
 * error code, usually without any of the account's settings.
 * https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
 */
const CANNOT_POST = ["spam_risk_too_many_posts", "spam_risk_user_banned_from_posting", "reached_active_user_cap"];

const UNREADABLE = "Couldn't load this account's TikTok settings";

function failed(raw: string) {
  console.error("[tiktok/creator-info]", raw.slice(0, 500));
  return NextResponse.json({ ok: false, error: humanizePostError("tiktok", raw) }, { status: 502 });
}

export async function GET(req: Request) {
  const auth = await getTeamContext(req);
  if (!auth.ok) return auth.error;

  const { teamId } = auth.ctx;
  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId");

  // Look up TikTok platform account for this team.
  // When accountId is provided, scope the lookup to that specific account (still team-scoped for safety).
  // Otherwise, pick the first matching TikTok row — multiple accounts per team are allowed,
  // so .maybeSingle() would incorrectly error in that case.
  let query = supabaseAdmin
    .from("platform_accounts")
    .select("id, user_id, access_token, refresh_token, expiry")
    .eq("team_id", teamId)
    .eq("provider", "tiktok");

  if (accountId) query = query.eq("id", accountId);

  const { data: rows, error: acctErr } = await query.limit(1);
  const acct = rows?.[0];

  if (acctErr || !acct) {
    return NextResponse.json(
      { ok: false, error: "TikTok account not connected" },
      { status: 404 }
    );
  }

  if (!acct.refresh_token) {
    return NextResponse.json(
      { ok: false, error: "TikTok account missing refresh token. Please reconnect." },
      { status: 400 }
    );
  }

  // Get fresh access token (saved to the account when it was renewed)
  let accessToken: string;
  try {
    accessToken = await freshAccountToken(supabaseAdmin, acct, getTikTokAccessToken);
  } catch (e: any) {
    console.error("[tiktok/creator-info] token refresh failed:", e?.message);
    return NextResponse.json(
      { ok: false, error: isReconnectError(e?.message) ? "Your TikTok login has expired. Reconnect TikTok in Settings." : "Couldn't reach TikTok. Please try again." },
      { status: 502 }
    );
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

  return NextResponse.json({
    ok: true,
    account_id: acct.id,
    creator_info: {
      nickname: info.creator_nickname || null,
      privacy_level_options: info.privacy_level_options || [],
      comment_disabled: info.comment_disabled ?? false,
      duet_disabled: info.duet_disabled ?? false,
      stitch_disabled: info.stitch_disabled ?? false,
      max_video_post_duration_sec: info.max_video_post_duration_sec ?? 0,
      can_post: !cannotPost,
      ...(cannotPost ? { reason: humanizePostError("tiktok", code) } : {}),
    },
  });
}
