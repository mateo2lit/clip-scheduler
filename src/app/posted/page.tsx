"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { getPostUrl } from "@/lib/postLinks";
import { CaretLeft, Check, ArrowSquareOut, FilmSlate } from "@phosphor-icons/react/dist/ssr";
import { PlatformIcon } from "@/components/PlatformIcon";
import { LogoLink } from "@/components/LogoLink";
import { postedHasMore, postedPageRange, summarizePosted } from "@/lib/postedPaging";

const POSTED_COLUMNS = "id, title, description, provider, scheduled_for, posted_at, platform_post_id, status, group_id, thumbnail_path, privacy_status, platform_account_id, youtube_settings";

/** One page of the posted list, newest first (id breaks ties so pages never overlap). */
async function fetchPostedPage(teamId: string, loaded: number) {
  const { from, to } = postedPageRange(loaded);
  const { data, error } = await supabase
    .from("scheduled_posts")
    .select(POSTED_COLUMNS)
    .eq("team_id", teamId)
    .eq("status", "posted")
    .order("posted_at", { ascending: false })
    .order("id", { ascending: true })
    .range(from, to);
  if (error) throw error; // a failed load must not look like an empty history
  return (data ?? []) as PostedPost[];
}

type PostedPost = {
  id: string;
  title: string | null;
  description: string | null;
  provider: string | null;
  scheduled_for: string;
  posted_at: string | null;
  platform_post_id: string | null;
  status: string;
  group_id: string | null;
  thumbnail_path?: string | null;
  privacy_status?: string | null;
  platform_account_id?: string | null;
};

type AccountInfo = { avatarUrl: string | null; profileName: string | null };

type PostGroup = {
  groupId: string;
  title: string | null;
  description: string | null;
  posted_at: string | null;
  posts: PostedPost[];
};

function formatRelativeDate(iso: string | null) {
  if (!iso) return "Unknown";
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Yesterday";
    if (diffDays < 7) return `${diffDays} days ago`;
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: diffDays > 365 ? "numeric" : undefined });
  } catch { return iso; }
}

function formatTime(iso: string | null) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  } catch { return ""; }
}

function getMonthLabel(iso: string | null) {
  if (!iso) return "Unknown";
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  } catch { return "Unknown"; }
}

function providerLabel(provider: string | null) {
  if (!provider) return "Unknown";
  const labels: Record<string, string> = {
    youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram",
    facebook: "Facebook", linkedin: "LinkedIn", bluesky: "Bluesky",
    pinterest: "Pinterest", x: "X", threads: "Threads",
  };
  return labels[provider.toLowerCase()] || provider;
}

