import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { resolvePlatformSettings } from "@/lib/scheduledPostSettings";
import { ONE_ACCOUNT_PER_POST, isOneAccountPerPost } from "@/lib/accountLimits";
import { sameOwner, isOwnStoragePath, FOREIGN_PATH_MESSAGE } from "@/lib/ownership";

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { userId, teamId } = result.ctx;

    // Check plan status
    const { data: team } = await supabaseAdmin
      .from("teams")
      .select("plan_status")
      .eq("id", teamId)
      .single();

    const status = team?.plan_status;
    if (status !== "trialing" && status !== "active") {
      return NextResponse.json(
        { error: "Subscribe to schedule posts" },
        { status: 403 }
      );
    }

    // Parse body
    const body = await req.json();

    const {
      upload_id,
      post_type,
      text_post_content,
      provider,
      platform_account_id,
      title,
      description,
      privacy_status,
      scheduled_for,
      status: requestedStatus,
      thumbnail_path,
      group_id,
    } = body;
    // Per-platform *_settings are read straight off `body` by
    // resolvePlatformSettings below, so they are deliberately not destructured here.

    const isDraft = requestedStatus === "draft";
    const normalizedProvider = String(provider || "youtube").toLowerCase();
    const isTextPost = post_type === "text";
    const TEXT_POST_PLATFORMS = new Set(["linkedin", "facebook", "bluesky", "x"]);

    if (isTextPost) {
      if (!TEXT_POST_PLATFORMS.has(normalizedProvider)) {
        return NextResponse.json(
          { error: `${normalizedProvider} does not support text-only posts` },
          { status: 400 }
        );
      }
      if (!text_post_content?.body) {
        return NextResponse.json(
          { error: "Text post body is required" },
          { status: 400 }
        );
      }
      if (!isDraft && !scheduled_for) {
        return NextResponse.json(
          { error: "Missing required field: scheduled_for" },
          { status: 400 }
        );
      }
    } else {
      if (!upload_id || (!isDraft && !scheduled_for)) {
        return NextResponse.json(
          { error: "Missing required fields: upload_id, scheduled_for" },
          { status: 400 }
        );
      }
    }

    if (
      scheduled_for !== null && scheduled_for !== undefined && scheduled_for !== "" &&
      (typeof scheduled_for !== "string" || Number.isNaN(Date.parse(scheduled_for)))
    ) {
      return NextResponse.json({ ok: false, error: "scheduled_for isn't a valid date." }, { status: 400 });
    }

    // Everything the post links to must belong to the caller's team (or, for legacy rows
    // without a team, to the caller). Accounts are team-shared on the website.
    const owner = { team_id: teamId, user_id: userId };

    // A failed lookup is reported as an error, not as a row that isn't the team's.
    const lookupFailed = (what: string, message: string) => {
      console.error(`[scheduled-posts/create] ${what} lookup failed:`, message);
      return NextResponse.json({ ok: false, error: "Something went wrong. Please try again." }, { status: 500 });
    };

    if (upload_id) {
      const { data: upload, error: uploadError } = await supabaseAdmin
        .from("uploads")
        .select("id, team_id, user_id")
        .eq("id", upload_id)
        .maybeSingle();
      if (uploadError) return lookupFailed("upload", uploadError.message);
      if (!upload || !sameOwner(owner, upload)) {
        return NextResponse.json({ ok: false, error: "That video isn't in your team." }, { status: 403 });
      }
    }

    if (platform_account_id) {
      const { data: account, error: accountError } = await supabaseAdmin
        .from("platform_accounts")
        .select("id, team_id, user_id")
        .eq("id", platform_account_id)
        .maybeSingle();
      if (accountError) return lookupFailed("account", accountError.message);
      if (!account || !sameOwner(owner, account)) {
        return NextResponse.json({ ok: false, error: "That account isn't connected to your team." }, { status: 403 });
      }
    }

    if (thumbnail_path && !isOwnStoragePath(thumbnail_path, { teamId, userId })) {
      return NextResponse.json({ ok: false, error: FOREIGN_PATH_MESSAGE }, { status: 403 });
    }

    // The uploads page creates one row per account, all sharing a group_id. On X a
    // second row in the same group would be the same post on another account, which
    // X's policy forbids (see accountLimits.ts), so the second one is refused.
    if (isOneAccountPerPost(normalizedProvider) && group_id) {
      const { data: siblings, error: siblingError } = await supabaseAdmin
        .from("scheduled_posts")
        .select("id")
        .eq("team_id", teamId)
        .eq("group_id", group_id)
        .eq("provider", normalizedProvider)
        .limit(1);

      if (siblingError) {
        console.error("scheduled_posts sibling check error:", siblingError);
        return NextResponse.json({ error: siblingError.message }, { status: 500 });
      }
      if (siblings && siblings.length > 0) {
        return NextResponse.json({ error: ONE_ACCOUNT_PER_POST[normalizedProvider] }, { status: 409 });
      }
    }

    // Insert scheduled post via admin client (bypass RLS)
    const insertRow: any = {
      user_id: userId,
      team_id: teamId,
      upload_id: upload_id || null,
      provider: normalizedProvider,
      platform_account_id: platform_account_id || null,
      // TikTok has no separate title field — its caption comes from title+description.
      // If we default to "Untitled Clip" here, the worker will prepend it to the caption.
      title: title ?? (isTextPost || normalizedProvider === "tiktok" ? "" : "Untitled Clip"),
      description: description ?? "",
      privacy_status: privacy_status ?? "private",
      scheduled_for: scheduled_for || null,
      status: isDraft ? "draft" : "scheduled",
      group_id: group_id || undefined,
    };

    // Only include text post columns when creating a text post (columns may not exist if migration hasn't run)
    if (isTextPost) {
      insertRow.post_type = "text";
      if (text_post_content) {
        insertRow.text_post_content = text_post_content;
      }
    }

    if (thumbnail_path) {
      insertRow.thumbnail_path = thumbnail_path;
    }

    // Persist this provider's settings blob. Driven by a shared map rather than a
    // block per platform, because the hand-rolled version drifted: the worker read
    // eight settings types while this route only saved five, silently dropping
    // Pinterest (which fails the post outright — board_id is required), Bluesky and X.
    const platformSettings = resolvePlatformSettings(normalizedProvider, body);
    if (platformSettings) {
      insertRow[platformSettings.column] = platformSettings.value;
    }

    const { data, error } = await supabaseAdmin
      .from("scheduled_posts")
      .insert([insertRow])
      .select()
      .single();

    if (error) {
      console.error("scheduled_posts insert error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ scheduledPost: data });
  } catch (err: any) {
    console.error("API create scheduled_posts failed:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
