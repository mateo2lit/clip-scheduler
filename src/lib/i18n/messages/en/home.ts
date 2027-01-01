// Text of the home page. Lists are objects so a translation that misses one fails to compile;
// they are shown in the order written here.
// `{name}` marks a value the page fills in. The FAQ may use {email}; plan features may use {aiClips}.
export const home = {
  hero: {
    badge: "Built for video creators — not brands",
    titleLead: "Upload once.",
    titleAccent: "Post everywhere.",
    subtitle:
      "Stop logging into 8 apps to post the same video. Upload once or use a Twitch/Kick clip link to auto-publish to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest.",
    tryFree: "Post 3 times free →",
    howItWorks: "How it works",
    platformsLabel: "Supported platforms",
    screenshotAlt: "Clip Dash scheduling interface — configure platforms, accounts, and preview in one view",
  },
  workflow: {
    badge: "Workflow",
    titleLead: "Built to handle",
    titleAccent: "the whole workflow",
    subtitle: "One tool to manage your entire content pipeline.",
    features: {
      publishing: {
        category: "Publishing",
        title: "8 Platforms, One Workflow",
        desc: "Auto-publish to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest from a single upload.",
      },
      clipImports: {
        category: "Clip imports",
        title: "Import Twitch & Kick Clips by URL",
        desc: "Paste a Twitch or Kick clip link and turn it into a scheduled cross-post without manual downloading or re-uploading.",
      },
      accounts: {
        category: "Account management",
        title: "Multiple Accounts Per Platform",
        desc: "Connect multiple YouTube channels, TikTok accounts, or Instagram profiles and post to all of them at once (X allows one account per post).",
      },
      tags: {
        category: "AI assistance",
        title: "AI Tag Suggestions",
        desc: "Get hashtags that match what is actually in your clip, based on stills from the video and your own words.",
      },
      comments: {
        category: "Community",
        title: "Unified Comments Inbox",
        desc: "Read and reply to comments from YouTube, Instagram, Facebook, and Bluesky in one place so engagement never slips through.",
      },
      queue: {
        category: "Automation",
        title: "Smart Queue Scheduling",
        desc: "Set recurring time slots for each day of the week. Add to Queue on any upload and Clip Dash fills your next open slot automatically.",
      },
    },
  },
  howItWorks: {
    title: "How it works",
    subtitle: "Upload once, pick your platforms, and Clip Dash posts for you.",
    steps: {
      upload: {
        title: "Upload or import",
        desc: "Drop your video file or paste a Twitch/Kick clip link, then add your title, description, hashtags, and thumbnail in one place.",
      },
      pick: {
        title: "Pick platforms and accounts",
        desc: "Select which platforms to post to. If you have multiple YouTube channels or TikTok accounts, choose which ones to post to — or all of them at once.",
      },
      schedule: {
        title: "Schedule and relax",
        desc: "Set a time, hit schedule, and walk away. No re-uploading, no re-logging in. Clip Dash posts automatically and comments from YouTube, Instagram, Facebook, and Bluesky land in one inbox.",
      },
    },
  },
  calendar: {
    titleLine1: "Your entire content calendar,",
    titleLine2: "across all platforms.",
    subtitle:
      "Every scheduled post across YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest — visible in one view.",
    screenshotAlt: "Clip Dash content calendar showing a full month of scheduled posts across all platforms",
  },
  linkInBio: {
    badge: "Included free · No extra cost",
    titleLead: "Your link in bio page,",
    titleAccent: "free with every plan.",
    subtitle:
      "Most creators pay for a link-in-bio tool and a scheduler separately. With Clip Dash the link page comes free with your subscription — and because it already knows what you published, it fills itself in.",
    points: {
      handle: "A clean clipdash.org page at your own handle — set it up in about a minute.",
      latestVideos: "Your latest videos appear automatically, pulled from the posts you already scheduled.",
      links: "Up to 50 links, each with its own click count, so you can see what your audience taps.",
      design: "Custom avatar, bio, accent colour, and light or dark theme.",
    },
    claimPage: "Claim your page — free with any plan",
    example: {
      handle: "@yourhandle",
      bio: "Clips, uploads, and everything else",
      links: {
        latestUpload: "Latest upload",
        stream: "Twitch stream",
        merch: "Merch store",
      },
      recentContent: "Recent content",
    },
  },
  timeSavings: {
    badge: "The math is simple",
    titleLead: "Stop spending your time",
    titleAccent: "on distribution.",
    problem:
      "Posting one clip to eight apps means eight logins, eight uploads and eight rewritten captions. That's time that should go into making content, not managing it.",
    solution: "With Clip Dash you upload and schedule once, and it publishes to every platform you picked.",
    stats: {
      uploads: { before: "8 uploads", after: "1 upload", label: "to publish across all platforms", sub: "per video" },
      logins: { before: "8 logins", after: "1 login", label: "after you connect your accounts", sub: "every time" },
      captions: {
        before: "1 caption",
        after: "8 captions",
        label: "each platform gets its own caption and settings",
        sub: "from the same upload",
      },
      platforms: {
        before: "1–2 platforms",
        after: "All 8",
        label: "platforms reached with one upload",
        sub: "YouTube, TikTok, IG, FB, LinkedIn, Bluesky, X, Pinterest",
      },
    },
  },
  pricing: {
    badge: "Pricing",
    titleLead: "Friendly pricing for",
    titleAccent: "creators",
    subtitle: "Start saving time immediately with Clip Dash.",
    monthly: "Monthly",
    yearly: "Yearly",
    yearlyDiscount: "Save {percent}%",
    perks: {
      trial: "7-day free trial",
      cancel: "Cancel anytime",
      unlimited: "Unlimited scheduling on both plans",
    },
    // {price} and {savings} arrive written for the language: "$98", "98 $" (planPrices.ts).
    // Says which currency the prices are in, for languages where that isn't obvious.
    currencyNote: null as string | null,
    perMonth: "/month",
    billedMonthly: "Billed monthly",
    billedYearly: "{price} billed yearly · Save {savings}",
    startMonthly: "Start free — 7 days, then {price}/mo",
    startYearly: "Start free — 7 days, then {price}/yr",
    included: "Included",
    bestValue: "Best value",
    // The highlighted name that replaces {aiClips} in the Team features.
    aiClips: "AI Clips",
    plans: {
      creator: {
        audience: "For solo creators",
        name: "Creator",
        desc: "Best if you are posting your own videos and want one clean system for scheduling, comments, and analytics.",
        features: {
          uploads: "Unlimited uploads & scheduled posts",
          storage: "25 GB of active video storage",
          platforms: "All 8 supported platforms",
          accounts: "Multiple accounts per platform",
          tags: "AI tag suggestions",
          comments: "Unified comments inbox",
          analytics: "Analytics dashboard",
          linkInBio: "Free link in bio page",
        },
      },
      team: {
        audience: "For editors, brands, and teams",
        name: "Team",
        desc: "Built for shared workflows when more than one person needs access to uploads, scheduling, comments, and AI Clips.",
        features: {
          everything: "Everything in Creator, with 50 GB of active video storage",
          aiClips: "{aiClips}: turn long videos into short clips automatically",
          members: "Up to 5 team members",
          connections: "Shared platform connections & scheduling",
          roles: "Role-based permissions (owner, admin, member)",
          library: "Shared uploads library & comments inbox",
          support: "Priority email support",
        },
      },
    },
  },
  supportedPlatforms: {
    title: "Supported Platforms",
    subtitle: "Post to all 8 platforms from a single upload.",
  },
  faq: {
    title: "Frequently asked questions",
    subtitle: "Everything you need to know before getting started.",
    items: {
      whySwitch: {
        q: "Why switch from Buffer or Hootsuite?",
        a: "Clip Dash is built specifically for video creators. You upload a video once, set platform-specific options like TikTok privacy levels, Instagram Reels vs. Stories, and YouTube visibility, get AI hashtag suggestions, and choose between multiple connected accounts per platform.",
      },
      platforms: {
        q: "What platforms do you support?",
        a: "YouTube, TikTok, Instagram (Reels & Stories), Facebook, LinkedIn, Bluesky, X (Twitter), and Pinterest (video pins to any of your boards). Connect as many accounts per platform as you like and post to all of them from one upload. X is the exception: its rules allow one X account per post.",
      },
      clipImports: {
        q: "Can I import clips from Twitch or Kick?",
        a: "Yes. Paste a Twitch or Kick clip link on the uploads page and Clip Dash imports it into your library so you can cross-post it across your connected platforms.",
      },
      linkInBio: {
        q: "Is the link in bio page really free?",
        a: "Yes — it's included with every Clip Dash subscription at no extra cost, on both the Creator and Team plans. You get a page at your own handle with up to 50 links, a click count for each link, a custom avatar, bio, accent colour, and light or dark theme. It also fills its Recent Content grid automatically from the videos you've already published through Clip Dash, so it stays current without you touching it.",
      },
      accountsPerPlatform: {
        q: "How many social accounts can I connect per platform?",
        a: "Unlimited. Connect multiple YouTube channels, TikTok accounts, Instagram profiles, and more. When scheduling, you choose which accounts to post to — including all of them at once with a single upload. X allows one account per post.",
      },
      contentTypes: {
        q: "What types of content can I post?",
        a: "Video: YouTube videos and Shorts, TikTok videos, Instagram Reels (up to 15 min / 300 MB) and Stories (up to 60 seconds), Facebook videos, LinkedIn videos, Bluesky videos (up to 10 min / 300 MB), X videos, and Pinterest video pins. Each platform sets its own size and length limits, and your files also count toward your plan's storage. Twitch and Kick clip imports go up to 2 GB.",
      },
      storage: {
        q: "How much storage do I get?",
        a: "25 GB of active storage on Creator and 50 GB on Team. Workspaces on the 3 free posts get 5 GB. Videos are automatically deleted from our storage after they've posted to all your selected platforms, which frees the space again. Videos from failed posts may be removed once about 30 days have passed since their scheduled time. Drafts stay, and count toward your storage, until you delete them.",
      },
      reach: {
        q: "Will my posts get less reach using this app?",
        a: "No. Clip Dash publishes through each platform's official API, as other scheduling tools do. We don't know of any reach penalty for posts published this way.",
      },
      passwords: {
        q: "Do I need to share my social media passwords?",
        a: "Never. You sign in directly with each platform (OAuth) and we only receive an access token. Bluesky is different: you create an App Password there, which we use once to sign in and don't store. Never enter your main Bluesky password.",
      },
      postLimit: {
        q: "How many posts can I schedule per month?",
        a: "Unlimited on both plans. No posting caps.",
      },
      multipleAccounts: {
        q: "Can I post to multiple accounts at the same time?",
        a: "Yes. If you have two YouTube channels connected, you can check both when scheduling and Clip Dash will post the same video to both automatically. X is the exception, with one account per post.",
      },
      trialCard: {
        q: "Do I need a credit card for the free trial?",
        a: "Get 3 free posts per workspace without a card. Sharing one video or text post across platforms at once counts once. Failed posts don’t count. AI Clips and X posts with links require a plan. Starting the 7-day trial does ask for a card at checkout. You aren't charged until the trial ends, and you can cancel before then.",
      },
      cancel: {
        q: "Can I cancel anytime?",
        a: "Yes. Cancel from Settings → Subscription at any time. You keep access until the end of your current billing period.",
      },
      refund: {
        q: "Can I get a refund?",
        a: "Refunds are covered in section 10 of our Terms of Service (clipdash.org/terms). If a charge looks wrong, email {email} and we'll look into it.",
      },
      otherQuestion: {
        q: "I have another question",
        a: "Email us at {email} and we'll get back to you within one business day.",
      },
    },
  },
  finalCta: {
    title: "Stop posting manually. Start growing.",
    subtitle:
      "Get 3 free posts per workspace without a card. A card is required to start the trial, and you aren't charged until it ends. Cancel anytime.",
    startTrial: "Post 3 times free →",
  },
};

export type HomeMessages = typeof home;