function ProviderIcon({ provider, className = "w-4 h-4" }: { provider: string | null; className?: string }) {
  const p = provider?.toLowerCase();
  if (p === "youtube") return <svg className={`${className} text-red-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814ZM9.545 15.568V8.432L15.818 12l-6.273 3.568Z" /></svg>;
  if (p === "facebook") return <svg className={`${className} text-blue-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z" /></svg>;
  if (p === "instagram") return <svg className={`${className} text-pink-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069ZM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0Zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324ZM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881Z" /></svg>;
  if (p === "tiktok") return <svg className={`${className} text-white/80`} viewBox="0 0 24 24" fill="currentColor"><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07Z" /></svg>;
  if (p === "linkedin") return <svg className={`${className} text-blue-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286ZM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065Zm1.782 13.019H3.555V9h3.564v11.452ZM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003Z" /></svg>;
  if (p === "bluesky") return <svg className={`${className} text-sky-400`} viewBox="0 0 600 530" fill="currentColor"><path d="m135.72 44.03c66.496 49.921 138.02 151.14 164.28 205.46 26.262-54.316 97.782-155.54 164.28-205.46 47.98-36.021 125.72-63.892 125.72 24.795 0 17.712-10.155 148.79-16.111 170.07-20.703 73.984-96.144 92.854-163.25 81.433 117.3 19.964 147.14 86.092 82.697 152.22-122.39 125.59-175.91-31.511-189.63-71.766-2.514-7.3797-3.6904-10.832-3.7077-7.8964-0.0174-2.9357-1.1937 0.51669-3.7077 7.8964-13.714 40.255-67.233 197.36-189.63 71.766-64.444-66.128-34.605-132.26 82.697-152.22-67.106 11.421-142.55-7.4491-163.25-81.433-5.9562-21.282-16.111-152.36-16.111-170.07 0-88.687 77.742-60.816 125.72-24.795z" /></svg>;
  if (p === "x") return <PlatformIcon provider="x" className={`${className} text-white/80`} />;
  if (p === "pinterest") return <PlatformIcon provider="pinterest" className={`${className} text-red-500`} />;
  return <span className="text-[10px] text-white/40">{providerLabel(provider)}</span>;
}


function groupPosts(posts: PostedPost[]): PostGroup[] {
  const groups = new Map<string, PostedPost[]>();
  for (const post of posts) {
    const key = post.group_id || post.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(post);
  }
  return Array.from(groups.entries()).map(([groupId, groupPosts]) => ({
    groupId,
    title: groupPosts[0].title,
    description: groupPosts[0].description,
    posted_at: groupPosts[0].posted_at,
    posts: groupPosts,
  }));
}

function getStoredThumbnailUrl(thumbnailPath: string | null | undefined) {
  if (!thumbnailPath) return null;
  const bucket = process.env.NEXT_PUBLIC_UPLOADS_BUCKET || process.env.NEXT_PUBLIC_STORAGE_BUCKET || "clips";
  const { data } = supabase.storage.from(bucket).getPublicUrl(thumbnailPath);
  return data?.publicUrl || null;
}

function getYouTubeThumbnailCandidates(videoId: string): string[] {
  // hqdefault.jpg is reliably generated for every processed public video (including
  // Shorts, which never get a maxresdefault). Leading with it avoids wasting a
  // guaranteed-404 request per row when the page renders many thumbnails at once.
  return [
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
  ];
}

function PostThumbnail({ group }: { group: PostGroup }) {
  const firstWithThumb = group.posts.find((p) => !!p.thumbnail_path) ?? null;
  const firstYouTube = group.posts.find((p) => p.provider === "youtube" && !!p.platform_post_id) ?? null;
  const primaryProvider = group.posts[0]?.provider?.toLowerCase() ?? null;
  const hasYouTube = group.posts.some((p) => p.provider === "youtube");
  const hasPrivateYouTube = group.posts.some((p) => p.provider === "youtube" && (p.privacy_status || "").toLowerCase() === "private");

  const storedThumb = firstWithThumb ? getStoredThumbnailUrl(firstWithThumb.thumbnail_path) : null;
  const ytCandidates = firstYouTube?.platform_post_id ? getYouTubeThumbnailCandidates(firstYouTube.platform_post_id) : [];
  // Prefer the real YouTube thumbnail when available (avoids generic auto-extracted frames),
  // but always keep the first-party stored thumbnail as a fallback in case the YouTube CDN
  // candidates fail to load (blocked, not yet generated, video removed, etc).
  const candidates = (hasYouTube ? [...ytCandidates, storedThumb] : [storedThumb, ...ytCandidates]).filter((u): u is string => !!u);
  const [idx, setIdx] = useState(0);
  const src = candidates[idx] ?? null;

  const cls = "h-[45px] w-[80px] sm:h-[72px] sm:w-[128px] shrink-0 rounded-xl object-cover border border-white/[0.08]";
  const placeholder = "h-[45px] w-[80px] sm:h-[72px] sm:w-[128px] shrink-0 rounded-xl border border-white/[0.08] flex items-center justify-center";

  if (!src) {
    if (hasPrivateYouTube) {
      return <div className={`${placeholder} bg-white/[0.04]`}><span className="text-[9px] font-semibold tracking-widest text-white/30">PRIVATE</span></div>;
    }
    const iconMap: Record<string, JSX.Element> = {
      youtube: <svg className="w-6 h-6 text-red-400/50" viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814ZM9.545 15.568V8.432L15.818 12l-6.273 3.568Z" /></svg>,
      instagram: <svg className="w-6 h-6 text-pink-400/50" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069ZM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0Zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324ZM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881Z" /></svg>,
      facebook: <svg className="w-6 h-6 text-blue-400/50" viewBox="0 0 24 24" fill="currentColor"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z" /></svg>,
    };
    return (
      <div className={`${placeholder} bg-white/[0.03]`}>
        {iconMap[primaryProvider ?? ""] ?? <FilmSlate className="w-5 h-5 text-white/20" weight="duotone" />}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={group.title || "Post thumbnail"}
      className={cls}
      loading="lazy"
      decoding="async"
      onError={() => { if (idx < candidates.length - 1) setIdx((v) => v + 1); }}
    />
  );
}

export default function PostedPage() {
  const [posts, setPosts] = useState<PostedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [accountMap, setAccountMap] = useState<Map<string, AccountInfo>>(new Map());
  const [teamId, setTeamId] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [summary, setSummary] = useState<ReturnType<typeof summarizePosted> | null>(null);

  useEffect(() => {
    async function load() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) { window.location.href = "/login"; return; }
      setSessionEmail(auth.session.user.email ?? null);

      const token = auth.session.access_token;
      let teamId: string | null = null;
      try {
        const res = await fetch("/api/team/me", { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json();
        if (json.ok) teamId = json.teamId;
      } catch {}

      if (!teamId) { setLoadError(true); setLoading(false); return; }

      // The list loads a page at a time; the header numbers need only a few columns of every row.
      const [firstPage, summaryRes] = await Promise.all([
        fetchPostedPage(teamId, 0),
        supabase
          .from("scheduled_posts")
          .select("id, group_id, provider, posted_at")
          .eq("team_id", teamId)
          .eq("status", "posted")
          .order("posted_at", { ascending: false }),
      ]);

      setTeamId(teamId);
      setPosts(firstPage);
      setHasMore(postedHasMore(firstPage.length));
      if (summaryRes.data) setSummary(summarizePosted(summaryRes.data, new Date()));

      // Load account avatars/names for pfp pills
      try {
        const acctRes = await fetch("/api/platform-accounts", { headers: { Authorization: `Bearer ${token}` } });
        const acctJson = await acctRes.json();
        if (acctJson.ok) {
          const map = new Map<string, AccountInfo>();
          for (const a of acctJson.data ?? []) {
            map.set(a.id, { avatarUrl: a.avatar_url ?? null, profileName: a.profile_name ?? a.label ?? null });
          }
          setAccountMap(map);
        }
      } catch {}

      setLoading(false);
    }
    load().catch(() => { setLoadError(true); setLoading(false); });
  }, [loadAttempt]);

  async function loadMore() {
    if (!teamId || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const page = await fetchPostedPage(teamId, posts.length);
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...page.filter((p) => !seen.has(p.id))];
      });
      setHasMore(postedHasMore(page.length));
    } catch {
      setLoadMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  const groups = groupPosts(posts);
  // Header numbers cover every posted row; if that query failed, fall back to what is loaded.
  const counts = summary ?? summarizePosted(posts, new Date());
  const uploadCount = counts.uploads;
  const platformCount = counts.platforms;
  const thisMonthCount = counts.thisMonth;

  // Group by month
  const byMonth: { label: string; groups: PostGroup[] }[] = [];
  for (const group of groups) {
    const label = getMonthLabel(group.posted_at);
    const existing = byMonth.find((m) => m.label === label);
    if (existing) existing.groups.push(group);
    else byMonth.push({ label, groups: [group] });
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#050505] text-white">
      {/* Ambient glows */}

      {/* Nav */}
      <nav className="relative z-10 border-b border-white/[0.06]">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <LogoLink className="flex items-center" />
          <div className="flex items-center gap-3">
            <Link href="/settings" className="text-sm text-white/35 transition-colors hover:text-white/65">Settings</Link>
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-purple-500 text-[11px] font-semibold">
              {sessionEmail ? sessionEmail[0].toUpperCase() : "?"}
            </div>
          </div>
        </div>
      </nav>

      <div className="relative z-10 mx-auto max-w-5xl px-4 pb-20 pt-6 sm:px-6 sm:pt-10">

        {/* Page header — matches scheduled page style */}
        <section className="mb-8 rounded-3xl border border-white/10 bg-white/[0.03] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.35)] backdrop-blur-xl sm:p-8">
          <div className="mb-5 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 font-medium text-emerald-300">Published</span>
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 font-medium text-white/60">History</span>
          </div>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-3">
              <Link
                href="/dashboard"
                aria-label="Back to dashboard"
                className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/40 transition-all hover:bg-white/10 hover:text-white/70"
              >
                <CaretLeft className="h-4 w-4" weight="bold" />
              </Link>
              <div>
                <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">Posted Content</h1>
                <p className="mt-2 text-sm text-white/70 sm:text-base">
                  {loading ? "Loading history..." : `${uploadCount} upload${uploadCount === 1 ? "" : "s"} across ${platformCount} platform${platformCount === 1 ? "" : "s"}.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/calendar" className="rounded-full border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white/70 transition-colors hover:bg-white/10">
                Calendar
              </Link>
              <Link href="/uploads" className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-white/90">
                New upload
              </Link>
            </div>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-white/40">All Time</p>
              <p className="mt-1 text-2xl font-semibold text-white">{loading ? "..." : uploadCount}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-white/40">This Month</p>
              <p className="mt-1 text-2xl font-semibold text-blue-300">{loading ? "..." : thisMonthCount}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-white/40">Platforms</p>
              <p className="mt-1 text-2xl font-semibold text-emerald-300">{loading ? "..." : platformCount}</p>
            </div>
          </div>
        </section>

        {/* Content */}
        {loading ? (
          <div className="space-y-3">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3 sm:gap-4 sm:p-4">
                <div className="h-[45px] w-[80px] sm:h-[72px] sm:w-[128px] shrink-0 animate-pulse rounded-xl bg-white/[0.05]" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-48 max-w-full animate-pulse rounded bg-white/[0.06]" />
                  <div className="h-3 w-64 max-w-full animate-pulse rounded bg-white/[0.04]" />
                  <div className="flex gap-2 pt-1">
                    <div className="h-6 w-20 animate-pulse rounded-full bg-white/[0.04]" />
                    <div className="h-6 w-24 animate-pulse rounded-full bg-white/[0.04]" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : loadError && groups.length === 0 ? (
          <div role="alert" className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.02] px-6 py-20 text-center">
            <p className="font-semibold text-white">Couldn&apos;t load your posts</p>
            <p className="mt-1.5 max-w-xs text-sm text-white/60">Your posts are safe. Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => { setLoading(true); setLoadError(false); setLoadAttempt((n) => n + 1); }}
              className="mt-6 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/[0.08]"
            >
              Try again
            </button>
          </div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.02] px-6 py-20 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.08]">
              <Check className="h-5 w-5 text-emerald-400" weight="bold" />
            </div>
            <p className="font-semibold text-white">Nothing posted yet</p>
            <p className="mt-1.5 max-w-xs text-sm text-white/40">Once your scheduled posts go live they'll appear here with platform links.</p>
            <Link href="/scheduled" className="mt-6 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white/80">
              View scheduled posts
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            {byMonth.map(({ label, groups: monthGroups }) => (
              <div key={label}>
                {/* Month header */}
                <div className="mb-3 flex items-center gap-3">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.15em] text-white/30">{label}</span>
                  <div className="h-px flex-1 bg-white/[0.06]" />
                  <span className="text-[11px] text-white/20">{monthGroups.length}</span>
                </div>

                {/* Cards */}
                <div className="space-y-2">
                  {monthGroups.map((group) => (
                    <div
                      key={group.groupId}
                      className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3 sm:gap-4 sm:p-4 transition-all hover:border-white/[0.12] hover:bg-white/[0.035]"
                    >
                      <PostThumbnail group={group} />

                      <div className="min-w-0 flex-1">
                        {/* Title row */}
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <div className="min-w-0 max-w-full">
                            <p className="truncate font-medium text-white/90">
                              {group.title || "Untitled"}
                            </p>
                            {group.description && (
                              <p className="mt-0.5 line-clamp-1 text-xs text-white/35">{group.description}</p>
                            )}
                          </div>
                          <div className="flex items-baseline gap-2 sm:block sm:shrink-0 sm:text-right">
                            <p className="text-xs font-medium text-white/50">{formatRelativeDate(group.posted_at)}</p>
                            <p className="text-[11px] text-white/50 sm:mt-0.5">{formatTime(group.posted_at)}</p>
                          </div>
                        </div>

                        {/* Platform pills */}
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {group.posts.map((post) => {
                            const url = getPostUrl(post.provider, post.platform_post_id, { youtubeIsShort: (post as any).youtube_settings?.is_short === true });
                            const acct = post.platform_account_id ? accountMap.get(post.platform_account_id) : undefined;
                            const pillLabel = acct?.profileName || providerLabel(post.provider);
                            const pillContent = (
                              <>
                                {acct?.avatarUrl ? (
                                  <img
                                    src={acct.avatarUrl}
                                    alt={pillLabel}
                                    className="h-4 w-4 rounded-full object-cover shrink-0 ring-1 ring-white/10"
                                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                                  />
                                ) : (
                                  <ProviderIcon provider={post.provider} className="w-3 h-3" />
                                )}
                                {pillLabel}
                                {url && (
                                  <ArrowSquareOut className="h-2.5 w-2.5 text-white/30" weight="bold" />
                                )}
                              </>
                            );
                            return url ? (
                              <a
                                key={post.id}
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.05] px-3 py-2.5 sm:px-2.5 sm:py-1 text-[11px] font-medium text-white/60 transition-all hover:border-white/20 hover:bg-white/[0.09] hover:text-white/90"
                              >
                                {pillContent}
                              </a>
                            ) : (
                              <span
                                key={post.id}
                                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.06] px-3 py-2.5 sm:px-2.5 sm:py-1 text-[11px] text-white/50"
                              >
                                {pillContent}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {hasMore && (
              <div className="flex flex-col items-center gap-2">
                {loadMoreError && <p role="alert" className="text-xs text-red-300">Couldn&apos;t load more posts. Please try again.</p>}
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white/80 disabled:opacity-50"
                >
                  {loadingMore ? "Loading..." : "Load more"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
