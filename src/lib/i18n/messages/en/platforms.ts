// Text of the platform list (/platforms) and of each platform's own page (/platforms/<key>).
// {platform} is the platform's name, so each language decides where it goes in a sentence.
export const platforms = {
  list: {
    meta: {
      title: "Supported platforms",
      description: "Schedule one video to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest from a single upload.",
    },
    title: "Schedule to eight platforms from one upload",
    subtitle:
      "Clip Dash posts your video to the accounts you already have. Upload once, set the options for each platform, and pick a time.",
    learnMore: "Learn more",
  },
  detail: {
    meta: {
      title: "Schedule {platform} videos",
      description: "Upload a video once and schedule it to {platform} and seven other platforms with Clip Dash.",
    },
    allPlatforms: "All platforms",
    title: "Schedule {platform} videos with Clip Dash",
    subtitle:
      "Upload a video once, pick a time, and Clip Dash posts it to your {platform} account. The same upload can go to your other platforms too.",
    seePricing: "See pricing",
    separateService:
      "This signs you up for Clip Dash, a separate service. It is not run by {platform}: you connect the {platform} account you already have.",
    howItWorks: {
      title: "How it works",
      steps: {
        connect: "Connect your {platform} account to Clip Dash.",
        upload: "Upload a video, or paste a Twitch or Kick clip link.",
        schedule:
          "Set the {platform} options below, choose a time, and schedule. Clip Dash posts it for you, even when you are offline.",
      },
    },
    optionsTitle: "{platform} options in Clip Dash",
    noteLabel: "Note:",
    ready: {
      title: "Ready to schedule your first post?",
      text: "Connect your {platform} account in Settings and start scheduling.",
    },
    // {link} is the link to the platform's own sign-up page; its words are `openPlatform`.
    noAccount: "No {platform} account yet? You make one on {platform} itself, not here: {link}",
    openPlatform: "open {platform}",
  },
  // Every platform has a `note`; it is null when there is nothing to warn about.
  items: {
    youtube: {
      name: "YouTube",
      tagline: "Videos & Shorts",
      description: "Schedule and auto-publish videos and Shorts to your YouTube channel with full control over privacy, categories, comments, and thumbnails.",
      features: {
        privacy: { label: "Privacy", detail: "Choose Public, Unlisted, or Private for each upload." },
        thumbnail: { label: "Thumbnail", detail: "Upload a custom thumbnail (1280×720 recommended) that replaces the auto-generated preview." },
        category: { label: "Category", detail: "Select from all 14 YouTube categories including Gaming, Education, Entertainment, and more." },
        notifySubscribers: { label: "Notify Subscribers", detail: "Toggle whether subscribers receive a notification when the video goes live." },
        comments: { label: "Allow Comments", detail: "Enable or disable the comments section on the video." },
        embedding: { label: "Allow Embedding", detail: "Control whether other sites can embed your video." },
        madeForKids: { label: "Made for Kids", detail: "Mark videos as made for kids per YouTube's COPPA requirements." },
        statistics: { label: "Public Statistics", detail: "Choose whether the video's extended statistics are public. YouTube still shows its likes and views." },
      },
      note: null as string | null,
    },
    tiktok: {
      name: "TikTok",
      tagline: "Short-form Video",
      description: "Publish videos directly to your TikTok account with privacy settings, interaction controls, and commercial disclosure options.",
      features: {
        privacy: { label: "Privacy Level", detail: "Options are dynamically loaded from your TikTok creator info: Public, Friends, Followers, or Private (Self Only)." },
        comments: { label: "Allow Comments", detail: "Toggle whether viewers can comment on the post." },
        duet: { label: "Allow Duet", detail: "Enable or disable the Duet feature for this video." },
        stitch: { label: "Allow Stitch", detail: "Enable or disable the Stitch feature for this video." },
        disclosure: { label: "Commercial Disclosure", detail: "Required by TikTok for promotional content. Includes Promotional Content (Your Own Brand) and Paid Partnership options." },
        aiGenerated: { label: "AI-Generated Content", detail: "Flag the video as AI-generated per TikTok's disclosure requirements." },
        music: { label: "Music Usage Confirmation", detail: "Confirm you have the rights to use any music in the video as required by TikTok." },
      },
      note: null as string | null,
    },
    instagram: {
      name: "Instagram",
      tagline: "Reels & Stories",
      description: "Post Reels and Stories to your Instagram Business or Creator account. Clip Dash can add a first comment under your Reels.",
      features: {
        postType: { label: "Post Type", detail: "Choose between Reel (standard video post) or Story (disappears after 24 hours)." },
        firstComment: { label: "First Comment", detail: "Write a first comment (great for hashtags) and Clip Dash adds it under your Reel after it publishes. Not available for Stories." },
        processing: { label: "Video Processing", detail: "Instagram processes the video first. Clip Dash checks on it and publishes the post when it is ready." },
      },
      note: "Only Instagram Business and Creator accounts are supported. Personal accounts cannot use the Content Publishing API. You can switch your account type for free in the Instagram app under Settings → Account → Switch to Professional Account." as string | null,
    },
    facebook: {
      name: "Facebook",
      tagline: "Page Videos",
      description: "Post videos to your connected Facebook Page with title, description, and thumbnail support.",
      features: {
        page: { label: "Page Publishing", detail: "Videos are posted to your Facebook Page (not your personal profile)." },
        titleDescription: { label: "Title & Description", detail: "The global title and description are used as the video title and description on Facebook." },
        thumbnail: { label: "Thumbnail", detail: "Upload a custom thumbnail to display before the video plays." },
      },
      note: null as string | null,
    },
    linkedin: {
      name: "LinkedIn",
      tagline: "Professional Video",
      description: "Share video posts on your LinkedIn profile with title and description commentary for professional audiences.",
      features: {
        videoPost: { label: "Video Post", detail: "Videos are uploaded as native LinkedIn video posts on your personal profile." },
        commentary: { label: "Commentary", detail: "The post title and description are sent as the post text accompanying the video." },
        thumbnail: { label: "Thumbnail", detail: "A custom thumbnail can be uploaded alongside the video." },
      },
      note: null as string | null,
    },
    bluesky: {
      name: "Bluesky",
      tagline: "Open & Decentralized",
      description: "Post videos to Bluesky with their own text. You connect with an app password, never your main one.",
      features: {
        videoPosts: { label: "Video Posts", detail: "Videos are uploaded as native Bluesky video embeds using the AT Protocol API." },
        caption: { label: "Caption", detail: "The post description is used as the Bluesky post text." },
        appPassword: { label: "App Password", detail: "Bluesky uses app passwords instead of OAuth — create one at bsky.app → Settings → App Passwords. Your main password is never stored." },
        processing: { label: "Video Processing", detail: "Bluesky processes the video first. Clip Dash checks on it and publishes the post when it is ready." },
      },
      note: "Connect Bluesky using your handle (e.g. you.bsky.social) and an App Password generated in your Bluesky settings. Regular account passwords are not accepted." as string | null,
    },
    x: {
      name: "X (Twitter)",
      tagline: "Video Posts",
      description: "Post videos to X with their own text, and choose who can reply.",
      features: {
        videoUpload: { label: "Video Upload", detail: "The video is attached to your post on X. X allows one X account per post." },
        caption: { label: "Caption", detail: "The post description is used as the X post text (max 280 characters)." },
        replies: { label: "Who can reply", detail: "Choose who may reply to the post: everyone, or a smaller group such as the accounts you follow." },
        signIn: { label: "Secure sign-in", detail: "You approve Clip Dash on X itself, so we never see your X password." },
      },
      note: null as string | null,
    },
    pinterest: {
      name: "Pinterest",
      tagline: "Video Pins",
      description: "Publish video Pins to the Pinterest board you choose, with a title, description and link.",
      features: {
        videoPin: { label: "Video Pin", detail: "Videos are published as native Pinterest video Pins via the Pinterest API v5." },
        board: { label: "Board Selection", detail: "Choose which board each Pin publishes to from your connected account's boards." },
        titleDescription: { label: "Title & Description", detail: "The post title becomes the Pin title and the description becomes the Pin description." },
        link: { label: "Destination Link", detail: "Attach a destination URL so the Pin drives traffic back to your site, channel, or link-in-bio page." },
      },
      note: "Pinterest requires a business account (free to convert from a personal account) to publish via the API." as string | null,
    },
  },
};

export type PlatformsMessages = typeof platforms;
