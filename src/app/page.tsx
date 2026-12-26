"use client";

import { useEffect, useState, Fragment } from "react";
import { supabase } from "./login/supabaseClient";
import {
  ShareNetwork, LinkSimple, UsersThree, Sparkle, SquaresFour, Calendar,
  Lightning, Check, Clock, ArrowRight,
} from "@phosphor-icons/react/dist/ssr";
import { ComingSoonBadge } from "@/components/ComingSoonBadge";
import { LogoLink } from "@/components/LogoLink";

const FAQ_ITEMS = [
  {
    q: "Why switch from Buffer or Hootsuite?",
    a: "Clip Dash is built specifically for video creators. You upload a video once, set platform-specific options like TikTok privacy levels, Instagram Reels vs. Stories, and YouTube visibility, get AI hashtag suggestions, and choose between multiple connected accounts per platform.",
  },
  {
    q: "What platforms do you support?",
    a: "YouTube, TikTok, Instagram (Reels & Stories), Facebook, LinkedIn, Bluesky, X (Twitter), and Pinterest (video pins to any of your boards). Connect as many accounts per platform as you like and post to all of them from one upload. X is the exception: its rules allow one X account per post.",
  },
  {
    q: "Can I import clips from Twitch or Kick?",
    a: "Yes. Paste a Twitch or Kick clip link on the uploads page and Clip Dash imports it into your library so you can cross-post it across your connected platforms.",
  },
  {
    q: "Is the link in bio page really free?",
    a: "Yes — it's included with every Clip Dash subscription at no extra cost, on both the Creator and Team plans. You get a page at your own handle with unlimited links, a click count for each link, a custom avatar, bio, accent colour, and light or dark theme. It also fills its Recent Content grid automatically from the videos you've already published through Clip Dash, so it stays current without you touching it.",
  },
  {
    q: "How many social accounts can I connect per platform?",
    a: "Unlimited. Connect multiple YouTube channels, TikTok accounts, Instagram profiles, and more. When scheduling, you choose which accounts to post to — including all of them at once with a single upload. X allows one account per post.",
  },
  {
    q: "What types of content can I post?",
    a: "Video: YouTube videos and Shorts, TikTok videos, Instagram Reels (up to 15 min / 300 MB) and Stories (up to 60 seconds), Facebook videos, LinkedIn videos, Bluesky videos (up to 10 min / 300 MB), X videos, and Pinterest video pins. Each platform sets its own size and length limits, and your files also count toward your plan's storage. Twitch and Kick clip imports go up to 2 GB.",
  },
  {
    q: "How much storage do I get?",
    a: "25 GB of active storage on Creator and 50 GB on Team. Videos are automatically deleted from our storage after they've posted to all your selected platforms, which frees the space again. Videos from failed posts may be removed once about 30 days have passed since their scheduled time. Drafts stay, and count toward your storage, until you delete them.",
  },
  {
    q: "Will my posts get less reach using this app?",
    a: "No. Clip Dash publishes through each platform's official API, as other scheduling tools do. We don't know of any reach penalty for posts published this way.",
  },
  {
    q: "Do I need to share my social media passwords?",
    a: "Never. You sign in directly with each platform (OAuth) and we only receive an access token. Bluesky is different: you create an App Password there, which we use once to sign in and don't store. Never enter your main Bluesky password.",
  },
  {
    q: "How many posts can I schedule per month?",
    a: "Unlimited on both plans. No posting caps.",
  },
  {
    q: "Can I post to multiple accounts at the same time?",
    a: "Yes. If you have two YouTube channels connected, you can check both when scheduling and Clip Dash will post the same video to both automatically. X is the exception, with one account per post.",
  },
  {
    q: "Do I need a credit card for the free trial?",
    a: "You can create an account without one. Starting the 7-day trial does ask for a card at checkout. You aren't charged until the trial ends, and you can cancel before then.",
  },
  {
    q: "Can I cancel anytime?",
    a: "Yes. Cancel from Settings → Subscription at any time. You keep access until the end of your current billing period.",
  },
  {
    q: "Can I get a refund?",
    a: "Refunds are covered in section 10 of our Terms of Service (clipdash.org/terms). If a charge looks wrong, email support@clipdash.org and we'll look into it.",
  },
  {
    q: "I have another question",
    a: "Email us at support@clipdash.org and we'll get back to you within one business day.",
  },
];

