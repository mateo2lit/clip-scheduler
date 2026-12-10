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

export function humanizePostError(
  provider: string | null | undefined,
  raw: string | null | undefined
): string {
  if (!raw) return "Failed";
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
  // again (from another Clip Dash account) with a different set of Pages. Facebook keeps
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

  // ── Rate limits ────────────────────────────────────────────────────────────
  if (r.includes("rate limit") || r.includes("429") || r.includes("too many requests")) {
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
  }
  if (provider === "tiktok") {
    if (r.includes("video_pull_failed")) {
      return "TikTok couldn't fetch the video — try again";
    }
    if (r.includes("spam_risk") || r.includes("spam risk")) {
      return "TikTok flagged the post as spam";
    }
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
  if (/\b5\d\d\b/.test(r)) return `${name} server error — will retry`;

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
