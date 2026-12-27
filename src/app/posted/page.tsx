"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { getPostUrl } from "@/lib/postLinks";
import { Check, ArrowSquareOut, FilmSlate } from "@phosphor-icons/react/dist/ssr";
import { PostsHeader, PostSectionHeading, ProviderIcon, providerLabel, thumbnailSize } from "@/components/PostList";
import { AppNav } from "@/components/AppNav";
import { postedHasMore, postedPageRange, summarizePosted, type PostedSummaryRow } from "@/lib/postedPaging";
import { postedDayLabel } from "@/lib/postedDay";
import { readAllRows } from "@/lib/postCounts";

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

type AccountInfo = { profileName: string | null };

type PostGroup = {
  groupId: string;
  title: string | null;
  description: string | null;
  posted_at: string | null;
  posts: PostedPost[];
};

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

  if (!src) {
    return (
      <div className={`${thumbnailSize} flex items-center justify-center bg-white/5`}>
        {hasPrivateYouTube ? <span className="text-xs text-white/65">Private</span> : <FilmSlate className="h-6 w-6 text-white/45" />}
      </div>
    );
  }
  return (
    <img src={src} alt="" className={thumbnailSize} loading="lazy" decoding="async"
      onError={() => setIdx((v) => v + 1)} />
  );
}

export default function PostedPage() {
  const [posts, setPosts] = useState<PostedPost[]>([]);
  const [loading, setLoading] = useState(true);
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

      const token = auth.session.access_token;
      let teamId: string | null = null;
      try {
        const res = await fetch("/api/team/me", { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json();
        if (json.ok) teamId = json.teamId;
      } catch {}

      if (!teamId) { setLoadError(true); setLoading(false); return; }

      // The list loads a page at a time; the header numbers need only a few columns of every row.
      const [firstPage, summaryRows] = await Promise.all([
        fetchPostedPage(teamId, 0),
        readAllRows<PostedSummaryRow>((from, to) =>
          supabase
            .from("scheduled_posts")
            .select("id, group_id, provider, posted_at")
            .eq("team_id", teamId)
            .eq("status", "posted")
            .order("posted_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to)
        ),
      ]);

      setTeamId(teamId);
      setPosts(firstPage);
      setHasMore(postedHasMore(firstPage.length));
      if (summaryRows) setSummary(summarizePosted(summaryRows, new Date()));

      // Identify the destination alongside its platform.
      try {
        const acctRes = await fetch("/api/platform-accounts", { headers: { Authorization: `Bearer ${token}` } });
        const acctJson = await acctRes.json();
        if (acctJson.ok) {
          const map = new Map<string, AccountInfo>();
          for (const a of acctJson.data ?? []) {
            map.set(a.id, { profileName: a.label || a.profile_name || null });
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
      <AppNav />

      <div className="relative z-10 mx-auto max-w-5xl px-4 pb-20 pt-5 sm:px-6 sm:pt-8">

        {/* Page header — matches scheduled page style */}
        <PostsHeader title="Posted">
          {loading ? "Loading history…" : !loadError && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:gap-x-5 sm:text-sm">
              <span><strong className="text-white">{uploadCount}</strong> {summary ? "all time" : "loaded"}</span>
              <span><strong className="text-blue-300">{thisMonthCount}</strong> this month</span>
              <span><strong className="text-white">{platformCount}</strong> platform{platformCount === 1 ? "" : "s"}</span>
            </div>
          )}
        </PostsHeader>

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
            <p className="mt-1.5 max-w-xs text-sm text-white/60">Once your scheduled posts go live they'll appear here with platform links.</p>
            <Link href="/scheduled" className="mt-6 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white/80">
              View scheduled posts
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            {byMonth.map(({ label, groups: monthGroups }) => (
              <div key={label}>
                {/* Month header */}
                <PostSectionHeading label={label} count={monthGroups.length} />
                <div className="divide-y divide-white/[0.08] overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]">
                  {monthGroups.map((group) => (
                    <div
                      key={group.groupId}
                      className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 p-3 hover:bg-white/[0.015] sm:gap-x-5 sm:p-5"
                    >
                      <div className="sm:row-span-2"><PostThumbnail group={group} /></div>

                      <div className="contents">
                        {/* Title row */}
                        <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <div className="min-w-0 max-w-full">
                            <p className="line-clamp-2 break-words text-sm font-semibold text-white sm:text-base">
                              {group.title || "Untitled"}
                            </p>
                            {group.description && (
                              <p className="mt-1 line-clamp-1 break-all text-xs text-white/60 sm:text-sm">{group.description}</p>
                            )}
                          </div>
                          <div className="text-xs sm:shrink-0 sm:text-right">
                            <p className="inline-flex items-center gap-1 font-medium text-emerald-300">
                              <Check className="h-4 w-4" weight="bold" /> Published
                            </p>
                            <p className="mt-0.5 text-white/75">
                              {postedDayLabel(group.posted_at, new Date())} {formatTime(group.posted_at)}
                            </p>
                          </div>
                        </div>

                        {/* Platform pills */}
                        <div className="col-span-full flex flex-wrap gap-1.5 sm:col-start-2">
                          {group.posts.map((post) => {
                            const url = getPostUrl(post.provider, post.platform_post_id, { youtubeIsShort: (post as any).youtube_settings?.is_short === true });
                            const acct = post.platform_account_id ? accountMap.get(post.platform_account_id) : undefined;
                            const platform = providerLabel(post.provider);
                            const pillContent = (
                              <>
                                <ProviderIcon provider={post.provider} />
                                <span className="truncate">{platform}{acct?.profileName && ` · ${acct.profileName}`}</span>
                                {url && <ArrowSquareOut className="h-4 w-4 shrink-0 text-blue-300" />}
                              </>
                            );
                            return url ? (
                              <a
                                key={post.id}
                                href={url}
                                title={`Open on ${platform}${acct?.profileName ? ` · ${acct.profileName}` : ""}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 text-xs font-medium text-white/85 hover:border-blue-400/40 hover:bg-blue-400/10 sm:min-h-9"
                              >
                                {pillContent}
                              </a>
                            ) : (
                              <span
                                key={post.id}
                                className="inline-flex max-w-full items-center gap-2 rounded-full px-3 py-2 text-xs text-white/65"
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
