/**
 * Translate raw platform API errors stored in scheduled_posts.last_error
 * into short, action-oriented messages safe to show in the UI.
 *
 * Keep both inputs and outputs short — the UI truncates to one line.
 * The raw error is still stored in the DB and shown on hover.
 */

const PROVIDER_LABELS: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  bluesky: "Bluesky",
  x: "X",
  pinterest: "Pinterest",
};

function label(provider: string | null | undefined): string {
  if (!provider) return "Platform";
  return PROVIDER_LABELS[provider.toLowerCase()] || provider;
}

/**
 * Messages ClipDash writes itself (postingRules.ts, renderGate.ts, ownership.ts and the worker).
 * They are already plain, and cutting them could drop the part that matters, such as "check the
 * platform before retrying", so they are shown whole.
 */
const OWN_MESSAGES =
  /^(this post may have been published|the upload stopped before it finished|your plan ended|the account for this post was disconnected|the account was disconnected before|still processing at |couldn't confirm this with |couldn't load this post's |reconnect \S+, then retry to check|captions couldn't be added|this post's video belongs to|that account isn't|this post's account|youtube's daily upload limit was reached|a brief connection problem)/i;

/** TikTok's error codes and fail reasons, the first match wins (some contain a shorter one). */
const TIKTOK_REASONS: Array<[string, string]> = [
  ["spam_risk_too_many_posts", "TikTok's daily posting limit for this account was reached — retry tomorrow"],
  ["spam_risk_user_banned_from_posting", "TikTok has blocked this account from posting — check the TikTok app"],
  ["reached_active_user_cap", "TikTok's daily limit for posts from ClipDash was reached — retry tomorrow"],
  ["unaudited_client_can_only_post_to_private_accounts", "TikTok only accepts this post on a private account"],
  ["privacy_level_option_mismatch", "This TikTok account doesn't allow the chosen privacy setting — schedule it again with another one"],
  ["url_ownership_unverified", "TikTok can't load videos from ClipDash because of a setup problem on our side — contact support"],
  ["duration_check", "TikTok rejected the video length"],
  ["file_format_check", "TikTok doesn't accept this video format — use an MP4 file"],
  ["frame_rate_check", "TikTok doesn't accept this frame rate — use 23 to 60 frames per second"],
  ["picture_size_check", "TikTok doesn't accept this video's width or height"],
  ["auth_removed", "TikTok disconnected — reconnect in Settings"],
  ["publish_cancelled", "The post was cancelled on TikTok"],
  ["video_pull_failed", "TikTok couldn't fetch the video — try again"],
  ["spam_risk", "TikTok flagged the post as spam"],
  ["spam risk", "TikTok flagged the post as spam"],
];

/** YouTube's failureReason, rejectionReason and processingFailureReason values. */
const YOUTUBE_REASONS: Array<[string, string]> = [
  ["length", "YouTube rejected the video: it's too long for this channel — verify the channel on YouTube to post longer videos"],
  ["duplicate", "YouTube rejected the video as a duplicate of one already on the channel"],
  ["codec", "YouTube can't read this video's format — export it as an MP4 (H.264) and upload it again"],
  ["conversion", "YouTube couldn't convert the video — export it as an MP4 (H.264) and upload it again"],
  ["transcodefailed", "YouTube couldn't convert the video — export it as an MP4 (H.264) and upload it again"],
  ["invalidfile", "YouTube couldn't read the video file — export it again and re-upload it"],
  ["emptyfile", "YouTube received an empty file — upload the video again"],
  ["toosmall", "YouTube rejected the video: the file is too small"],
  ["claim", "YouTube rejected the video because of a copyright claim"],
  ["copyright", "YouTube rejected the video because of a copyright claim"],
  ["trademark", "YouTube rejected the video because of a trademark claim"],
  ["inappropriate", "YouTube rejected the video as inappropriate"],
  ["legal", "YouTube rejected the video for legal reasons"],
  ["termsofuse", "YouTube rejected the video for breaking its terms of use"],
  ["deleted", "The video was deleted from YouTube before it was ready"],
  ["uploaderaccountclosed", "YouTube says this channel's account is closed"],
  ["uploaderaccountsuspended", "YouTube says this channel is suspended"],
];

