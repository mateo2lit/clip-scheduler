// src/app/api/platform-accounts/route.ts
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext, requireOwnerOrAdmin } from "@/lib/teamAuth";
import { revokeAccounts } from "@/lib/platformRevoke";
import { ACCOUNT_REMOVED_MESSAGE, accountRemovedWhileProcessing, mayBeLive, retryMode } from "@/lib/postingRules";
import { needsReconnect } from "@/lib/needsReconnect";
import { inConnectionOrder } from "@/lib/pinterestBoards";

function jsonError(message: string, status = 400) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId, userId } = result.ctx;

    // Without the tokens, so an account whose saved login can't be opened still shows here and can be
    // reconnected or disconnected. No migration in this repo creates created_at, so it may be missing.
    const columns = "id, provider, user_id, page_id, updated_at, expiry, profile_name, avatar_url, label, last_reconnect_email_at";
    const read = (list: string) => supabaseAdmin.from("platform_accounts").select(list).eq("team_id", teamId);
    let { data, error: dbError } = await read(`${columns}, created_at`);
    if (dbError?.code === "42703") ({ data, error: dbError } = await read(columns));

    if (dbError) return jsonError(dbError.message, 500);

    // Return stable avatar URLs:
    // - Facebook: stable public Graph API picture URL (no signed tokens)
    // - Instagram/TikTok/LinkedIn/Bluesky: live endpoint that re-fetches with credentials server-side
    const now = Date.now();
    // The same order the Pinterest boards route uses, so both mean the same "first account".
    const accounts = inConnectionOrder((data ?? []) as any[]).map((row: any) => {
      const page_id = row.page_id;
      // Only these fields leave the server: the row also holds the access tokens.
      const acct = {
        id: row.id, provider: row.provider, created_at: row.created_at, updated_at: row.updated_at, expiry: row.expiry,
        profile_name: row.profile_name, avatar_url: row.avatar_url, label: row.label,
        needs_reconnect: needsReconnect(row, now),
        // The signed-in user connected it (only they approve its posts). user_id itself is never returned.
        own: row.user_id === userId,
      };
      if (acct.provider === "facebook" && page_id) {
        return { ...acct, avatar_url: `https://graph.facebook.com/${page_id}/picture?type=large` };
      }
      if (["instagram", "tiktok", "linkedin", "bluesky"].includes(acct.provider) && acct.id) {
        return { ...acct, avatar_url: `/api/avatar-live?id=${acct.id}` };
      }
      return acct;
    });

    return NextResponse.json({ ok: true, data: accounts });
  } catch (e: any) {
    console.error("GET /api/platform-accounts failed:", e?.message ?? e);
    return jsonError(e?.message ?? "Server error", 500);
  }
}

/**
 * Failed posts whose video YouTube already holds: that id is what stops Retry from sending the video
 * a second time (postingRules.ts), and it may not stay. So the id goes in the same write as an error
 * that makes every retry ask the person first. Returns a database error's message, or null.
 */
async function dropHeldYouTubeUploads(teamId: string, accountIds: string[]): Promise<string | null> {
  const PAGE = 500;
  for (let after = ""; ; ) {
    let q = supabaseAdmin
      .from("scheduled_posts")
      .select("id, provider, ig_container_id, last_error")
      .eq("team_id", teamId)
      .in("platform_account_id", accountIds)
      .eq("status", "failed")
      .not("ig_container_id", "is", null);
    if (after) q = q.gt("id", after);
    const { data, error } = await q.order("id", { ascending: true }).limit(PAGE);
    if (error) return error.message;
    const rows = data ?? [];
    // Not those YouTube refused (sending again is right), nor those that already say to look first.
    const held = rows.filter((p) => retryMode(p) === "recheck" && !mayBeLive(p.last_error)).map((p) => p.id as string);
    for (let i = 0; i < held.length; i += 100) {
      const { error: writeError } = await supabaseAdmin
        .from("scheduled_posts")
        .update({ last_error: accountRemovedWhileProcessing("youtube"), platform_post_id: null, ig_container_id: null })
        .in("id", held.slice(i, i + 100))
        .eq("status", "failed");
      if (writeError) return writeError.message;
    }
    if (rows.length < PAGE) return null;
    after = rows[rows.length - 1].id as string;
  }
}

