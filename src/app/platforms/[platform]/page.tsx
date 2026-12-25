import Link from "next/link";
import { notFound } from "next/navigation";
import { CaretLeft, ArrowSquareOut } from "@phosphor-icons/react/dist/ssr";
import { ComingSoonBadge, ComingSoonNote } from "@/components/ComingSoonBadge";
import { LogoLink } from "@/components/LogoLink";
import type { Metadata } from "next";

type Feature = { label: string; detail: string };

const PLATFORM_CONTENT: Record<string, {
  name: string;
  tagline: string;
  color: string;
  description: string;
  signupUrl: string;
  signupLabel: string;
  why: string[];
  features: Feature[];
  note?: string;
}> = {
  youtube: {
    name: "YouTube",
    tagline: "The World's Largest Video Platform",
    color: "from-red-500/[0.08] via-transparent to-transparent",
    description: "YouTube is the second most visited website on the internet with over 2 billion logged-in users per month. It's the top destination for long-form video content, tutorials, vlogs, gaming, and entertainment. Videos on YouTube have an indefinite shelf life — a video you post today can still drive views years from now.",
    signupUrl: "https://www.youtube.com/create_channel",
    signupLabel: "Create a YouTube Channel",
    why: [
      "YouTube has the best long-term content discovery of any platform — videos rank in Google Search and surface in YouTube recommendations for years.",
      "Monetization is built-in: once you hit 1,000 subscribers and 4,000 watch hours, you can join the YouTube Partner Program and earn ad revenue.",
      "YouTube Shorts lets you repurpose your short-form content to compete in the algorithm alongside TikTok and Instagram Reels.",
      "Subscribers receive notifications and your content appears in their feed, creating a loyal recurring audience unlike on algorithm-only platforms.",
    ],
    features: [
      { label: "Privacy", detail: "Choose Public, Unlisted, or Private for each upload." },
      { label: "Thumbnail", detail: "Upload a custom thumbnail (1280×720 recommended) that replaces the auto-generated preview." },
      { label: "Category", detail: "Select from all 14 YouTube categories including Gaming, Education, Entertainment, and more." },
      { label: "Notify Subscribers", detail: "Toggle whether subscribers receive a notification when the video goes live." },
      { label: "Allow Comments", detail: "Enable or disable the comments section on the video." },
      { label: "Allow Embedding", detail: "Control whether other sites can embed your video." },
      { label: "Made for Kids", detail: "Mark videos as made for kids per YouTube's COPPA requirements." },
      { label: "Public Statistics", detail: "Choose whether the video's extended statistics are public. YouTube still shows its likes and views." },
    ],
  },
  tiktok: {
    name: "TikTok",
    tagline: "The Short-Form Video Giant",
    color: "from-pink-500/[0.07] via-cyan-500/[0.04] to-transparent",
    description: "TikTok is the fastest-growing social platform in history with over 1 billion active users. Its algorithm is unmatched at surfacing content to new audiences — even a brand-new account with zero followers can go viral overnight. If you want to grow quickly, TikTok is where it happens.",
    signupUrl: "https://www.tiktok.com/signup",
    signupLabel: "Create a TikTok Account",
    why: [
      "TikTok's For You Page algorithm is the most powerful organic discovery engine on any platform — you don't need followers to reach millions.",
      "TikTok trends move fast: posting consistently gives you repeated opportunities to catch a trending sound or format and multiply your reach.",
      "The platform skews young (Gen Z and Millennials), making it the best place to build a young, engaged audience from scratch.",
      "TikTok's Creator Rewards Program and TikTok Shop open monetization paths once you meet their eligibility requirements.",
    ],
    features: [
      { label: "Privacy Level", detail: "Options are dynamically loaded from your TikTok creator info: Public, Friends, Followers, or Private (Self Only)." },
      { label: "Allow Comments", detail: "Toggle whether viewers can comment on the post." },
      { label: "Allow Duet", detail: "Enable or disable the Duet feature for this video." },
      { label: "Allow Stitch", detail: "Enable or disable the Stitch feature for this video." },
      { label: "Commercial Disclosure", detail: "Required by TikTok for promotional content. Includes Promotional Content (Your Own Brand) and Paid Partnership options." },
      { label: "AI-Generated Content", detail: "Flag the video as AI-generated per TikTok's disclosure requirements." },
      { label: "Music Usage Confirmation", detail: "Confirm you have the rights to use any music in the video as required by TikTok." },
    ],
  },
  instagram: {
    name: "Instagram",
    tagline: "Reels, Stories & Visual Content",
    color: "from-purple-500/[0.07] via-pink-500/[0.04] to-transparent",
    description: "Instagram has over 2 billion monthly active users and is the dominant platform for visual storytelling, lifestyle content, and brand building. Instagram Reels get the highest organic reach of any Instagram content type — they're surfaced to non-followers in the Explore tab and Reels feed.",
    signupUrl: "https://www.instagram.com/accounts/emailsignup/",
    signupLabel: "Create an Instagram Account",
    why: [
      "Instagram Reels are currently prioritized in the algorithm — they reach non-followers and are the fastest way to grow an Instagram following in 2025.",
      "Instagram's shopping and brand partnership ecosystem is the most mature of any platform, making it the top choice for product-focused creators.",
      "Stories create daily touchpoints with your existing followers, keeping engagement high between major posts.",
      "Instagram and Facebook share the same Meta ecosystem, so connecting one account makes it easy to cross-post to both platforms.",
    ],
    features: [
      { label: "Post Type", detail: "Choose between Reel (standard video post) or Story (disappears after 24 hours)." },
      { label: "First Comment", detail: "Write a first comment (great for hashtags) and Clip Dash adds it under your Reel after it publishes. Not available for Stories." },
      { label: "Async Publishing", detail: "Instagram requires a two-phase publish: Clip Dash creates a media container, then polls until Instagram finishes processing before publishing." },
    ],
    note: "Only Instagram Business and Creator accounts are supported. Personal accounts cannot use the Content Publishing API. You can switch your account type for free in the Instagram app under Settings → Account → Switch to Professional Account.",
  },
  facebook: {
    name: "Facebook",
    tagline: "The World's Largest Social Network",
    color: "from-blue-500/[0.08] via-transparent to-transparent",
    description: "Facebook has over 3 billion monthly active users, making it the largest social network on the planet. While it skews older than TikTok and Instagram, Facebook's scale means even modest engagement rates translate to large absolute numbers. Facebook Pages are essential for business and brand creators.",
    signupUrl: "https://www.facebook.com/",
    signupLabel: "Create a Facebook Account",
    why: [
      "Facebook's sheer scale means your content can reach audiences that don't use any other platform — particularly users 35 and older.",
      "Facebook Groups are the most powerful community-building tool available: creators can build deeply engaged niche communities around their content.",
      "Facebook video gets over 8 billion views per day — native video (uploaded directly, not linked from YouTube) gets dramatically more reach.",
      "The Meta ads ecosystem lets you promote your best-performing organic posts to precisely targeted audiences when you're ready to invest in growth.",
    ],
    features: [
      { label: "Page Publishing", detail: "Videos are posted to your Facebook Page (not your personal profile)." },
      { label: "Title & Description", detail: "The global title and description are used as the video title and description on Facebook." },
      { label: "Thumbnail", detail: "Upload a custom thumbnail to display before the video plays." },
    ],
  },
  linkedin: {
    name: "LinkedIn",
    tagline: "Professional & B2B Content",
    color: "from-blue-600/[0.07] via-transparent to-transparent",
    description: "LinkedIn has over 1 billion members and is the undisputed #1 platform for professional content, B2B marketing, and thought leadership. LinkedIn video gets 5× more engagement than text posts on average. If your content targets professionals, entrepreneurs, or business audiences, LinkedIn is essential.",
    signupUrl: "https://www.linkedin.com/signup",
    signupLabel: "Create a LinkedIn Account",
    why: [
      "LinkedIn's audience is uniquely high-intent: users come to learn and do business, so professional content converts far better than on entertainment-first platforms.",
      "LinkedIn's algorithm currently rewards video heavily — native video gets more reach than any other content type on the platform.",
      "Thought leadership content compounds over time: a well-performing LinkedIn post can continue to drive profile views and follower growth for weeks.",
      "LinkedIn is the best platform for B2B creators, consultants, coaches, and anyone whose audience includes decision-makers and professionals.",
    ],
    features: [
      { label: "Video Post", detail: "Videos are uploaded as native LinkedIn video posts on your personal profile." },
      { label: "Commentary", detail: "The post title and description are sent as the post text accompanying the video." },
      { label: "Thumbnail", detail: "A custom thumbnail can be uploaded alongside the video." },
    ],
  },
  x: {
    name: "X (Twitter)",
    tagline: "Real-Time Conversation at Scale",
    color: "from-white/[0.05] via-transparent to-transparent",
    description: "X (formerly Twitter) has over 500 million monthly active users and is the dominant platform for real-time conversation, breaking news, and direct creator-to-audience engagement. Short-form video on X gets strong organic reach, especially when paired with trending topics and replies.",
    signupUrl: "https://x.com/i/flow/signup",
    signupLabel: "Create an X Account",
    why: [
      "X's real-time nature means content tied to trending topics, live events, or breaking news can go viral within hours — faster than any other platform.",
      "Video on X receives priority placement in the For You feed, giving even smaller accounts a chance to break through to new audiences organically.",
      "X is the best platform for direct audience interaction — replies, quote posts, and threads let you build a community around your content in real time.",
      "The X Premium subscription program rewards creators with ad revenue share once you hit follower and impression thresholds.",
    ],
    features: [
      { label: "Video Upload", detail: "Videos are uploaded in chunks through the X API and attached to your post. X allows one X account per post." },
      { label: "Caption", detail: "The post description is used as the X post text (max 280 characters for standard accounts; longer for X Premium)." },
      { label: "OAuth 2.0 + PKCE", detail: "X uses OAuth 2.0 with PKCE for secure authorization — no password is ever stored. Tokens are automatically refreshed before expiry." },
    ],
  },
  bluesky: {
    name: "Bluesky",
    tagline: "Decentralized & Creator-First Social",
    color: "from-sky-500/[0.07] via-transparent to-transparent",
    description: "Bluesky is the fastest-growing decentralized social platform built on the AT Protocol, with over 30 million users and growing rapidly. Unlike algorithmic platforms, Bluesky uses a chronological feed by default — your content is seen when it's posted, not buried by an algorithm. It's attracting a tech-savvy, creator-friendly audience.",
    signupUrl: "https://bsky.app",
    signupLabel: "Create a Bluesky Account",
    why: [
      "Bluesky's chronological feed means your posts reach your followers when you post them — no algorithmic gatekeeping or pay-to-play suppression.",
      "Bluesky's user base skews toward tech, journalism, and creative professionals who are actively seeking alternatives to mainstream platforms.",
      "The AT Protocol means you own your content and identity — you can migrate your account and followers to any AT Protocol server without losing your audience.",
      "Bluesky is still in a growth phase where early creators are building significant followings with relatively little competition compared to mature platforms.",
    ],
    features: [
      { label: "Video Posts", detail: "Videos are uploaded as native Bluesky video embeds using the AT Protocol API." },
      { label: "Caption", detail: "The post description is used as the Bluesky post text." },
      { label: "App Password Auth", detail: "Bluesky uses app passwords instead of OAuth — create one at bsky.app → Settings → App Passwords. Your main password is never stored." },
      { label: "Video Processing", detail: "Bluesky processes the video first. Clip Dash checks on it and publishes the post when it is ready." },
    ],
    note: "Connect Bluesky using your handle (e.g. you.bsky.social) and an App Password generated in your Bluesky settings. Regular account passwords are not accepted.",
  },
  pinterest: {
    name: "Pinterest",
    tagline: "The Long-Tail Discovery Engine",
    color: "from-red-500/[0.08] via-transparent to-transparent",
    description: "Pinterest has over 500 million monthly active users who arrive with intent — they're actively searching for ideas to save, plan, and buy. Unlike feed-based platforms where a post dies in 48 hours, Pins keep surfacing in Pinterest search and Google Images for months or years after you publish. Video Pins get preferential placement and are still under-supplied relative to demand.",
    signupUrl: "https://www.pinterest.com/business/create/",
    signupLabel: "Create a Pinterest Business Account",
    why: [
      "Pinterest is a search engine wearing a social network's clothes. A Pin you publish today can still be driving traffic a year from now, which is the opposite of how TikTok and Instagram behave.",
      "Pinterest users show up in planning mode rather than passive-scroll mode, so click-through to external links is dramatically higher than on any feed-based platform.",
      "Video Pins are still under-supplied relative to how much Pinterest promotes them — the same short-form video you already made for Reels performs here with no extra work.",
      "Pins rank in Google Images and Google's main index, so publishing to Pinterest is effectively free SEO surface area for your video content.",
    ],
    features: [
      { label: "Video Pin", detail: "Videos are published as native Pinterest video Pins via the Pinterest API v5." },
      { label: "Board Selection", detail: "Choose which board each Pin publishes to from your connected account's boards." },
      { label: "Title & Description", detail: "The post title becomes the Pin title and the description becomes the Pin description — both are indexed by Pinterest search, so keywords matter here more than on other platforms." },
      { label: "Destination Link", detail: "Attach a destination URL so the Pin drives traffic back to your site, channel, or link-in-bio page." },
    ],
    note: "Pinterest requires a business account (free to convert from a personal account) to publish via the API.",
  },
};

