/**
 * Resolves a scheduled_posts.thumbnail_path (relative Supabase Storage path in "clips" bucket)
 * to a full public URL that can be used directly in an <img src>.
 * Returns null if path is empty.
 */
export function resolveThumbnailUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  // Already a full URL (some platforms return CDN URLs directly)
  if (/^https?:\/\//i.test(path)) return path;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  if (!supabaseUrl) return null;
  return `${supabaseUrl}/storage/v1/object/public/clips/${path}`;
}

/**
 * Derives a public thumbnail URL straight from the platform's CDN using the ID we
 * stored when the post published. Used as a fallback for posts that have no
 * first-party `thumbnail_path` — which is most of them, since that column is only
 * populated when the user uploaded a custom thumbnail.
 *
 * Only providers with a stable, unauthenticated, guessable thumbnail URL are
 * covered. TikTok cover URLs are IP-signed and Instagram media requires an
 * authenticated Graph call, so neither can be derived from an ID alone.
 */
export function resolvePlatformThumbnail(
  provider: string | null | undefined,
  platformPostId: string | null | undefined
): string | null {
  if (!provider || !platformPostId) return null;

  if (provider === "youtube") {
    // platform_post_id is the video ID. hqdefault always exists for public videos;
    // maxresdefault 404s on anything not uploaded in HD, so it's not worth the request.
    return `https://i.ytimg.com/vi/${platformPostId}/hqdefault.jpg`;
  }

  return null;
}

/**
 * Ensures a user-entered URL is safe to use as an absolute navigation target.
 * If the URL starts with "http://" or "https://", returns as-is.
 * If it starts with "//", prepends "https:".
 * Otherwise, prepends "https://".
 * Empty/invalid input returns "#" so clicks don't navigate to relative paths.
 */
export function normalizeExternalUrl(url: string | null | undefined): string {
  if (!url) return "#";
  const trimmed = url.trim();
  if (!trimmed) return "#";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  if (trimmed.startsWith("/")) return "#"; // prevent relative navigation
  if (trimmed.startsWith("mailto:") || trimmed.startsWith("tel:")) return trimmed;
  return "https://" + trimmed;
}

/**
 * Builds a public permalink to a posted piece of content on its source platform.
 * Falls back to the platform's home page if we don't have enough data.
 */
export function resolvePostPermalink(
  provider: string,
  platformPostId: string | null | undefined,
  account: { profile_name?: string | null; platform_user_id?: string | null } | null | undefined,
  opts: { youtubeIsShort?: boolean } = {}
): string | null {
  if (!platformPostId) return null;
  const handle = account?.profile_name || account?.platform_user_id || "";

  switch (provider) {
    case "youtube":
      // platform_post_id is the video ID. Shorts need /shorts/ to open in the Shorts player.
      return opts.youtubeIsShort
        ? `https://www.youtube.com/shorts/${platformPostId}`
        : `https://www.youtube.com/watch?v=${platformPostId}`;
    case "tiktok":
      // Only a number is a public video id; posts still waiting for one hold TikTok's upload id.
      // We store the display name, not the @username, and TikTok finds the video by its id.
      if (!/^\d+$/.test(platformPostId)) return null;
      return `https://www.tiktok.com/@_/video/${platformPostId}`;
    case "instagram":
      // New posts store the real permalink (fetched after publishing). Older posts only have a
      // numeric media ID, which can't be turned into a URL, so those fall back to the profile.
      if (platformPostId.startsWith("https://")) return platformPostId;
      if (handle) return `https://www.instagram.com/${handle}/`;
      return null;
    case "facebook":
      return `https://www.facebook.com/${platformPostId}`;
    case "linkedin":
      return `https://www.linkedin.com/feed/update/${platformPostId}/`;
    case "bluesky":
      // platform_post_id is the AT URI or rkey; best effort
      if (handle && platformPostId.includes("/")) {
        const parts = platformPostId.split("/");
        const rkey = parts[parts.length - 1];
        return `https://bsky.app/profile/${handle}/post/${rkey}`;
      }
      return null;
    case "x":
      if (handle) return `https://x.com/${handle}/status/${platformPostId}`;
      return `https://x.com/i/status/${platformPostId}`;
    default:
      return null;
  }
}