function FaqAccordion() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="relative z-10 mx-auto max-w-3xl px-6 py-20">
      <div className="text-center mb-12">
        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">Frequently asked questions</h2>
        <p className="mt-4 text-white/40 text-lg">Everything you need to know before getting started.</p>
      </div>
      <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
        {FAQ_ITEMS.map((item, i) => (
          <div key={i}>
            <button
              type="button"
              className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left transition-colors hover:bg-white/[0.03]"
              onClick={() => setOpen(open === i ? null : i)}
              aria-expanded={open === i}
            >
              <span className="text-base font-medium text-white/90">{item.q}</span>
              <span className="shrink-0 text-lg text-white/40 leading-none">{open === i ? "−" : "+"}</span>
            </button>
            {open === i && (
              <div className="px-6 pb-5 text-sm text-white/55 leading-relaxed border-t border-white/5">
                <p className="pt-4">{item.a}</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function Home() {
  const [user, setUser] = useState<{ email?: string } | null>(null);
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "annual">("monthly");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
    });
  }, []);

  return (
    <main className="min-h-screen bg-[#050505] text-white relative overflow-hidden">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: FAQ_ITEMS.map((item) => ({
              "@type": "Question",
              name: item.q,
              acceptedAnswer: {
                "@type": "Answer",
                text: item.a,
              },
            })),
          }),
        }}
      />
      {/* Nav */}
      <nav className="relative z-10 border-b border-white/5">
        <div className="mx-auto max-w-6xl px-6 py-4 flex items-center justify-between">
          <LogoLink className="flex items-center" />
          <div className="flex items-center gap-3">
            {user ? (
              <>
                <span className="hidden sm:inline text-sm text-white/40">{user.email}</span>
                <a
                  href="/dashboard"
                  className="rounded-full bg-white px-5 py-2 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
                >
                  Open Dashboard
                </a>
              </>
            ) : (
              <>
                <a
                  href="/login"
                  className="rounded-full border border-white/10 bg-white/5 whitespace-nowrap px-4 py-2 text-sm text-white/70 sm:px-5 hover:bg-white/10 transition-colors"
                >
                  Sign In
                </a>
                <a
                  href="/login?mode=signup"
                  className="rounded-full bg-white whitespace-nowrap px-4 py-2 text-sm font-semibold text-black hover:bg-white/90 transition-colors sm:px-5"
                >
                  Get Started
                </a>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="relative z-10 mx-auto max-w-5xl px-6 pt-24 pb-6 text-center">
        {/* Radial gradient bloom */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="absolute left-1/2 top-0 -translate-x-1/2 h-[500px] w-[900px] rounded-full bg-[radial-gradient(ellipse_at_top,rgba(96,165,250,0.11)_0%,rgba(167,139,250,0.07)_45%,transparent_70%)] blur-3xl" />
        </div>
        <div className="inline-block rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-xs text-white/60 mb-8">
          Built for video creators — not brands
        </div>
        <h1 className="text-4xl sm:text-6xl lg:text-7xl font-bold tracking-tight leading-[1.1]">
          Upload once.{" "}
          <span className="bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
            Post everywhere.
          </span>
        </h1>
        <p className="mt-6 text-lg sm:text-xl text-white/50 max-w-2xl mx-auto leading-relaxed">
          Stop logging into 8 apps to post the same video. Upload once or use a Twitch/Kick clip link to auto-publish to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest.</p>
        <div className="mt-10 flex flex-col sm:flex-row items-center justify-center gap-4">
          {user ? (
            <a
              href="/dashboard"
              className="rounded-full bg-white px-8 py-3.5 text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              Open Dashboard
            </a>
          ) : (
            <a
              href="/login?mode=signup"
              className="rounded-full bg-white px-8 py-3.5 text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              Try For Free →
            </a>
          )}
          <a
            href="#how"
            className="rounded-full border border-white/10 bg-white/5 px-8 py-3.5 text-base text-white/70 hover:bg-white/10 transition-colors"
          >
            How it works
          </a>
        </div>

        {/* Platform icons */}
        <div className="mx-auto mt-14 grid max-w-[260px] grid-cols-4 place-items-center gap-7 sm:flex sm:max-w-none sm:justify-center" aria-label="Supported platforms">
          {[
            { delay: "0s",     color: "text-red-400",    glow: "drop-shadow(0 0 6px rgb(248 113 113)) drop-shadow(0 0 14px rgb(248 113 113 / 0.5))",  svg: <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814ZM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg> },
            { delay: "0.55s",  color: "text-white/70",   glow: "drop-shadow(0 0 6px rgb(255 255 255)) drop-shadow(0 0 14px rgb(255 255 255 / 0.4))",   svg: <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z"/></svg> },
            { delay: "1.1s",   color: "text-pink-400",   glow: "drop-shadow(0 0 6px rgb(244 114 182)) drop-shadow(0 0 14px rgb(244 114 182 / 0.5))",  svg: <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069ZM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0Zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324ZM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881Z"/></svg> },
            { delay: "1.65s",  color: "text-blue-400",   glow: "drop-shadow(0 0 6px rgb(96 165 250)) drop-shadow(0 0 14px rgb(96 165 250 / 0.5))",    svg: <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z"/></svg> },
            { delay: "2.2s",   color: "text-blue-300",   glow: "drop-shadow(0 0 6px rgb(147 197 253)) drop-shadow(0 0 14px rgb(147 197 253 / 0.5))",  svg: <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286ZM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065Zm1.782 13.019H3.555V9h3.564v11.452ZM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003Z"/></svg> },
            { delay: "2.75s",  color: "text-sky-400",    glow: "drop-shadow(0 0 6px rgb(56 189 248)) drop-shadow(0 0 14px rgb(56 189 248 / 0.5))",    svg: <svg className="w-6 h-6" viewBox="0 0 360 320" fill="currentColor"><path d="M180 142c-16.3-31.7-60.7-90.8-102-120C38 2 27.5-2 20 2 10 7.5 10 25.5 10 35V90c0 50 38 65 76 73-38 8-76 23-76 73v55c0 9.5 0 27.5 10 33 7.5 4 18 0 58-20 41.3-29.2 85.7-88.3 102-120zm0 0c16.3-31.7 60.7-90.8 102-120 40-20 50.5-24 58-20 10 5.5 10 23.5 10 33v55c0 50-38 65-76 73 38 8 76 23 76 73v55c0 9.5 0 27.5-10 33-7.5 4-18 0-58-20C240.7 230.8 196.3 171.7 180 142z"/></svg> },
            { delay: "3.3s",   color: "text-white/75",   glow: "drop-shadow(0 0 6px rgb(255 255 255 / 0.8)) drop-shadow(0 0 14px rgb(255 255 255 / 0.35))", svg: <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.746l7.73-8.835L1.254 2.25H8.08l4.259 5.631 5.905-5.631Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z"/></svg> },
            { delay: "3.85s",  color: "text-red-500",    glow: "drop-shadow(0 0 6px rgb(239 68 68)) drop-shadow(0 0 14px rgb(239 68 68 / 0.5))",      svg: <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.373 0 0 5.372 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738a.36.36 0 0 1 .083.345l-.333 1.36c-.053.22-.174.267-.402.161-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.632-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0Z"/></svg> },
          ].map((p, i) => (
            <div
              key={i}
              className={`animate-float ${p.color}`}
              style={{ animationDelay: p.delay, animationDuration: `${3.6 + i * 0.3}s`, filter: p.glow }}
            >
              {p.svg}
            </div>
          ))}
        </div>

        {/* Product screenshot */}
        <div className="mt-14 rounded-2xl border border-white/10 bg-white/[0.02] p-2 shadow-[0_0_100px_rgba(96,165,250,0.12),0_0_50px_rgba(167,139,250,0.08)] text-left">
          <img
            src="/product-scheduler.webp"
            width={1551}
            height={1014}
            alt="Clip Dash scheduling interface — configure platforms, accounts, and preview in one view"
            className="h-auto w-full rounded-xl"
          />
        </div>
      </section>

      {/* Features */}
      <section aria-labelledby="workflow-heading" className="relative z-10 mx-auto max-w-6xl px-6 py-24">
        <div className="text-center mb-12">
          <div className="inline-flex items-center rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-200">
            Workflow
          </div>
          <h2 id="workflow-heading" className="mt-5 text-4xl sm:text-5xl font-bold tracking-tight">
            Built to handle <span className="bg-gradient-to-r from-blue-300 via-violet-300 to-fuchsia-300 bg-clip-text text-transparent">the whole workflow</span>
          </h2>
          <p className="mt-4 text-slate-300 text-lg max-w-2xl mx-auto">One tool to manage your entire content pipeline.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[
            {
              icon: (
                <ShareNetwork className="w-6 h-6" weight="duotone" />
              ),
              title: "8 Platforms, One Workflow",
              desc: "Auto-publish to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest from a single upload.",
              color: "blue",
              category: "Publishing",
              extra: (
                <div aria-hidden="true" className="mt-auto pt-6">
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                  {[
                    { c: "text-red-400",  s: <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814ZM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg> },
                    { c: "text-white/60", s: <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z"/></svg> },
                    { c: "text-pink-400", s: <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0Zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324ZM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881Z"/></svg> },
                    { c: "text-blue-400", s: <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z"/></svg> },
                    { c: "text-blue-300", s: <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286ZM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065Zm1.782 13.019H3.555V9h3.564v11.452ZM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003Z"/></svg> },
                    { c: "text-sky-400",  s: <svg className="w-4 h-4" viewBox="0 0 360 320" fill="currentColor"><path d="M180 142c-16.3-31.7-60.7-90.8-102-120C38 2 27.5-2 20 2 10 7.5 10 25.5 10 35V90c0 50 38 65 76 73-38 8-76 23-76 73v55c0 9.5 0 27.5 10 33 7.5 4 18 0 58-20 41.3-29.2 85.7-88.3 102-120zm0 0c16.3-31.7 60.7-90.8 102-120 40-20 50.5-24 58-20 10 5.5 10 23.5 10 33v55c0 50-38 65-76 73 38 8 76 23 76 73v55c0 9.5 0 27.5-10 33-7.5 4-18 0-58-20C240.7 230.8 196.3 171.7 180 142z"/></svg> },
                    { c: "text-white/60", s: <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.746l7.73-8.835L1.254 2.25H8.08l4.259 5.631 5.905-5.631Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z"/></svg> },
                    { c: "text-red-500",  s: <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.373 0 0 5.372 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738a.36.36 0 0 1 .083.345l-.333 1.36c-.053.22-.174.267-.402.161-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.632-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0Z"/></svg> },
                  ].map((p, i) => <div key={i} className={p.c}>{p.s}</div>)}
                  </div>
                </div>
              ),
            },
            {
              icon: (
                <LinkSimple className="w-6 h-6" weight="duotone" />
              ),
              title: "Import Twitch & Kick Clips by URL",
              desc: "Paste a Twitch or Kick clip link and turn it into a scheduled cross-post without manual downloading or re-uploading.",
              color: "blue",
              category: "Clip imports",
            },
            {
              icon: (
                <UsersThree className="w-6 h-6" weight="duotone" />
              ),
              title: "Multiple Accounts Per Platform",
              desc: "Connect multiple YouTube channels, TikTok accounts, or Instagram profiles and post to all of them at once (X allows one account per post).",
              color: "purple",
              category: "Account management",
            },
            {
              icon: (
                <Sparkle className="w-6 h-6" weight="duotone" />
              ),
              title: "AI Tag Suggestions",
              desc: "Get hashtags that match what is actually in your clip, based on stills from the video and your own words.",
              color: "purple",
              category: "AI assistance",
            },
            {
              icon: (
                <SquaresFour className="w-6 h-6" weight="duotone" />
              ),
              title: "Unified Comments Inbox",
              desc: "Read and reply to comments from YouTube, Instagram, Facebook, and Bluesky in one place so engagement never slips through.",
              color: "blue",
              category: "Community",
            },
            {
              icon: (
                <Calendar className="w-6 h-6" weight="duotone" />
              ),
              title: "Smart Queue Scheduling",
              desc: "Set recurring time slots for each day of the week. Add to Queue on any upload and Clip Dash fills your next open slot automatically.",
              color: "purple",
              category: "Automation",
            },
          ].map((f) => (
            <article
              key={f.title}
              className={`relative flex flex-col rounded-[1.75rem] border p-6 sm:p-7 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ${
                f.color === "blue"
                  ? "border-blue-300/20 bg-gradient-to-b from-[#18284f] via-[#1f1740] to-[#120c22]"
                  : "border-violet-400/30 bg-gradient-to-b from-[#23103a] via-[#24103f] to-[#170b2c]"
              }`}
            >
              <div aria-hidden="true" className={`inline-flex h-12 w-12 shrink-0 items-center justify-center self-start rounded-xl ${
                f.color === "blue" ? "bg-blue-400/15 text-blue-300" : "bg-violet-400/15 text-violet-200"
              }`}>
                {f.icon}
              </div>
              <div className={`mt-5 inline-flex self-start rounded-full border px-3 py-1 text-[11px] font-medium ${
                f.color === "blue" ? "border-blue-300/20 bg-blue-400/10 text-blue-200" : "border-violet-300/25 bg-violet-400/10 text-violet-100"
              }`}>
                {f.category}
              </div>
              <h3 className="mt-4 text-xl font-semibold leading-snug tracking-tight text-white">{f.title}</h3>
              <p className="mt-3 text-sm leading-6 text-slate-300">{f.desc}</p>
              {"extra" in f && f.extra}
            </article>
          ))}
        </div>
      </section>

      {/* How It Works */}
      <section id="how" className="relative z-10 mx-auto max-w-6xl px-6 py-20">
        <div className="text-center mb-14">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">How it works</h2>
          <p className="mt-4 text-white/40 text-lg">Upload once, pick your platforms, and Clip Dash posts for you.</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-4">
          {[
            { step: "1", title: "Upload or import", desc: "Drop your video file or paste a Twitch/Kick clip link, then add your title, description, hashtags, and thumbnail in one place." },
            { step: "2", title: "Pick platforms and accounts", desc: "Select which platforms to post to. If you have multiple YouTube channels or TikTok accounts, choose which ones to post to — or all of them at once." },
            { step: "3", title: "Schedule and relax", desc: "Set a time, hit schedule, and walk away. No re-uploading, no re-logging in. Clip Dash posts automatically and comments from YouTube, Instagram, Facebook, and Bluesky land in one inbox." },
          ].map((s, i) => (
            <Fragment key={s.step}>
              <div className="flex-1 rounded-2xl border border-white/10 bg-white/[0.02] p-6 text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 text-sm font-bold mb-5 ring-4 ring-[#050505]">
                  {s.step}
                </div>
                <h3 className="text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm text-white/50 leading-relaxed">{s.desc}</p>
              </div>
              {i < 2 && (
                <div className="hidden sm:flex items-center justify-center shrink-0 w-6 text-white/25">
                  <ArrowRight className="w-5 h-5" weight="bold" />
                </div>
              )}
            </Fragment>
          ))}
        </div>
      </section>

      {/* Calendar Screenshot Showcase */}
      <section className="relative z-10 mx-auto max-w-6xl px-6 py-20">
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Your entire content calendar,<br className="hidden sm:block" /> across all platforms.
          </h2>
          <p className="mt-4 text-white/40 text-lg max-w-2xl mx-auto">
            Every scheduled post across YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest — visible in one view.
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-2 shadow-[0_0_60px_rgba(96,165,250,0.08)]">
          <img
            src="/product-calendar.webp"
            width={1919}
            height={899}
            loading="lazy"
            alt="Clip Dash content calendar showing a full month of scheduled posts across all platforms"
            className="h-auto w-full rounded-xl"
          />
        </div>
        <div className="mt-6 flex items-center justify-center flex-wrap gap-5 text-sm text-white/45">
          {[
            { dot: "bg-red-400",  name: "YouTube" },
            { dot: "bg-white/60", name: "TikTok" },
            { dot: "bg-blue-400", name: "Facebook" },
            { dot: "bg-pink-400", name: "Instagram" },
            { dot: "bg-blue-300", name: "LinkedIn" },
            { dot: "bg-sky-400",  name: "Bluesky" },
            { dot: "bg-white/60", name: "X" },
            { dot: "bg-red-500",  name: "Pinterest" },
          ].map((p) => (
            <div key={p.name} className="flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full shrink-0 ${p.dot}`} />
              <span>{p.name}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Link in Bio */}
      <section className="relative z-10 mx-auto max-w-6xl px-6 py-20">
        <div className="rounded-3xl border border-white/10 bg-white/[0.02] overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2 items-center">
            {/* Left — copy */}
            <div className="p-10 lg:p-14">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-1 text-xs font-medium text-emerald-300 mb-6">
                Included free · No extra cost
              </div>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
                Your link in bio page,{" "}
                <span className="bg-gradient-to-r from-emerald-300 to-teal-300 bg-clip-text text-transparent">
                  free with every plan.
                </span>
              </h2>
              <p className="mt-5 text-white/45 text-base leading-relaxed max-w-md">
                Most creators pay for a link-in-bio tool and a scheduler separately. With Clip Dash the link page comes free with your subscription — and because it already knows what you published, it fills itself in.
              </p>
              <ul className="mt-7 space-y-3.5">
                {[
                  "A clean clipdash.org page at your own handle — set it up in about a minute.",
                  "Your latest videos appear automatically, pulled from the posts you already scheduled.",
                  "Unlimited links, each with its own click count, so you can see what your audience taps.",
                  "Custom avatar, bio, accent colour, and light or dark theme.",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-white/60 leading-relaxed">
                    <Check className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" weight="bold" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <a
                href="/login?mode=signup"
                className="mt-8 inline-block rounded-full bg-white px-7 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
              >
                Claim your page — free with any plan
              </a>
            </div>

            {/* Right — mock bio page */}
            <div className="relative p-10 lg:p-14 flex justify-center border-t lg:border-t-0 lg:border-l border-white/[0.07]">
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.09),transparent_65%)]" />
              <div className="relative w-full max-w-[260px] rounded-[2rem] border border-white/12 bg-[#0a0a0a] p-5 shadow-[0_30px_80px_rgba(0,0,0,0.55)]">
                {/* Profile */}
                <div className="text-center">
                  <div className="mx-auto mb-3 h-14 w-14 rounded-full bg-gradient-to-br from-emerald-400/30 to-teal-400/20 ring-2 ring-emerald-400/40" />
                  <div className="text-sm font-semibold text-white">@yourhandle</div>
                  <div className="mt-1 text-[11px] text-white/35">Clips, uploads, and everything else</div>
                </div>
                {/* Links */}
                <div className="mt-5 space-y-2">
                  {["Latest upload", "Twitch stream", "Merch store"].map((l) => (
                    <div
                      key={l}
                      className="rounded-xl border border-emerald-400/20 bg-white/[0.04] py-2.5 text-center text-[11px] text-white/70"
                    >
                      {l}
                    </div>
                  ))}
                </div>
                {/* Auto-populated recent grid */}
                <div className="mt-5">
                  <div className="mb-2 text-[9px] uppercase tracking-wider text-white/30">Recent content</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      "from-red-500/35 to-red-500/10",
                      "from-pink-500/35 to-pink-500/10",
                      "from-white/25 to-white/5",
                      "from-blue-500/35 to-blue-500/10",
                      "from-sky-500/35 to-sky-500/10",
                      "from-purple-500/35 to-purple-500/10",
                    ].map((g, i) => (
                      <div key={i} className={`aspect-square rounded-md bg-gradient-to-br ${g}`} />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Time Savings Value Prop */}
      <section className="relative z-10 mx-auto max-w-6xl px-6 py-20">
        <div className="rounded-3xl border border-white/10 bg-white/[0.02] overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2">
            {/* Left — headline */}
            <div className="p-10 lg:p-14 flex flex-col justify-center border-b lg:border-b-0 lg:border-r border-white/[0.07]">
              <div className="inline-block rounded-full border border-white/10 bg-white/5 px-3.5 py-1 text-xs text-white/50 mb-6 w-fit">
                The math is simple
              </div>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
                Stop spending your time<br />
                <span className="bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-transparent">
                  on distribution.
                </span>
              </h2>
              <p className="mt-5 text-white/45 text-base leading-relaxed max-w-md">
                Posting one clip to eight apps means eight logins, eight uploads and eight rewritten captions. That's time that should go into making content, not managing it.
              </p>
              <p className="mt-3 text-white/45 text-base leading-relaxed max-w-md">
                With Clip Dash you upload and schedule once, and it publishes to every platform you picked.
              </p>
            </div>

            {/* Right — stats grid */}
            <div className="grid grid-cols-2 divide-x divide-y divide-white/[0.07]">
              {[
                {
                  before: "8 uploads",
                  after: "1 upload",
                  label: "to publish across all platforms",
                  sub: "per video",
                },
                {
                  before: "8 logins",
                  after: "1 login",
                  label: "after you connect your accounts",
                  sub: "every time",
                },
                {
                  before: "1 caption",
                  after: "8 captions",
                  label: "each platform gets its own caption and settings",
                  sub: "from the same upload",
                },
                {
                  before: "1–2 platforms",
                  after: "All 8",
                  label: "platforms reached with one upload",
                  sub: "YouTube, TikTok, IG, FB, LinkedIn, Bluesky, X, Pinterest",
                },
              ].map((s) => (
                <div key={s.label} className="p-5 sm:p-8 flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-xl sm:text-[1.625rem] font-semibold text-white/70 line-through mb-1">{s.before}</div>
                    <div className="text-2xl sm:text-4xl font-bold bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-transparent">
                      {s.after}
                    </div>
                  </div>
                  <div>
                    <p className="text-xs text-white/55 leading-snug">{s.label}</p>
                    <p className="text-[10px] text-white/25 mt-0.5">{s.sub}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="relative z-10 mx-auto max-w-6xl px-6 py-24">
        <div className="text-center mb-8">
          <div className="inline-flex items-center rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-200">
            Pricing
          </div>
          <h2 className="mt-5 text-4xl sm:text-5xl font-bold tracking-tight">
            Friendly pricing for <span className="bg-gradient-to-r from-blue-300 via-violet-300 to-fuchsia-300 bg-clip-text text-transparent">creators</span>
          </h2>
          <p className="mt-4 text-white/45 text-lg max-w-2xl mx-auto">Start saving time immediately with Clip Dash.</p>
        </div>
        {/* Billing period toggle */}
        <div className="flex flex-col items-center gap-4 mb-10">
          <div className="flex rounded-full border border-white/10 bg-black/30 p-1 text-sm backdrop-blur">
            <button
              aria-pressed={billingPeriod === "monthly"}
              onClick={() => setBillingPeriod("monthly")}
              className={`rounded-full px-4 py-2 font-medium transition-all ${billingPeriod === "monthly" ? "bg-white text-black shadow-[0_8px_24px_rgba(255,255,255,0.12)]" : "text-white/50 hover:text-white/80"}`}
            >
              Monthly
            </button>
            <button
              aria-pressed={billingPeriod === "annual"}
              onClick={() => setBillingPeriod("annual")}
              className={`rounded-full px-4 py-2 font-medium transition-all ${billingPeriod === "annual" ? "bg-gradient-to-r from-blue-300 via-violet-300 to-fuchsia-300 text-black shadow-[0_10px_30px_rgba(167,139,250,0.25)]" : "text-white/50 hover:text-white/80"}`}
            >
              Yearly <span className={`ml-1 text-xs font-bold ${billingPeriod === "annual" ? "text-black/70" : "text-emerald-400"}`}>Save 17%</span>
            </button>
          </div>
          <div className="grid w-full max-w-3xl grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { label: "7-day free trial" },
              { label: "Cancel anytime" },
              { label: "Unlimited scheduling on both plans" },
            ].map((item) => (
              <div
                key={item.label}
                className="group relative flex min-h-[88px] items-center justify-center overflow-hidden rounded-[1.35rem] border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.08),rgba(255,255,255,0.015))] px-6 py-5 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_18px_40px_rgba(0,0,0,0.24)] backdrop-blur"
              >
                <div className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent" />
                <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.08),transparent_52%)] opacity-80" />
                <div className="relative z-10 flex h-full w-full items-center justify-center">
                  <span className="max-w-[18ch] text-base font-medium leading-6 text-white/78">
                    {item.label}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {/* Creator */}
          <div className="rounded-[1.75rem] border border-white/10 bg-gradient-to-b from-[#18284f] via-[#1f1740] to-[#120c22] p-6 sm:p-7 flex flex-col relative shadow-[0_24px_70px_rgba(59,130,246,0.12)]">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-400/12 text-blue-300">
              <Lightning className="h-4 w-4" weight="fill" />
            </div>
            <div className="mt-5 inline-flex self-start rounded-full border border-blue-300/20 bg-blue-400/12 px-3 py-1 text-[11px] font-medium text-blue-200">
              For solo creators
            </div>
            <h3 className="mt-4 text-2xl font-semibold">Creator</h3>
            <p className="mt-2 text-sm leading-6 text-white/48">Best if you are posting your own videos and want one clean system for scheduling, comments, and analytics.</p>
            <div className="mt-3 mb-5">
              {billingPeriod === "annual" ? (
                <>
                  <span className="text-5xl font-bold">$8.17</span>
                  <span className="text-white/40 text-sm ml-1">/month</span>
                  <div className="text-xs text-white/40 mt-1">$98 billed yearly · Save $22</div>
                </>
              ) : (
                <>
                  <span className="text-5xl font-bold">$9.99</span>
                  <span className="text-white/40 text-sm ml-1">/month</span>
                  <div className="text-xs text-white/40 mt-1">Billed monthly</div>
                </>
              )}
            </div>
            <div className="rounded-2xl border border-white/8 bg-black/18 p-4 mb-6">
            <div className="text-sm font-semibold text-white">Included</div>
            <ul className="space-y-3 text-sm text-white/68 mt-4">
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                Unlimited uploads &amp; scheduled posts
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                25 GB of active video storage
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                All 8 supported platforms
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                Multiple accounts per platform
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                AI tag suggestions
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                Unified comments inbox
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                Analytics dashboard
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                Free link in bio page
              </li>
            </ul>
            </div>
            <a
              href="/login?mode=signup"
              className="block text-center rounded-xl bg-white px-6 py-3.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
            >
              {billingPeriod === "annual" ? "Start free — 7 days, then $98/yr" : "Start free — 7 days, then $9.99/mo"}
            </a>
            <p className="mt-2 text-center text-xs text-white/40">Card required at checkout. No charge until the trial ends.</p>
          </div>

          {/* Team */}
          <div className="rounded-[1.75rem] border border-violet-400/30 bg-gradient-to-b from-[#23103a] via-[#24103f] to-[#170b2c] p-6 sm:p-7 flex flex-col relative shadow-[0_26px_90px_rgba(168,85,247,0.22)]">
            <div className="absolute right-4 top-4 rounded-full border border-violet-300/25 bg-violet-300/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-violet-100">
              Best value
            </div>
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-violet-400/14 text-violet-200">
              <Clock className="h-4 w-4" weight="duotone" />
            </div>
            <div className="mt-5 inline-flex self-start rounded-full border border-violet-300/25 bg-violet-400/14 px-3 py-1 text-[11px] font-medium text-violet-100">
              For editors, brands, and teams
            </div>
            <h3 className="mt-4 text-2xl font-semibold">Team</h3>
            <p className="mt-2 text-sm leading-6 text-white/48">Built for shared workflows when more than one person needs access to uploads, scheduling, comments, and AI Clips.</p>
            <div className="mt-3 mb-5">
              {billingPeriod === "annual" ? (
                <>
                  <span className="text-5xl font-bold">$16.58</span>
                  <span className="text-white/40 text-sm ml-1">/month</span>
                  <div className="text-xs text-white/40 mt-1">$199 billed yearly · Save $41</div>
                </>
              ) : (
                <>
                  <span className="text-5xl font-bold">$19.99</span>
                  <span className="text-white/40 text-sm ml-1">/month</span>
                  <div className="text-xs text-white/40 mt-1">Billed monthly</div>
                </>
              )}
            </div>
            <div className="rounded-2xl border border-white/8 bg-black/18 p-4 mb-6">
            <div className="text-sm font-semibold text-white">Included</div>
            <ul className="space-y-3 text-sm text-white/68 mt-4">
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-white/30 mt-0.5 shrink-0" weight="bold" />
                Everything in Creator, with 50 GB of active video storage
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-violet-300 mt-0.5 shrink-0" weight="bold" />
                <span><span className="font-medium text-white">AI Clips</span>: turn long videos into short clips automatically</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-white/30 mt-0.5 shrink-0" weight="bold" />
                Up to 5 team members
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-white/30 mt-0.5 shrink-0" weight="bold" />
                Shared platform connections &amp; scheduling
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-white/30 mt-0.5 shrink-0" weight="bold" />
                Role-based permissions (owner, admin, member)
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-white/30 mt-0.5 shrink-0" weight="bold" />
                Shared uploads library &amp; comments inbox
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-white/30 mt-0.5 shrink-0" weight="bold" />
                Priority email support
              </li>
            </ul>
            </div>
            <a
              href="/login?mode=signup"
              className="block text-center rounded-xl bg-gradient-to-r from-violet-300 via-fuchsia-300 to-blue-300 px-6 py-3.5 text-sm font-semibold text-black hover:brightness-105 transition-colors"
            >
              {billingPeriod === "annual" ? "Start free — 7 days, then $199/yr" : "Start free — 7 days, then $19.99/mo"}
            </a>
            <p className="mt-2 text-center text-xs text-violet-100/50">Card required at checkout. No charge until the trial ends.</p>
          </div>
        </div>
      </section>

      {/* Supported Platforms */}
      <section className="relative z-10 mx-auto max-w-5xl px-6 py-20">
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">Supported Platforms</h2>
          <p className="mt-3 text-white/40 max-w-md mx-auto">
            Post to all 8 platforms from a single upload.
          </p>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-3">
          {[
            { key: "youtube",   name: "YouTube",   color: "text-red-400",   icon: <svg className="w-10 h-10" viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814ZM9.545 15.568V8.432L15.818 12l-6.273 3.568Z"/></svg> },
            { key: "tiktok",    name: "TikTok",    color: "text-white",     icon: <svg className="w-10 h-10" viewBox="0 0 24 24" fill="currentColor"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z"/></svg> },
            { key: "instagram", name: "Instagram", color: "text-pink-400",  icon: <svg className="w-10 h-10" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069ZM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0Zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324ZM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881Z"/></svg> },
            { key: "facebook",  name: "Facebook",  color: "text-blue-400",  icon: <svg className="w-10 h-10" viewBox="0 0 24 24" fill="currentColor"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z"/></svg> },
            { key: "linkedin",  name: "LinkedIn",  color: "text-blue-300",  icon: <svg className="w-10 h-10" viewBox="0 0 24 24" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286ZM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065Zm1.782 13.019H3.555V9h3.564v11.452ZM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003Z"/></svg> },
            { key: "bluesky",   name: "Bluesky",   color: "text-sky-400",   icon: <svg className="w-10 h-10" viewBox="0 0 360 320" fill="currentColor"><path d="M180 142c-16.3-31.7-60.7-90.8-102-120C38 2 27.5-2 20 2 10 7.5 10 25.5 10 35V90c0 50 38 65 76 73-38 8-76 23-76 73v55c0 9.5 0 27.5 10 33 7.5 4 18 0 58-20 41.3-29.2 85.7-88.3 102-120zm0 0c16.3-31.7 60.7-90.8 102-120 40-20 50.5-24 58-20 10 5.5 10 23.5 10 33v55c0 50-38 65-76 73 38 8 76 23 76 73v55c0 9.5 0 27.5-10 33-7.5 4-18 0-58-20C240.7 230.8 196.3 171.7 180 142z"/></svg> },
            { key: "x",         name: "X",         color: "text-white",     icon: <svg className="w-10 h-10" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.746l7.73-8.835L1.254 2.25H8.08l4.259 5.631 5.905-5.631Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z"/></svg> },
            { key: "pinterest", name: "Pinterest", color: "text-red-500",   icon: <svg className="w-10 h-10" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.373 0 0 5.372 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738a.36.36 0 0 1 .083.345l-.333 1.36c-.053.22-.174.267-.402.161-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.632-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0Z"/></svg> },
          ].map((p, i) => (
            <a
              key={p.key}
              href={`/platforms/${p.key}`}
              className="group flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.02] px-2 py-6 hover:bg-white/[0.04] hover:border-white/20 transition-all"
            >
              <div
                className={`animate-float ${p.color}`}
                style={{ animationDelay: `${i * 0.5}s`, animationDuration: `${3.4 + i * 0.25}s` }}
              >
                {p.icon}
              </div>
              <span className="text-xs sm:text-sm font-medium text-white/70 group-hover:text-white transition-colors">{p.name}</span>
              <ComingSoonBadge provider={p.key} className="-mt-1" />
            </a>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <FaqAccordion />

      {/* Final CTA */}
      <section className="relative z-10 mx-auto max-w-4xl px-6 py-20 text-center">
        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
          Stop posting manually. Start growing.
        </h2>
        <p className="mt-4 text-white/40 text-lg max-w-xl mx-auto">
          Try Clip Dash free for 7 days. A card is required to start the trial, and you aren't charged until it ends. Cancel anytime.
        </p>
        <div className="mt-8">
          {user ? (
            <a
              href="/dashboard"
              className="inline-block rounded-full bg-white px-8 py-3.5 text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              Open Dashboard
            </a>
          ) : (
            <a
              href="/login?mode=signup"
              className="inline-block rounded-full bg-white px-8 py-3.5 text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              Start your 7-day free trial →
            </a>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/5">
        <div className="mx-auto max-w-6xl px-6 py-10">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="text-sm text-white/30">
              &copy; {new Date().getFullYear()} Clip Dash. All rights reserved.{" "}
              Clip Dash is operated by Shaky Ventures LLC.
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-sm text-white/40">
              <a href="/dashboard" className="hover:text-white/70 transition-colors">Dashboard</a>
              <a href="/blog" className="hover:text-white/70 transition-colors">Blog</a>
              <a href="/platforms" className="hover:text-white/70 transition-colors">Platforms</a>
              <a href="/support" className="hover:text-white/70 transition-colors">Support</a>
              <a href="/terms" className="hover:text-white/70 transition-colors">Terms</a>
              <a href="/privacy" className="hover:text-white/70 transition-colors">Privacy</a>
              <a href="#pricing" className="hover:text-white/70 transition-colors">Pricing</a>
            </div>
          </div>
        </div>
      </footer>
    </main>
  );
}