export async function DELETE(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId, role } = result.ctx;

    // Only owners and admins can disconnect platforms
    const ownerCheck = requireOwnerOrAdmin(role);
    if (ownerCheck) return ownerCheck;

    const url = new URL(req.url);
    const accountId = url.searchParams.get("id");
    const provider = url.searchParams.get("provider"); // legacy fallback

    if (!accountId && !provider) {
      return jsonError("Missing id or provider query parameter", 400);
    }

    let tokenQuery = supabaseAdmin
      .from("platform_accounts")
      .select("id, provider, team_id, user_id, platform_user_id, refresh_token, access_token, expiry")
      .eq("team_id", teamId);
    tokenQuery = accountId ? tokenQuery.eq("id", accountId) : tokenQuery.eq("provider", provider!.toLowerCase());
    const { data: disconnecting, error: lookupError } = await tokenQuery;
    if (lookupError && !accountId) return jsonError(lookupError.message, 500);
    const accountIds: string[] = accountId ? [accountId] : (disconnecting ?? []).map((a) => a.id);

    // Posts still to go out through these accounts would be left without one. Say how many, and
    // only go on when the request confirms it.
    if (accountIds.length > 0) {
      const { count, error: countError } = await supabaseAdmin
        .from("scheduled_posts")
        .select("id", { count: "exact", head: true })
        .eq("team_id", teamId)
        .in("platform_account_id", accountIds)
        .in("status", ["scheduled", "pending_approval", "posting", "ig_processing"]);
      if (countError) return jsonError(countError.message, 500);

      if (count && url.searchParams.get("confirm") !== "1") {
        const posts = count === 1 ? "1 post that hasn't" : `${count} posts that haven't`;
        return NextResponse.json({
          ok: false,
          needs_confirm: true,
          scheduled_count: count,
          error: `This account has ${posts} gone out yet. Disconnecting it stops them.`,
        }, { status: 409 });
      }

      // Before the account goes: afterwards nothing on the post says which account it was for.
      const { error: holdError } = await supabaseAdmin
        .from("scheduled_posts")
        .update({ status: "failed", last_error: ACCOUNT_REMOVED_MESSAGE })
        .eq("team_id", teamId)
        .in("platform_account_id", accountIds)
        .in("status", ["scheduled", "pending_approval"]);
      if (holdError) return jsonError(holdError.message, 500);
    }

    // YouTube's policy (III.D.2, III.E.4.g): what we got through the person's consent goes when they
    // end it. Tokens, name, picture and follower history go with the account row; the video ids in
    // the post history are cleared here, while the posts still say which account they were for.
    const youtubeIds = (disconnecting ?? []).filter((a) => a.provider === "youtube").map((a) => a.id);
    if (youtubeIds.length > 0) {
      const heldError = await dropHeldYouTubeUploads(teamId, youtubeIds);
      if (heldError) return jsonError(heldError, 500);
      const { error: idsError } = await supabaseAdmin
        .from("scheduled_posts")
        .update({ platform_post_id: null, ig_container_id: null })
        .eq("team_id", teamId)
        .in("platform_account_id", youtubeIds)
        .in("status", ["posted", "failed"]);
      if (idsError) return jsonError(idsError.message, 500);
    }

    // End our access at the platform too (YouTube's policy requires it). Never blocks the disconnect.
    await revokeAccounts(disconnecting ?? []);

    let deleteQuery = supabaseAdmin
      .from("platform_accounts")
      .delete()
      .eq("team_id", teamId);

    if (accountId) {
      deleteQuery = deleteQuery.eq("id", accountId);
    } else {
      // Legacy: provider-based delete (single-account, pre-migration)
      deleteQuery = deleteQuery.eq("provider", provider!.toLowerCase());
    }

    const { error: deleteError } = await deleteQuery;

    if (deleteError) {
      return jsonError(deleteError.message, 500);
    }

    return NextResponse.json({ ok: true, message: `Disconnected ${accountId ?? provider}` });
  } catch (e: any) {
    console.error("DELETE /api/platform-accounts failed:", e?.message ?? e);
    return jsonError(e?.message ?? "Server error", 500);
  }
}

export async function PATCH(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId, role } = result.ctx;

    const ownerCheck = requireOwnerOrAdmin(role);
    if (ownerCheck) return ownerCheck;

    // The person's own name for the account. profile_name is what the platform calls it and is left
    // alone: a label that differs from it is how we know the person typed it (apiV1/accountNames.ts).
    // The body's key is still "profile_name" on a page loaded before this change.
    const body = await req.json().catch(() => ({}));
    const id = body?.id;
    const label = body?.label ?? body?.profile_name;
    if (!id || typeof label !== "string") {
      return jsonError("Missing id or label", 400);
    }

    const { error } = await supabaseAdmin
      .from("platform_accounts")
      .update({ label: label.trim() || null, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("team_id", teamId);

    if (error) return jsonError(error.message, 500);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return jsonError(e?.message ?? "Server error", 500);
  }
}
