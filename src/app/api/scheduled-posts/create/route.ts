import { FREE_X_LINK, freePostRefusal, paidLink, readFreeSlots } from "@/lib/freePosts";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { resolvePlatformSettings } from "@/lib/scheduledPostSettings";
import { ONE_ACCOUNT_PER_POST, isOneAccountPerPost } from "@/lib/accountLimits";
import { blueskyTextProblem } from "@/lib/blueskyCaption";
import {
  CHOOSE_VISIBILITY_MESSAGE,
  isPastTime,
  joinCaption,
  PAST_TIME_MESSAGE,
  platformName,
  textPostBody,
  youtubeTextProblem,
} from "@/lib/postingRules";
import { sameOwner, isOwnStoragePath, FOREIGN_PATH_MESSAGE } from "@/lib/ownership";

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { userId, teamId, role } = result.ctx;

    // Check plan status
    const { data: team, error: teamError } = await supabaseAdmin
      .from("teams")
      .select("*")
      .eq("id", teamId)
      .single();

    // Not knowing the plan is not the same as having none: never answer "Subscribe" for it.
    const planUnknown = (message: string) => {
      console.error("[scheduled-posts/create] plan lookup failed:", message);
      return NextResponse.json({ ok: false, error: "Couldn't check your plan. Please try again." }, { status: 503 });
    };
    if (teamError) return planUnknown(teamError.message);

    const status = team?.plan_status;
    if (status === "past_due") {
      return NextResponse.json({
        error: role === "owner"
          ? "Your last payment failed. Update your card in Settings to keep scheduling."
          : "Your team's last payment failed. Ask the team owner to update the card.",
        code: "past_due",
      }, { status: 403 });
    }
    let free: Awaited<ReturnType<typeof readFreeSlots>>;
    try {
      free = await readFreeSlots(supabaseAdmin, teamId, team);
    } catch (e: any) {
      return planUnknown(e?.message);
    }
    if (!free && status !== "trialing" && status !== "active") {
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
      publish_now,
      status: requestedStatus,
      thumbnail_path,
      group_id,
    } = body;
    // Per-platform *_settings are read straight off `body` by
    // resolvePlatformSettings below, so they are deliberately not destructured here.

    const isDraft = requestedStatus === "draft";
    // "Post now" uses the server's clock: the browser's can be minutes off.
    const publishNow = publish_now === true && !isDraft;
    const scheduled_for = publishNow ? new Date().toISOString() : body.scheduled_for;
    const normalizedProvider = String(provider || "youtube").toLowerCase();
    const isTextPost = post_type === "text";
    const TEXT_POST_PLATFORMS = new Set(["linkedin", "facebook", "bluesky", "x"]);

    // A clip batch can lose its response after the insert. Reusing the delivery's
    // primary key makes a second submission atomic, including simultaneous retries.
    const deliveryId = body.clip_request_id;
    if (deliveryId !== undefined) {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (typeof deliveryId !== "string" || !uuid.test(deliveryId) ||
          typeof group_id !== "string" || !uuid.test(group_id) || !platform_account_id ||
          isTextPost || isDraft || publishNow || thumbnail_path || resolvePlatformSettings(normalizedProvider, body)) {
        return NextResponse.json({error:"Invalid clip delivery."}, {status:400});
      }
    }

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

    if (!isDraft && isPastTime(scheduled_for)) {
      return NextResponse.json({ ok: false, error: PAST_TIME_MESSAGE, code: "past_time" }, { status: 400 });
    }

    // Text the platform is sure to refuse at posting time is refused now, while it can be fixed.
    if (!isDraft) {
      const settings = body[`${normalizedProvider}_settings`] ?? {};
      let problem: string | null = null;
      if (normalizedProvider === "bluesky") {
        problem = blueskyTextProblem(
          isTextPost ? textPostBody(text_post_content) : settings.description_override || joinCaption(title, description)
        );
      } else if (normalizedProvider === "youtube") {
        problem = youtubeTextProblem(title, description);
      }
      if (problem) return NextResponse.json({ ok: false, error: problem, code: "text_not_allowed" }, { status: 400 });
    }

    // The upload page sends an empty value while nobody has chosen who can see the YouTube video.
    // Callers that send none at all still get a private video, as before.
    if (!isDraft && !isTextPost && normalizedProvider === "youtube" && privacy_status === "") {
      return NextResponse.json({ ok: false, error: CHOOSE_VISIBILITY_MESSAGE, code: "choose_visibility" }, { status: 400 });
    }

    // Everything the post links to must belong to the caller's team (or, for legacy rows
    // without a team, to the caller). Accounts are team-shared on the website.
    const owner = { team_id: teamId, user_id: userId };

    // A failed lookup is reported as an error, not as a row that isn't the team's.
    const lookupFailed = (what: string, message: string) => {
      console.error(`[scheduled-posts/create] ${what} lookup failed:`, message);
      return NextResponse.json({ ok: false, error: "Something went wrong. Please try again." }, { status: 500 });
    };

    const fileRemoved = () => NextResponse.json(
      { ok: false, error: "This video was removed from storage. Upload it again to post it.", code: "file_removed" },
      { status: 410 }
    );

    if (upload_id) {
      const { data: upload, error: uploadError } = await supabaseAdmin
        .from("uploads")
        .select("id, team_id, user_id, storage_deleted")
        .eq("id", upload_id)
        .maybeSingle();
      if (uploadError) return lookupFailed("upload", uploadError.message);
      if (!upload || !sameOwner(owner, upload)) {
        return NextResponse.json({ ok: false, error: "That video isn't in your team." }, { status: 403 });
      }
      if (upload.storage_deleted === true) return fileRemoved();
    }

    let accountId: string | null = platform_account_id || null;
    if (platform_account_id) {
      const { data: account, error: accountError } = await supabaseAdmin
        .from("platform_accounts")
        .select("id, team_id, user_id, provider, refresh_token")
        .eq("id", platform_account_id)
        .maybeSingle();
      if (accountError) return lookupFailed("account", accountError.message);
      if (!account || !sameOwner(owner, account)) {
        return NextResponse.json({ ok: false, error: "That account isn't connected to your team." }, { status: 403 });
      }
      if (account.provider && account.provider !== normalizedProvider) {
        return NextResponse.json({ ok: false, error: `That isn't a ${platformName(normalizedProvider)} account.` }, { status: 400 });
      }
      // The same rule the worker applies when it publishes.
      const needsRefreshToken = !(isTextPost && normalizedProvider === "bluesky");
      if (!isDraft && needsRefreshToken && account.refresh_token === null) {
        return NextResponse.json({
          ok: false,
          error: `This ${platformName(normalizedProvider)} account needs to be reconnected in Settings before you can schedule to it.`,
          code: "account_not_connected",
        }, { status: 400 });
      }
    } else if (!isDraft) {
      // The post must say which account it goes to: the worker never picks one for it. With exactly
      // one account connected there is nothing to choose, so that one is saved on the post.
      const { data: accounts, error: accountsError } = await supabaseAdmin
        .from("platform_accounts")
        .select("id, team_id, user_id")
        .eq("team_id", teamId)
        .eq("provider", normalizedProvider)
        .limit(2);
      if (accountsError) return lookupFailed("account", accountsError.message);
      const name = platformName(normalizedProvider);
      if (!accounts || accounts.length === 0) {
        return NextResponse.json({
          ok: false,
          error: `${name} isn't connected. Connect it in Settings, then schedule this post again.`,
          code: "account_not_connected",
        }, { status: 400 });
      }
      if (accounts.length > 1) {
        return NextResponse.json({ ok: false, error: `Choose which ${name} account to post to.`, code: "choose_account" }, { status: 400 });
      }
      accountId = accounts[0].id;
    }

    if (thumbnail_path && !isOwnStoragePath(thumbnail_path, { teamId, userId })) {
      return NextResponse.json({ ok: false, error: FOREIGN_PATH_MESSAGE }, { status: 403 });
    }

    const replay = async () => {
      const {data: existing, error} = await supabaseAdmin.from("scheduled_posts")
        .select("id, scheduled_for, title, description, privacy_status, status")
        .eq("id", deliveryId).eq("team_id", teamId).eq("user_id", userId)
        .eq("provider", normalizedProvider).eq("group_id", group_id)
        .eq("upload_id", upload_id).eq("platform_account_id", accountId).maybeSingle();
      if (error) return lookupFailed("clip delivery", error.message);
      if (!existing || existing.status !== "scheduled" ||
          existing.title !== title || existing.description !== (description ?? "") ||
          existing.privacy_status !== (privacy_status ?? "private") ||
          Date.parse(existing.scheduled_for) !== Date.parse(scheduled_for)) {
        return NextResponse.json({error:"This delivery changed. Check Scheduled before trying again."}, {status:409});
      }
      return NextResponse.json({scheduledPost:{id:existing.id}, replayed:true});
    };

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
        if (deliveryId && siblings[0].id === deliveryId) return await replay();
        return NextResponse.json({ error: ONE_ACCOUNT_PER_POST[normalizedProvider] }, { status: 409 });
      }
    }

    // Insert scheduled post via admin client (bypass RLS)
    const insertRow: any = {
      ...(deliveryId ? {id:deliveryId} : {}),
      user_id: userId,
      team_id: teamId,
      upload_id: upload_id || null,
      provider: normalizedProvider,
      platform_account_id: accountId,
      // Only YouTube requires a title. Elsewhere a placeholder would end up in the public caption.
      title: title ?? (normalizedProvider === "youtube" ? "Untitled Clip" : ""),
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

    if (free && paidLink(insertRow)) {
      return NextResponse.json({ ok: false, error: FREE_X_LINK }, { status: 403 });
    }
    const { data, error } = await supabaseAdmin
      .from("scheduled_posts")
      .insert([insertRow])
      .select()
      .single();

    if (error) {
      if (deliveryId && error.code === "23505") return await replay();
      // Earlier previews used the unique constraint directly for repeat destinations.
      const refusal = freePostRefusal(free && error.code === "23505" ? "free_post_duplicate" : error.message);
      if (refusal) return NextResponse.json({ ok: false, error: refusal.error }, { status: refusal.status });
      if (deliveryId) return NextResponse.json({error:"Could not save this post. Try again."}, {status:503});
      console.error("scheduled_posts insert error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // The video may have been deleted since it was checked above. Deleting marks the upload and then
    // looks for posts, so with this second look one of the two always sees the other. When it can't be
    // read, the post stays: most likely nothing happened to the video.
    if (upload_id) {
      const { data: after, error: afterError } = await supabaseAdmin
        .from("uploads")
        .select("storage_deleted")
        .eq("id", upload_id)
        .maybeSingle();
      if (afterError) console.error("[scheduled-posts/create] second upload lookup failed:", afterError.message);
      if (after?.storage_deleted === true) {
        const { error: removeError } = await supabaseAdmin.from("scheduled_posts").delete().eq("id", data.id).eq("team_id", teamId);
        if (removeError) console.error("[scheduled-posts/create] could not remove a post without a video:", removeError.message);
        return fileRemoved();
      }
    }

    return NextResponse.json({ scheduledPost: data });
  } catch (err: any) {
    console.error("API create scheduled_posts failed:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
