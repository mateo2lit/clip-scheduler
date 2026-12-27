// Text of the support page: header, contact options, ticket form, ticket list, FAQ and articles.
// {email} is the support address, shown as a link. {creatorPrice} and {teamPrice} are monthly prices.
export const support = {
  meta: {
    title: "Support",
    description: "Answers about connecting accounts, scheduling, billing and storage in Clip Dash, and how to reach us.",
  },
  signIn: "Sign in",
  supportBadge: "Support",
  helpCenterBadge: "Help Center",
  title: "Support",
  subtitleSignedIn: "Browse FAQs, submit a ticket, or read creator guides.",
  subtitleSignedOut: "Browse the FAQ, read creator guides, or send us an email.",
  emailPrompt: "Can't sign in, or have a question before you sign up? Email {email} and we'll reply there.",
  tabs: {
    faq: "FAQ",
    contact: "Contact us",
    submit: "Submit Ticket",
    tickets: "My Tickets",
    articles: "Articles",
  },
  // Shown instead of the form and the ticket list to visitors who are not signed in.
  signedOut: {
    submit: {
      title: "Email us",
      text: "Write to {email}. If it is about an account you already have, use the email address you signed up with, or tell us which one it is.",
      signIn: "Sign in to submit a ticket",
    },
    tickets: {
      title: "Sign in to see your tickets",
      text: "No access to your account? Write to {email}. If it is about an account you already have, use the email address you signed up with, or tell us which one it is.",
      signIn: "Sign in",
    },
    writeEmail: "Write an email",
  },
  form: {
    title: "Submit a support ticket",
    type: "Type",
    subject: "Subject",
    subjectPlaceholder: "Brief summary of your issue",
    description: "Description",
    descriptionPlaceholder: "Describe your issue in detail. Include steps to reproduce if it's a bug.",
    submit: "Submit ticket",
    submitting: "Submitting…",
    preferEmail: "Prefer email? Write to {email}.",
    failed: "Failed to submit ticket",
    failedTryAgain: "Failed to submit ticket. Please try again.",
  },
  submitted: {
    title: "Ticket submitted",
    text: "We'll get back to you soon. Check your email for a confirmation.",
    viewTickets: "View my tickets",
    submitAnother: "Submit another",
  },
  tickets: {
    emptyTitle: "No tickets yet",
    emptyText: "Submit a ticket if you have a question, found a bug, or need billing help.",
    submitTicket: "Submit a ticket",
    showDetails: "Show details",
    hideDetails: "Hide details",
    reply: "Reply from support",
  },
  // Keys are the values stored with a ticket.
  ticketTypes: {
    question: "Question",
    bug: "Bug Report",
    billing: "Billing",
    feature: "Feature Request",
  },
  ticketStatuses: {
    open: "Open",
    in_progress: "In Progress",
    resolved: "Resolved",
  },
  faq: {
    gettingStarted: {
      category: "Getting Started",
      items: {
        connectAccounts: {
          q: "How do I connect my social media accounts?",
          a: "Go to Settings → Connected Accounts and click the platform you want to connect. You'll be taken through an OAuth flow where you authorize Clip Dash. You can connect multiple accounts per platform — for example, two YouTube channels or two Facebook pages.",
        },
        formats: {
          q: "What video formats and file sizes are supported?",
          a: "Clip Dash accepts MP4, MOV, and WebM files. Storage limits depend on your plan: Creator gets 25 GB of active storage, Team gets 50 GB. Per-platform limits: YouTube 256 GB, TikTok 4 GB, Instagram Reels 300 MB (Stories 100 MB), Facebook 10 GB, LinkedIn 5 GB, Bluesky 300 MB, X 512 MB, Pinterest 2 GB. We recommend H.264 MP4 for the broadest compatibility.",
        },
        autoPublishing: {
          q: "How does auto-publishing work?",
          a: "A worker runs every minute on the server and picks up posts scheduled for the current time. It uses your stored OAuth credentials to publish on your behalf and emails you when a post succeeds or fails, unless you turn those emails off. You don't need to be logged in or do anything — it's fully automatic.",
        },
        online: {
          q: "Do I need to be online when my posts publish?",
          a: "No. Publishing is entirely server-side. Once you schedule a post, Clip Dash handles everything. You can close the app, go offline, or sleep — the worker will post at the scheduled time.",
        },
      },
    },
    scheduling: {
      category: "Scheduling",
      items: {
        queue: {
          q: "What is the Queue feature?",
          a: "The Queue lets you set recurring time slots in Settings → Queue (e.g., Monday 9am, Wednesday 6pm). When you upload a video, you can click \"Add to Queue\" instead of picking a specific time, and Clip Dash automatically assigns the next available slot.",
        },
        multiplePlatforms: {
          q: "Can I post to multiple platforms simultaneously?",
          a: "Yes. On the upload page, select as many platforms and accounts as you want. Clip Dash creates a separate scheduled post per account, so they all publish around the same time without extra work. X is the exception: its rules allow one X account per post.",
        },
        failedPost: {
          q: "What happens if a post fails?",
          a: "The post stays in your Scheduled list with a \"Failed\" status and shows the reason. We email you too, unless you turned that off. After fixing the underlying issue (e.g., reconnecting the platform), you can retry the post from the Scheduled page.",
        },
        captions: {
          q: "Can I schedule different captions per platform?",
          a: "Yes. On the upload page, expand the per-platform settings panel for any platform. You can set a title override and description override for that specific platform. LinkedIn also has a visibility option (Public or Connections only).",
        },
      },
    },
    platforms: {
      category: "Platforms",
      items: {
        tiktokPosting: {
          q: "Why is TikTok posting not working?",
          a: "TikTok requires Content Posting API approval for the video.publish scope. Clip Dash has been approved (March 2026). If posting fails, open Settings → Connected Accounts, click \"Reconnect\" (or \"+ Add account\"), and sign in to the same TikTok account. Do not disconnect it first, or its scheduled posts will not publish.",
        },
        multipleAccounts: {
          q: "Can I connect more than one account per platform?",
          a: "Yes, all platforms support multiple accounts. Connect each account separately in Settings → Connected Accounts. On the upload page, each connected account appears as a separate checkbox so you can choose exactly which ones to post to. X allows one account per post.",
        },
        reconnect: {
          q: "My account shows a reconnect warning — what do I do?",
          a: "OAuth tokens expire over time: Facebook/Instagram/LinkedIn tokens last about 60 days, and some platforms revoke tokens when permissions change. Go to Settings → Connected Accounts, click Reconnect, and sign in to the same account. Do not disconnect it first, or its scheduled posts will not publish. Your scheduled posts then use the new sign-in.",
        },
        limits: {
          q: "What are the video size and length limits per platform?",
          a: "TikTok: 4 GB (the maximum length depends on your TikTok account). Instagram: Reels 300 MB / 15 min, Stories 100 MB / 60 seconds. YouTube: 256 GB / 12 hours. Facebook: 10 GB / 4 hours. LinkedIn: 5 GB / 15 min. Bluesky: 300 MB / 10 minutes. For short-form video we recommend staying under 60 seconds for maximum reach.",
        },
      },
    },
    billing: {
      category: "Billing",
      items: {
        planDifference: {
          q: "What's the difference between Creator and Team plans?",
          a: "Creator ({creatorPrice}/month): 1 user, 25 GB active storage, all 8 platforms. Team ({teamPrice}/month): multiple users sharing one workspace, 50 GB active storage, shared platform accounts so the whole team can post from the same accounts, and AI Clips.",
        },
        storage: {
          q: "How does storage work?",
          a: "Storage counts only active files — videos that haven't been published yet. Once all posts for an upload finish publishing, the source file is automatically deleted from storage. Storage is enforced at upload time; you'll see an error if a new file would exceed your plan limit.",
        },
        cancel: {
          q: "Can I cancel anytime?",
          a: "Yes. Go to Settings → Subscription and click \"Manage\" to open the Stripe customer portal. You can cancel there. Your subscription stays active until the end of the current billing period.",
        },
        switchPlans: {
          q: "Can I switch between Creator and Team plans?",
          a: "Yes, via the Stripe portal in Settings → Subscription. Upgrades take effect immediately (prorated). Downgrades take effect at the next billing cycle. Creator is a one-person plan: you can't invite people on it, so remove your team members in Settings → Team before you downgrade.",
        },
      },
    },
    account: {
      category: "Account",
      items: {
        teamMembers: {
          q: "How do I add team members?",
          a: "Team members are available on the Team plan only. Go to Settings → Team and enter the email address of the person you want to invite. The invite stays pending until they sign in with that email and accept it. They join as a Member (can post and schedule but can't manage accounts or billing), and you can then promote them to Admin (can also connect and disconnect accounts).",
        },
        deleteAccount: {
          q: "How do I delete my account?",
          a: "Go to Settings → Danger Zone and click \"Delete\". You'll be asked to type \"DELETE MY ACCOUNT\" to confirm. This permanently removes your account, all your uploads, scheduled posts, connected accounts, and team data. It cannot be undone.",
        },
        dataStored: {
          q: "Where is my data stored?",
          a: "Video files are stored in Supabase Storage, which runs on AWS. Source files are automatically deleted after all scheduled posts for that upload finish publishing. The file of a failed post may be removed once about 30 days have passed since its scheduled time. Account metadata and post history are retained in our database until you delete your account.",
        },
      },
    },
  },
  articles: {
    bestTimes: {
      title: "Best Times to Post on Every Platform in 2026",
      excerpt:
        "Where two 2026 studies say to start on all eight platforms, and how to find your own best time.",
      readTime: "4 min read",
      content: `No single time works for everyone. These are the top times in two 2026 studies, by Sprout Social and Buffer. Both use local time. Try them first, then check your own results on your Analytics page:

**TikTok:** Sprout Social says Tuesday 2–6pm and Wednesday 1–8pm. Buffer says Sunday 9am, then Monday 1pm.

**Instagram:** Sprout Social says Tuesday 1–7pm and Wednesday 12–9pm. Buffer says Thursday 9am.

**YouTube:** Buffer says Sunday 10am for long videos and Friday 4pm for Shorts. YouTube itself says publish time isn't known to affect how a video does in the long run.

**Facebook:** Sprout Social says Tuesday and Wednesday 12–8pm. Buffer says Thursday 9am.

**LinkedIn:** Sprout Social says Tuesday 11am–5pm and Wednesday 11am–4pm. Buffer says Wednesday and Friday 4pm.

**X:** Sprout Social says Tuesday through Thursday 12–6pm. Buffer says Tuesday 9am.

**Pinterest:** Sprout Social says Tuesday 10am–1pm and Wednesday 8am–1pm. Buffer doesn't cover it.

**Bluesky:** Buffer says Saturday 5pm, then Saturday 6pm. Sprout Social doesn't cover it.

**Why they disagree:** Each company looks at its own customers' posts and measures results in its own way. These are averages, not a promise.

**How to find your time:** Pick one time per platform and keep it for a few weeks. Then try another and compare similar videos. Clip Dash's Queue keeps the times fixed for you, so you don't have to be online to post.

**Sources (read December 2026):** sproutsocial.com/insights/best-times-to-post-on-social-media, buffer.com/resources/best-time-to-post-social-media, buffer.com/resources/best-time-to-post-on-bluesky, support.google.com/youtube/answer/141805`,
    },
    repurpose: {
      title: "Repurpose One Video Across 8 Platforms Without Losing Quality",
      excerpt:
        "How to adapt a single video shoot for YouTube, TikTok, Instagram Reels, Facebook, LinkedIn, Bluesky, and X with minimal extra editing.",
      readTime: "5 min read",
      content: `The mistake most creators make: re-filming six different versions of the same video. Here's a smarter approach.

**Start with landscape (16:9) for YouTube.** Film your main content in landscape at 1080p or 4K. This becomes your YouTube upload.

**Crop to 9:16 for vertical platforms.** TikTok, Instagram Reels, and Facebook Reels all want vertical. Use your editing tool to export a 1080×1920 crop. Most modern cameras and phones capture enough resolution that a crop looks clean.

**Keep Bluesky uploads under 300 MB and 10 minutes.** That's Bluesky's own limit, and most clips are far below it.

**Adjust captions per platform tone.** TikTok rewards casual, hook-first captions. LinkedIn rewards professional framing. Instagram sits in the middle. Use Clip Dash's per-platform description overrides to write once and customize per platform — without re-uploading.

**Upload once, customize in Clip Dash.** Upload your video to Clip Dash, then expand each platform's settings panel to paste your platform-specific caption. One upload, six tailored posts, fully scheduled.

This workflow turns a 2-hour filming session into content that runs across all eight platforms for the entire week.`,
    },
    batching: {
      title: "Content Batching: Schedule a Month of Posts in One Afternoon",
      excerpt:
        "The creator's guide to front-loading your content calendar so you never miss a posting day.",
      readTime: "6 min read",
      content: `Content batching is the practice of creating and scheduling large amounts of content in a single focused session, rather than creating day-by-day.

**The workflow:**
1. Block 3–4 hours on a Sunday afternoon.
2. Film 8–12 short clips in one session. Set up your space once, change angles between takes.
3. Do a light edit pass — cuts, captions, maybe a music track. Keep it fast.
4. Upload all videos to Clip Dash.
5. Use the Queue feature to auto-assign each video to your next available time slots.
6. Write captions for all videos in bulk while you're in the "writing" headspace.

**The result:** 30+ days of content distributed across 8 platforms, fully automated. You show up consistently online without thinking about social media during the week.

**Tips for better batching sessions:**
- Film b-roll between takes so you have variety without extra effort.
- Batch similar topics together — your brain stays in the zone.
- Create templates for recurring series (e.g., "Weekly tip #X") so you only need to write the variable part.
- Front-load your best content for the beginning of the month while your energy is high.

Batching takes the daily decision out of posting, which makes it easier to stay consistent.`,
    },
    videoSpecs: {
      title: "Short-Form Video Specs Cheat Sheet: Every Platform's Requirements",
      excerpt:
        "Resolution, aspect ratio, file size, and length limits for TikTok, Instagram Reels, YouTube Shorts, Facebook Reels, LinkedIn, and Bluesky.",
      readTime: "3 min read",
      content: `Quick reference for every platform Clip Dash supports:

| Platform | Resolution | Aspect Ratio | Max File Size | Max Length | Recommended |
|----------|------------|--------------|---------------|------------|-------------|
| TikTok | 1080×1920 | 9:16 | 4 GB | Depends on your account | 15–60 sec |
| Instagram Reels | 1080×1920 | 9:16 | 300 MB | 15 min | 15–30 sec |
| YouTube Shorts | 1080×1920 | 9:16 | 256 GB | 3 min | Under 60 sec |
| Facebook Reels | 1080×1920 | 9:16 | 10 GB | 90 sec | 15–60 sec |
| LinkedIn | 1080×1920 or 1920×1080 | 9:16 or 16:9 | 5 GB | 15 min | Under 3 min |
| Bluesky | 1080×1920 | 9:16 | 300 MB | 10 min | Under 60 sec |

**Format:** MP4 with H.264 video codec and AAC audio works on every platform. Avoid HEVC/H.265 for broadest compatibility.

**Bluesky note:** Bluesky accounts need a verified email before posting video, and Bluesky limits how many videos an account can post per day.

**YouTube Shorts:** Vertical or square videos up to 3 minutes long count as Shorts.`,
    },
    tiktokViews: {
      title: "Why Your TikTok Views Dropped (And How to Fix It)",
      excerpt:
        "Understanding TikTok's algorithm shifts in 2026 and what top creators are doing differently.",
      readTime: "5 min read",
      content: `TikTok's FYP algorithm has shifted significantly. Here's what's driving discovery in 2026:

**Completion rate > like count.** TikTok's ranking system now weighs video completion rate and re-watches more heavily than raw likes. A video that 1,000 people watch twice outranks a video that 10,000 people skip after 2 seconds.

**Hook in the first 2 seconds is non-negotiable.** You have one shot to stop the scroll. Open with movement, a question, a visual payoff, or a statement that demands a response. Don't open with a title card or a slow zoom.

**Captions with search keywords affect distribution.** TikTok's search engine is now a major discovery channel. Including relevant keywords in your caption (not just hashtags) improves your chances of appearing in search results.

**Consistency beats viral attempts.** 3–5 posts per week over three months outperforms sporadic high-quality posts. The algorithm rewards accounts it can predict.

**Avoid reposted watermarked content.** TikTok's systems detect watermarks from other platforms and deprioritize that content in the FYP. Always upload directly — which is exactly what Clip Dash does. When Clip Dash posts to TikTok, it uploads the original file directly via the Content Posting API, ensuring clean metadata.

**The fix if your views dropped:** Post consistently for 30 days, focus on hooks, and check your analytics for the completion rate metric. Optimize for that, not for likes.`,
    },
    burnout: {
      title: "Growing on Multiple Platforms Without Burning Out",
      excerpt:
        "A sustainable multi-platform strategy for creators who want reach without spending all day on social media.",
      readTime: "5 min read",
      content: `**The mistake:** Treating each platform as a separate full-time job — writing unique content, posting manually, tracking separately.

**The fix:** Hub-and-spoke distribution.

**How it works:**
1. Create one piece of "pillar" content per week — a well-produced short video, a tutorial, a story.
2. Upload it to Clip Dash once.
3. Let Clip Dash distribute it to all 8 platforms simultaneously.
4. Spend your "social time" engaging on your top 1–2 platforms only.

**Why it works:** Your audience on each platform discovers you organically. You don't need to manually post to TikTok AND Instagram AND YouTube AND LinkedIn. The automation handles distribution; your energy goes to community.

**How to find your top platforms:** Use Clip Dash's Analytics page after 30 days of posting. Look at which platforms drive real engagement (comments, watch time) vs. vanity views. Double down on those 1–2 platforms for engagement; let the others run on autopilot.

**Signs you're burning out on content:**
- Dreading upload days
- Posting inconsistently "because you don't have time"
- Spending more time on logistics than creation

Clip Dash was built specifically to eliminate the logistics. If you're still spending hours manually posting, you're working against the tool. Set up your Queue, batch your content, and reclaim your creative energy.`,
    },
  },
};

export type SupportMessages = typeof support;