export function humanizePostError(
  provider: string | null | undefined,
  raw: string | null | undefined
): string {
  if (!raw) return "Failed";
  if (OWN_MESSAGES.test(raw)) return raw.replace(/\bClip\s+Dash\b/g, "ClipDash");
  const r = raw.toLowerCase();
  const name = label(provider);

  // ── Clip Dash's own errors ─────────────────────────────────────────────────
  // The worker's "Upload row not found for upload_id=<id>": the video was deleted.
  if (r.includes("upload row not found")) {
    return "The video for this post is no longer available — upload it again";
  }

  // ── Auth / token errors ────────────────────────────────────────────────────
  if (
    r.includes("session has been revoked") ||
    r.includes("token has been revoked") ||
    r.includes("tokenrevoked")
  ) {
    return `${name} disconnected — reconnect in Settings`;
  }
  // Facebook sends this as code 190 too, but the login is fine: the Page was unticked on
  // Facebook's "choose Pages" screen, usually by connecting the same Facebook profile
  // again (from another ClipDash account) with a different set of Pages. Facebook keeps
  // one Page list per person per app, so the newest connection replaces it.
  if (r.includes("before impersonating")) {
    return `${name} can't post to this Page — reconnect and keep the Page selected`;
  }
  if (
    r.includes("expired_access_token") ||
    r.includes("session has expired") ||
    r.includes("token has expired") ||
    // Meta reports every error as type OAuthException; only code 190 is a bad login.
    // Treating the others (e.g. code 10, a feature the account can't use) as an expired
    // login sent people into a reconnect loop that could never fix anything.
    (r.includes("oauthexception") && (/"code":\s*190\b/.test(r) || r.includes("validating access token")))
  ) {
    return `${name} login expired — reconnect in Settings`;
  }
  if (r.includes("invalid_grant") || r.includes("invalid_token")) {
    return `${name} authentication invalid — reconnect in Settings`;
  }
  if (
    r.includes("not connected") ||
    r.includes("no platform account") ||
    r.includes("account not found")
  ) {
    return `${name} not connected — connect in Settings`;
  }

  // X says this with a 402 or a 429, but it is our allowance, not the customer's pace.
  if (provider === "x" && (/\bfailed: 402\b/.test(r) || /credits.?depleted|spend.?cap.?reached|usage.?cap/.test(r))) {
    return "Posting to X is unavailable on our side right now — retry later";
  }

  // ── Rate limits ────────────────────────────────────────────────────────────
  if (r.includes("rate limit") || /\b429\b/.test(r) || r.includes("too many requests")) {
    return `${name} rate limit hit — try again later`;
  }

  // ── Provider-specific media errors ────────────────────────────────────────
  if (provider === "bluesky") {
    if (
      r.includes("invalidmimetype") ||
      (r.includes("video/mp4") && r.includes("video/quicktime")) ||
      r.includes("expected \"video/mp4\"")
    ) {
      return "Video format not accepted by Bluesky — try a true MP4 file";
    }
    if (r.includes("unconfirmed_email")) {
      return "Bluesky needs a verified email before it takes videos — verify it in Bluesky, then retry";
    }
    if (r.includes("blob") && r.includes("size")) {
      return "Video too large for Bluesky (300 MB / 10 min max)";
    }
  }
  if (provider === "instagram") {
    // Trial reels need a public professional account above a follower minimum.
    if (r.includes("trial reel") || r.includes("2207081")) {
      return "This Instagram account can't post trial reels yet (needs more followers) — post it as a normal reel";
    }
    if (r.includes("media processing failed")) {
      return "Instagram couldn't process the video — check format/length";
    }
    if (r.includes("aspect ratio")) {
      return "Instagram rejected the aspect ratio";
    }
    if (r.includes("duration")) {
      return "Instagram rejected the video length";
    }
  }
  if (provider === "youtube") {
    if (r.includes("quotaexceeded")) {
      return "YouTube daily upload quota exceeded";
    }
    if (r.includes("uploadlimitexceeded")) {
      return "YouTube upload limit reached";
    }
    const rejection = /^youtube processing failed: (\w+)/.exec(r)?.[1];
    const known = YOUTUBE_REASONS.find(([reason]) => reason === rejection);
    if (known) return known[1];
  }
  if (provider === "tiktok") {
    const known = TIKTOK_REASONS.find(([reason]) => r.includes(reason));
    if (known) return known[1];
  }
  if (provider === "x") {
    if (r.includes("duplicate content")) return "X refused this as a repeat of a recent post";
    if (/video longer than|duration.*too long/.test(r)) return "This video is longer than this X account can post";
    if (r.includes("suspended")) return "X says this account is suspended — check x.com";
    if (r.startsWith("x couldn't process the video")) return "X couldn't process the video — check its format and length";
  }
  if (provider === "facebook") {
    if (r.includes("page access token") || r.includes("page_id")) {
      return "Facebook page permission issue — reconnect";
    }
  }
  if (provider === "linkedin") {
    if (r.includes("restricted_member") || r.includes("member is restricted")) {
      return "LinkedIn restricted your account — check linkedin.com for verification prompts";
    }
    if (r.includes("video init failed")) {
      return "LinkedIn rejected the video upload";
    }
  }

  if (provider === "pinterest") {
    // Pinterest apps start on Trial access, which cannot create pins against the
    // production API at all. This is an app-approval state, not an account
    // permission — the fix is applying for Standard access in the developer
    // portal, so the generic 403 "permission denied" points users at entirely the
    // wrong thing (their board, their account, reconnecting).
    if (r.includes("trial access") || /\bcode":\s*29\b/.test(r)) {
      return "Pinterest app needs Standard access — apply in the developer portal";
    }
  }

  // ── Meta's own explanation ────────────────────────────────────────────────
  // Instagram and Facebook often include a message written for the end user
  // (error_user_msg). It is more accurate than anything inferred from the code.
  const metaUserMsg = raw.match(/"error_user_msg"\s*:\s*"((?:[^"\\]|\\.)+)"/)?.[1]?.replace(/\\(.)/g, "$1").trim();
  if (metaUserMsg) {
    const text = `${name}: ${metaUserMsg}`;
    return text.length > 120 ? text.slice(0, 117) + "…" : text;
  }

  // ── Missing OAuth scope ───────────────────────────────────────────────────
  // Platforms return this as a 401, so it must be handled before the generic
  // status-code mapping below. Reporting it as "authentication failed" sends
  // users into a reconnect loop that cannot possibly work: the token is valid,
  // the app simply never asked for the permission.
  if (
    r.includes("sufficient permission") ||
    r.includes("insufficient scope") ||
    r.includes("correct set of scopes") ||
    /missing:\s*\[/.test(r)
  ) {
    // Surface the scope name when the platform names it — "grant boards:write"
    // is a far better bug report than "permissions error".
    const missing = raw.match(/missing:\s*\[\s*['"]?([^'"\]]+)/i)?.[1]?.trim();
    return missing
      ? `${name} needs the ${missing} permission — reconnect to grant it`
      : `${name} is missing a required permission — reconnect to grant it`;
  }

  // ── Generic HTTP status codes ─────────────────────────────────────────────
  if (/\b401\b/.test(r)) return `${name} authentication failed — reconnect`;
  if (/\b403\b/.test(r)) return `${name} permission denied`;
  if (/\b404\b/.test(r)) return `${name} resource not found`;
  if (/\b413\b/.test(r)) return `Video too large for ${name}`;
  if (/\b5\d\d\b/.test(r)) return `${name} had a server error — retry the post`;

  // ── Network ───────────────────────────────────────────────────────────────
  if (r.includes("econnrefused") || r.includes("network") || r.includes("fetch failed")) {
    return `Network error reaching ${name}`;
  }

  // ── Fallback: take first sentence/line, strip JSON, cap length ───────────
  const stripped = raw
    .replace(/\{[^}]*\}/g, "") // drop JSON-ish blobs
    .replace(/\s+/g, " ")
    .trim();
  const firstClause = stripped.split(/[:;]/)[0]?.trim() || stripped;
  return firstClause.length > 80 ? firstClause.slice(0, 77) + "…" : firstClause || "Post failed";
}

/** Preserve specific instructions, especially warnings about posting twice. */
export function resultFailure(provider: string, raw: string | null, textPost: boolean) {
  const message = humanizePostError(provider, raw);
  if (provider === "youtube" && /quotaexceeded|uploadlimitexceeded|daily upload limit|exceeded your .*quota/i.test(raw ?? "")) {
    return { action: "retry" as const, dailyLimit: true, text: "YouTube's daily upload limit has been reached. Try again later." };
  }
  if (/disconnected|reconnect|connect in Settings/i.test(message) ||
      /invalid credentials|x token refresh failed: 400|please reconnect|token expired|login expired/i.test(raw ?? "")) {
    const keep = /check |schedule the post again|permission|keep the page|won't post twice/i.test(message);
    return { action: "reconnect" as const, text: keep ? message : "Your account is disconnected." };
  }
  const temporary = !raw ||
    /network error|had a server error|unknown error|post failed|^failed$|timed? ?out|temporary|temporarily unavailable/i.test(message) ||
    /socket hang up|econnreset|etimedout|eai_again|no answer within|backend error|internal error/i.test(raw);
  return {
    action: "retry" as const,
    text: temporary && !OWN_MESSAGES.test(message)
      ? (textPost ? "We couldn't finish publishing your post." : "We couldn't finish posting your video.")
      : message,
  };
}
