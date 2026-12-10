/**
 * Every platform API version the code pins, in one place.
 *
 * Platforms retire old versions on fixed dates, and a call to a retired version either errors
 * (LinkedIn) or is silently moved to a newer version with different behaviour (Meta).
 * scripts/test-platform-versions.mjs fails 45 days before any `retiresOn` date, and fails if a
 * Graph version or a LinkedIn-Version header is hard-coded anywhere else under src/.
 *
 * No imports: route code, lib code and the tests load this file directly.
 */

export type PlatformApiVersion = {
  /** The version string sent to the platform. */
  version: string;
  /** ISO date the platform stops serving this version, or null when none is published. */
  retiresOn: string | null;
  /** When no retirement date is published yet: the end of the platform's guaranteed support window. */
  supportedUntilAtLeast?: string;
  /** Where the version and date come from; re-check it when bumping. */
  source: string;
};

/** Facebook Login: graph.facebook.com and the www.facebook.com OAuth dialog. */
export const META_GRAPH: PlatformApiVersion = {
  version: "v27.0",
  // Newest version (released 2026-11-04), "Available Until: TBD". Meta guarantees "Each version is
  // guaranteed to operate for at least two years" (graph-api/guides/versioning), so at least until
  // 2028-11-04. Calls to a retired version are "defaulted to the next oldest, usable version".
  // (v21.0, the previous pin, is removed on 2027-01-21.)
  retiresOn: null,
  supportedUntilAtLeast: "2028-11-04",
  source: "https://developers.facebook.com/docs/graph-api/changelog",
};

/** Instagram API with Instagram Login: graph.instagram.com. Versioned separately from Facebook. */
export const INSTAGRAM_GRAPH: PlatformApiVersion = {
  // Follows the Graph API version list; the Instagram Login examples in the media insights
  // reference use graph.instagram.com/v27.0.
  version: "v27.0",
  retiresOn: null,
  supportedUntilAtLeast: "2028-11-04",
  source: "https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/",
};

/** LinkedIn Marketing/Community Management APIs (/rest/*): the LinkedIn-Version header. */
export const LINKEDIN_API: PlatformApiVersion = {
  version: "202611",
  // Latest version as of 2026-12-10. No sunset announced yet; LinkedIn supports each monthly
  // version "for a minimum of one (1) year", so 202611 is safe until at least November 2027.
  // (202601, the previous pin, sunsets 2027-01-15.)
  retiresOn: null,
  supportedUntilAtLeast: "2027-11-01",
  source: "https://learn.microsoft.com/en-us/linkedin/marketing/versioning",
};

// Not dated: these are major versions with no published retirement. Kept here as documentation
// so a bump is a one-place change; the URLs that use them still spell them out.
export const TIKTOK_API: PlatformApiVersion = { version: "v2", retiresOn: null, source: "https://developers.tiktok.com/doc/overview" };
export const PINTEREST_API: PlatformApiVersion = { version: "v5", retiresOn: null, source: "https://developers.pinterest.com/docs/api/v5/" };
export const X_API: PlatformApiVersion = { version: "2", retiresOn: null, source: "https://docs.x.com/x-api/introduction" };
export const YOUTUBE_API: PlatformApiVersion = { version: "v3", retiresOn: null, source: "https://developers.google.com/youtube/v3/revision_history" };

export const PLATFORM_API_VERSIONS = {
  meta: META_GRAPH,
  instagram: INSTAGRAM_GRAPH,
  linkedin: LINKEDIN_API,
  tiktok: TIKTOK_API,
  pinterest: PINTEREST_API,
  x: X_API,
  youtube: YOUTUBE_API,
} as const;

/** Base URL for Graph API calls with a Facebook Login or Page token. No trailing slash. */
export const GRAPH_FACEBOOK = `https://graph.facebook.com/${META_GRAPH.version}`;

/** Base URL for Instagram API calls with an Instagram Login token. No trailing slash. */
export const GRAPH_INSTAGRAM = `https://graph.instagram.com/${INSTAGRAM_GRAPH.version}`;

/** Facebook Login OAuth dialog. */
export const FACEBOOK_OAUTH_DIALOG = `https://www.facebook.com/${META_GRAPH.version}/dialog/oauth`;

/** Spread into the headers of every LinkedIn /rest/* call. */
export const LINKEDIN_VERSION_HEADER = { "LinkedIn-Version": LINKEDIN_API.version } as const;
