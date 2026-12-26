import Link from "next/link";
import { notFound } from "next/navigation";
import { CaretLeft, ArrowSquareOut } from "@phosphor-icons/react/dist/ssr";
import { ComingSoonBadge, ComingSoonNote } from "@/components/ComingSoonBadge";
import { LogoLink } from "@/components/LogoLink";
import type { Metadata } from "next";

type Feature = { label: string; detail: string };

const PLATFORM_CONTENT: Record<string, {
  name: string;
  color: string;
  signupUrl: string;
  features: Feature[];
  note?: string;
}> = {
  youtube: {
    name: "YouTube",
    color: "from-red-500/[0.08] via-transparent to-transparent",
    signupUrl: "https://www.youtube.com/create_channel",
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
    color: "from-pink-500/[0.07] via-cyan-500/[0.04] to-transparent",
    signupUrl: "https://www.tiktok.com/signup",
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
    color: "from-purple-500/[0.07] via-pink-500/[0.04] to-transparent",
    signupUrl: "https://www.instagram.com/accounts/emailsignup/",
    features: [
      { label: "Post Type", detail: "Choose between Reel (standard video post) or Story (disappears after 24 hours)." },
      { label: "First Comment", detail: "Write a first comment (great for hashtags) and Clip Dash adds it under your Reel after it publishes. Not available for Stories." },
      { label: "Video Processing", detail: "Instagram processes the video first. Clip Dash checks on it and publishes the post when it is ready." },
    ],
    note: "Only Instagram Business and Creator accounts are supported. Personal accounts cannot use the Content Publishing API. You can switch your account type for free in the Instagram app under Settings → Account → Switch to Professional Account.",
  },
  facebook: {
    name: "Facebook",
    color: "from-blue-500/[0.08] via-transparent to-transparent",
    signupUrl: "https://www.facebook.com/",
    features: [
      { label: "Page Publishing", detail: "Videos are posted to your Facebook Page (not your personal profile)." },
      { label: "Title & Description", detail: "The global title and description are used as the video title and description on Facebook." },
      { label: "Thumbnail", detail: "Upload a custom thumbnail to display before the video plays." },
    ],
  },
  linkedin: {
    name: "LinkedIn",
    color: "from-blue-600/[0.07] via-transparent to-transparent",
    signupUrl: "https://www.linkedin.com/signup",
    features: [
      { label: "Video Post", detail: "Videos are uploaded as native LinkedIn video posts on your personal profile." },
      { label: "Commentary", detail: "The post title and description are sent as the post text accompanying the video." },
      { label: "Thumbnail", detail: "A custom thumbnail can be uploaded alongside the video." },
    ],
  },
  x: {
    name: "X (Twitter)",
    color: "from-white/[0.05] via-transparent to-transparent",
    signupUrl: "https://x.com/i/flow/signup",
    features: [
      { label: "Video Upload", detail: "The video is attached to your post on X. X allows one X account per post." },
      { label: "Caption", detail: "The post description is used as the X post text (max 280 characters)." },
      { label: "Who can reply", detail: "Choose who may reply to the post: everyone, or a smaller group such as the accounts you follow." },
      { label: "Secure sign-in", detail: "You approve Clip Dash on X itself, so we never see your X password." },
    ],
  },
  bluesky: {
    name: "Bluesky",
    color: "from-sky-500/[0.07] via-transparent to-transparent",
    signupUrl: "https://bsky.app",
    features: [
      { label: "Video Posts", detail: "Videos are uploaded as native Bluesky video embeds using the AT Protocol API." },
      { label: "Caption", detail: "The post description is used as the Bluesky post text." },
      { label: "App Password", detail: "Bluesky uses app passwords instead of OAuth — create one at bsky.app → Settings → App Passwords. Your main password is never stored." },
      { label: "Video Processing", detail: "Bluesky processes the video first. Clip Dash checks on it and publishes the post when it is ready." },
    ],
    note: "Connect Bluesky using your handle (e.g. you.bsky.social) and an App Password generated in your Bluesky settings. Regular account passwords are not accepted.",
  },
  pinterest: {
    name: "Pinterest",
    color: "from-red-500/[0.08] via-transparent to-transparent",
    signupUrl: "https://www.pinterest.com/business/create/",
    features: [
      { label: "Video Pin", detail: "Videos are published as native Pinterest video Pins via the Pinterest API v5." },
      { label: "Board Selection", detail: "Choose which board each Pin publishes to from your connected account's boards." },
      { label: "Title & Description", detail: "The post title becomes the Pin title and the description becomes the Pin description." },
      { label: "Destination Link", detail: "Attach a destination URL so the Pin drives traffic back to your site, channel, or link-in-bio page." },
    ],
    note: "Pinterest requires a business account (free to convert from a personal account) to publish via the API.",
  },
};

export function generateStaticParams() {
  return Object.keys(PLATFORM_CONTENT).map((key) => ({ platform: key }));
}

export async function generateMetadata(props: { params: Promise<{ platform: string }> }): Promise<Metadata> {
  const params = await props.params;
  const content = PLATFORM_CONTENT[params.platform];
  if (!content) return {};
  return {
    title: `Schedule ${content.name} videos`,
    description: `Upload a video once and schedule it to ${content.name} and seven other platforms with Clip Dash.`,
  };
}

