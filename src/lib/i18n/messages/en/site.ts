// Text around every page: browser title, search results, link previews and structured data.
export const site = {
  title: "Clip Dash — Upload Once, Post to Every Platform",
  description:
    "Upload one video and auto-publish to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest simultaneously. The cross-posting tool built for streamers and video creators.",
  keywords: {
    multiplePlatforms: "post video to multiple platforms",
    crossPost: "cross post videos",
    allAtOnce: "upload video to all social media at once",
    streamerScheduler: "video scheduler for streamers",
    twitchClips: "repurpose twitch clips",
    kickClips: "repurpose kick clips",
    threePlatforms: "youtube tiktok instagram scheduler",
    publishing: "multi platform video publishing",
    automation: "social media video automation",
  },
  openGraphDescription:
    "Upload one video and auto-publish to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest simultaneously. Built for streamers and video creators.",
  twitterDescription:
    "Stop logging into 8 apps to post the same video. Clip Dash auto-publishes to all platforms from one upload.",
  shareImageTagline: "Upload Once. Post Everywhere.",
  shareImageAlt: "Clip Dash — Upload Once, Post Everywhere",
  schemaDescription:
    "Cross-posting tool for video creators and streamers. Upload one video and auto-publish to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest simultaneously.",
  schemaFeatures: {
    uploadOnce: "Upload once, publish to 8 platforms simultaneously",
    imports: "Import clips directly from Twitch and Kick URLs",
    accounts: "Multiple accounts per platform",
    hashtags: "AI hashtag suggestions",
    queue: "Smart queue scheduling",
    comments: "Unified comments inbox",
    team: "Team collaboration for up to 5 members",
    calendar: "Content calendar",
    analytics: "30-day analytics dashboard",
  },
};

export type SiteMessages = typeof site;