export function generateStaticParams() {
  return Object.keys(PLATFORM_CONTENT).map((key) => ({ platform: key }));
}

export function generateMetadata({ params }: { params: { platform: string } }): Metadata {
  const content = PLATFORM_CONTENT[params.platform];
  if (!content) return {};
  return {
    title: `Schedule ${content.name} videos`,
    description: `Upload a video once and schedule it to ${content.name} and seven other platforms with Clip Dash.`,
  };
}

export default function PlatformDetailPage({ params }: { params: { platform: string } }) {
  const content = PLATFORM_CONTENT[params.platform];
  if (!content) notFound();

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className={`absolute top-0 left-1/2 h-[700px] w-[900px] -translate-x-1/2 rounded-full bg-gradient-to-b ${content.color} blur-3xl`} />
      </div>

      <nav className="border-b border-white/5">
        <div className="mx-auto max-w-6xl px-6 py-4 flex items-center justify-between">
          <LogoLink className="flex items-center" />
          <Link href="/login?mode=signup" className="rounded-full bg-white px-5 py-2 text-sm font-semibold text-black hover:bg-white/90 transition-colors">
            Get Started
          </Link>
        </div>
      </nav>

      <div className="mx-auto max-w-3xl px-6 py-20">
        <Link href="/platforms" className="inline-flex items-center gap-1 text-sm text-white/40 hover:text-white/70 transition-colors mb-10">
          <CaretLeft className="w-4 h-4" weight="bold" />
          All platforms
        </Link>

        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-4xl font-bold tracking-tight">{content.name}</h1>
          <ComingSoonBadge provider={params.platform} className="!text-xs !px-2.5 !py-1" />
        </div>
        <p className="mt-2 text-base text-white/40">{content.tagline}</p>
        <ComingSoonNote provider={params.platform} className="mt-5 max-w-2xl" />
        <p className="mt-5 text-base text-white/55 leading-relaxed max-w-2xl">{content.description}</p>

        <a
          href={content.signupUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-white/70 hover:bg-white/10 hover:text-white transition-colors"
        >
          {content.signupLabel}
          <ArrowSquareOut className="w-3.5 h-3.5 opacity-60" weight="bold" />
        </a>


        {/* Why post here */}
        <div className="mt-14">
          <h2 className="text-xl font-semibold mb-5">Why post on {content.name}?</h2>
          <div className="space-y-3">
            {content.why.map((reason, i) => (
              <div key={i} className="flex gap-3 rounded-2xl border border-white/10 bg-white/[0.02] px-5 py-4">
                <div className="mt-0.5 shrink-0 w-5 h-5 rounded-full bg-white/10 flex items-center justify-center text-xs text-white/50 font-semibold">
                  {i + 1}
                </div>
                <p className="text-sm text-white/60 leading-relaxed">{reason}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Features */}
        <div className="mt-14">
          <h2 className="text-xl font-semibold mb-5">Clip Dash Settings for {content.name}</h2>

          {content.note && (
            <div className="mb-5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-4 py-3 text-sm text-amber-200/80">
              <span className="font-medium">Note: </span>{content.note}
            </div>
          )}

          <div className="space-y-3">
            {content.features.map((f) => (
              <div key={f.label} className="rounded-2xl border border-white/10 bg-white/[0.02] px-5 py-4">
                <p className="text-sm font-semibold text-white">{f.label}</p>
                <p className="mt-1 text-sm text-white/50">{f.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-14 rounded-2xl border border-blue-500/20 bg-blue-500/[0.04] p-6 text-center">
          <p className="text-base font-semibold">Ready to schedule your first post?</p>
          <p className="mt-2 text-sm text-white/50">Connect your {content.name} account in Settings and start scheduling.</p>
          <Link
            href="/login?mode=signup"
            className="mt-5 inline-block rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            Get Started Free
          </Link>
        </div>
      </div>

      <footer className="border-t border-white/5 mt-10">
        <div className="mx-auto max-w-6xl px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-white/30">
          <span>&copy; {new Date().getFullYear()} Clip Dash</span>
          <div className="flex gap-6">
            <Link href="/" className="hover:text-white/60 transition-colors">Home</Link>
            <Link href="/platforms" className="hover:text-white/60 transition-colors">Platforms</Link>
            <Link href="/terms" className="hover:text-white/60 transition-colors">Terms</Link>
            <Link href="/privacy" className="hover:text-white/60 transition-colors">Privacy</Link>
          </div>
        </div>
      </footer>
    </main>
  );
}