export default async function PlatformDetailPage(props: { params: Promise<{ platform: string }> }) {
  const params = await props.params;
  const content = PLATFORM_CONTENT[params.platform];
  if (!content) notFound();

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className={`absolute top-0 left-1/2 h-[700px] w-[900px] -translate-x-1/2 rounded-full bg-gradient-to-b ${content.color} blur-3xl`} />
      </div>

      <nav aria-label="Main" className="border-b border-white/5">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
          <LogoLink className="flex items-center" />
          <div className="flex items-center gap-2 sm:gap-3">
            <Link href="/login" className="whitespace-nowrap rounded-full px-3 py-2 text-sm text-white/70 hover:text-white transition-colors sm:px-4">
              Sign In
            </Link>
            <Link href="/login?mode=signup" className="whitespace-nowrap rounded-full bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-white/90 transition-colors sm:px-5">
              Get Started
            </Link>
          </div>
        </div>
      </nav>

      <div className="mx-auto max-w-3xl px-6 py-20">
        <Link href="/platforms" className="inline-flex items-center gap-1 text-sm text-white/60 hover:text-white/90 transition-colors mb-10">
          <CaretLeft className="w-4 h-4" weight="bold" />
          All platforms
        </Link>

        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Schedule {content.name} videos with Clip Dash</h1>
          <ComingSoonBadge provider={params.platform} className="!text-xs !px-2.5 !py-1" />
        </div>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-white/70 sm:text-lg">
          Upload a video once, pick a time, and Clip Dash posts it to your {content.name} account. The same upload can go
          to your other platforms too.
        </p>
        <ComingSoonNote provider={params.platform} className="mt-5 max-w-2xl" />

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href="/login?mode=signup"
            className="rounded-full bg-white px-6 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            Start your 7-day free trial
          </Link>
          <Link
            href="/#pricing"
            className="rounded-full border border-white/15 bg-white/5 px-6 py-3 text-sm font-medium text-white/80 hover:bg-white/10 transition-colors"
          >
            See pricing
          </Link>
        </div>
        <p className="mt-3 text-xs text-white/60">Card required at checkout. No charge until the trial ends.</p>
        <p className="mt-2 text-xs text-white/60">
          This signs you up for Clip Dash, a separate service. It is not run by {content.name}: you connect the{" "}
          {content.name} account you already have.
        </p>

        {/* How it works */}
        <div className="mt-14">
          <h2 className="text-xl font-semibold mb-5">How it works</h2>
          <ol className="space-y-3">
            {[
              `Connect your ${content.name} account to Clip Dash.`,
              "Upload a video, or paste a Twitch or Kick clip link.",
              `Set the ${content.name} options below, choose a time, and schedule. Clip Dash posts it for you, even when you are offline.`,
            ].map((step, i) => (
              <li key={step} className="flex gap-3 rounded-2xl border border-white/10 bg-white/[0.02] px-5 py-4">
                <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white/70">
                  {i + 1}
                </span>
                <span className="text-sm leading-relaxed text-white/70">{step}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* Features */}
        <div className="mt-14">
          <h2 className="text-xl font-semibold mb-5">{content.name} options in Clip Dash</h2>

          {content.note && (
            <div className="mb-5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-4 py-3 text-sm text-amber-200/80">
              <span className="font-medium">Note: </span>{content.note}
            </div>
          )}

          <div className="space-y-3">
            {content.features.map((f) => (
              <div key={f.label} className="rounded-2xl border border-white/10 bg-white/[0.02] px-5 py-4">
                <p className="text-sm font-semibold text-white">{f.label}</p>
                <p className="mt-1 text-sm text-white/60">{f.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-14 rounded-2xl border border-blue-500/20 bg-blue-500/[0.04] p-6 text-center">
          <p className="text-base font-semibold">Ready to schedule your first post?</p>
          <p className="mt-2 text-sm text-white/60">Connect your {content.name} account in Settings and start scheduling.</p>
          <Link
            href="/login?mode=signup"
            className="mt-5 inline-block rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            Start your 7-day free trial
          </Link>
        </div>

        <p className="mt-10 text-center text-sm text-white/60">
          No {content.name} account yet? You make one on {content.name} itself, not here:{" "}
          <a
            href={content.signupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-white/80 underline underline-offset-2 hover:text-white transition-colors"
          >
            open {content.name}
            <ArrowSquareOut className="ml-1 inline h-3.5 w-3.5" weight="bold" aria-label="(opens in a new tab)" />
          </a>
        </p>
      </div>

      <footer className="border-t border-white/5 mt-10">
        <div className="mx-auto max-w-6xl px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-white/60">
          <span>&copy; {new Date().getFullYear()} Clip Dash</span>
          <div className="flex gap-6">
            <Link href="/" className="hover:text-white/90 transition-colors">Home</Link>
            <Link href="/platforms" className="hover:text-white/90 transition-colors">Platforms</Link>
            <Link href="/terms" className="hover:text-white/90 transition-colors">Terms</Link>
            <Link href="/privacy" className="hover:text-white/90 transition-colors">Privacy</Link>
          </div>
        </div>
      </footer>
    </main>
  );
}
