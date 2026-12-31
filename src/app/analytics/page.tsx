"use client";

import { useEffect, useState, useMemo } from "react";
import dynamic from "next/dynamic";
import { supabase } from "@/app/login/supabaseClient";
import BestTimeHeatmap from "@/components/analytics/BestTimeHeatmap";
import TopPosts from "@/components/analytics/TopPosts";
import AiInsights from "@/components/analytics/AiInsights";
import HashtagPerformance from "@/components/analytics/HashtagPerformance";
import ExportReport from "@/components/analytics/ExportReport";
import { ArrowUpRight, Eye, Heart, ChatCircle, ShareNetwork, ChartBar, Binoculars, CursorClick, Warning } from "@phosphor-icons/react/dist/ssr";
import { AppNav } from "@/components/AppNav";
import { fetchRangeFor, splitPeriods, sumTotals } from "@/lib/analyticsPeriods";
import { canCompare, coverageNotes, type AccountCoverage } from "@/lib/analyticsCoverage";
import { engagementRate, knownTotal, knownViews } from "@/lib/engagement";

// The charting library is large, so it loads after the page instead of with it.
const ChartLoading = () => (
  <div className="h-[360px] rounded-3xl border border-white/[0.06] bg-white/[0.02] animate-pulse" />
);
const EngagementChart = dynamic(() => import("@/components/analytics/EngagementChart"), { ssr: false, loading: ChartLoading });
const PlatformBreakdown = dynamic(() => import("@/components/analytics/PlatformBreakdown"), { ssr: false, loading: ChartLoading });
const ContentTypeChart = dynamic(() => import("@/components/analytics/ContentTypeChart"), { ssr: false, loading: ChartLoading });
const FollowerGrowth = dynamic(() => import("@/components/analytics/FollowerGrowth"), { ssr: false, loading: ChartLoading });

type Metric = {
  videoId: string;
  platform: "youtube" | "facebook" | "instagram" | "bluesky" | "tiktok" | "x" | "pinterest";
  title: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares?: number;
  impressions?: number;
  clicks?: number;
  thumbnailUrl?: string | null;
  postedAt: string;
  hashtags?: string[];
};

type Totals = { views: number; likes: number; comments: number; shares: number };
type PlatformFilter = "all" | "youtube" | "facebook" | "instagram" | "bluesky" | "tiktok" | "x" | "pinterest";
type RangeFilter = "24h" | "1w" | "1m" | "1y";

const platformFilters: PlatformFilter[] = ["all", "youtube", "tiktok", "instagram", "facebook", "bluesky", "x", "pinterest"];
const platformLabels: Record<string, string> = {
  youtube: "YouTube",
  facebook: "Facebook",
  instagram: "Instagram",
  bluesky: "Bluesky",
  tiktok: "TikTok",
  x: "X (Twitter)",
  pinterest: "Pinterest",
};

// Tailwind needs literal class names, so map card counts to them.
const LG_COLS: Record<number, string> = {
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-4",
  5: "lg:grid-cols-5",
  6: "lg:grid-cols-6",
};

function formatStat(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 10_000) return (n / 1_000).toFixed(0) + "K";
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  // Rates like engagement are fractional; show one decimal, not 14 digits.
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}

function KpiCard({
  label,
  value,
  prevValue,
  loading,
  suffix = "",
  icon,
}: {
  label: string;
  /** null shows a dash: the platforms in view don't report this number. */
  value: number | null;
  prevValue?: number;
  loading: boolean;
  suffix?: string;
  icon: React.ReactNode;
}) {
  const change = value !== null && prevValue !== undefined && prevValue > 0
    ? ((value - prevValue) / prevValue) * 100
    : null;

  return (
    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] px-3 py-3 sm:px-5 sm:py-4 relative overflow-hidden group hover:border-white/[0.12] transition-colors">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-[11px] text-white/60 uppercase tracking-wider font-medium">{label}</p>
          <div className="mt-1.5">
            {loading ? (
              <span className="inline-block w-16 h-8 rounded-lg bg-white/[0.06] animate-pulse" />
            ) : (
              <p className="text-2xl font-bold text-white tabular-nums">
                {value === null ? "--" : <>{formatStat(value)}{suffix}</>}
              </p>
            )}
          </div>
        </div>
        <div className="w-9 h-9 rounded-xl bg-white/[0.04] flex items-center justify-center text-white/60 group-hover:text-white/90 transition-colors">
          {icon}
        </div>
      </div>
      {!loading && change !== null && (
        <div className="mt-2 flex items-center gap-1">
          <span
            className={`flex items-center gap-0.5 text-xs font-medium ${
              change >= 0 ? "text-emerald-400" : "text-red-400"
            }`}
          >
            <ArrowUpRight
              className={`w-3 h-3 ${change < 0 ? "rotate-180" : ""}`}
              weight="bold"
            />
            {Math.abs(change).toFixed(1)}%
          </span>
          <span className="text-[10px] text-white/60">vs prev period</span>
        </div>
      )}
    </div>
  );
}

function PlatformPill({
  platform,
  label,
  active,
  onClick,
}: {
  platform: string;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  const colorMap: Record<string, string> = {
    youtube: "border-red-500/40 bg-red-500/10 text-red-300",
    tiktok: "border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-300",
    instagram: "border-pink-500/40 bg-pink-500/10 text-pink-300",
    facebook: "border-blue-500/40 bg-blue-500/10 text-blue-300",
    bluesky: "border-sky-400/40 bg-sky-400/10 text-sky-300",
    x: "border-neutral-400/40 bg-neutral-400/10 text-neutral-300",
    pinterest: "border-red-600/40 bg-red-600/10 text-red-300",
  };

  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all border ${
        active
          ? platform === "all"
            ? "bg-white/10 text-white border-white/20"
            : colorMap[platform] || "bg-white/10 text-white border-white/20"
          : "text-white/60 hover:text-white/90 hover:bg-white/[0.03] border-transparent"
      }`}
    >
      {label}
    </button>
  );
}

export default function AnalyticsPage() {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [prevMetrics, setPrevMetrics] = useState<Metric[]>([]);
  const [totals, setTotals] = useState<Totals>({ views: 0, likes: 0, comments: 0, shares: 0 });
  const [prevTotals, setPrevTotals] = useState<Totals>({ views: 0, likes: 0, comments: 0, shares: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [coverage, setCoverage] = useState<AccountCoverage[]>([]);
  const [filter, setFilter] = useState<PlatformFilter>("all");
  const [range, setRange] = useState<RangeFilter>("1w");
  const [activeTab, setActiveTab] = useState<"overview" | "posts">("overview");

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) {
        window.location.href = "/login";
        return;
      }

      if (cancelled) return;
      setAuthToken(auth.session.access_token);
    }

    boot();
    return () => { cancelled = true; };
  }, []);

  const signedIn = authToken !== null;
  useEffect(() => {
    let cancelled = false;
    if (!signedIn) return;

    async function loadMetrics() {
      setLoading(true);
      setError(null);
      setWarnings([]);
      setCoverage([]);
      try {
        // The login token lasts an hour; getSession renews it when the page has been open longer.
        const { data: auth } = await supabase.auth.getSession();
        const token = auth.session?.access_token;
        if (cancelled) return;
        if (!token) {
          setError("You've been signed out. Sign in again to see your analytics.");
          return;
        }
        setAuthToken(token);
        // One request covers the selected period and, where the data allows, the one before it.
        const res = await fetch(`/api/analytics/metrics?range=${encodeURIComponent(fetchRangeFor(range))}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();

        if (cancelled) return;

        if (json.ok) {
          const { current, previous } = splitPeriods(json.metrics as Metric[], range, Date.now());
          setMetrics(current);
          setTotals(sumTotals(current));
          // Per-platform failures come back alongside ok:true; without these a broken
          // integration just looks like "no data".
          setWarnings(Array.from(new Set<string>((json.errors ?? []).filter(Boolean))));
          setCoverage(json.coverage ?? []);
          // No previous-period data (1y) means zero totals, which hides the comparison.
          setPrevMetrics(previous ?? []);
          setPrevTotals(sumTotals(previous ?? []));
        } else {
          setError(json.error || "Failed to load metrics");
        }
      } catch {
        if (!cancelled) setError("Failed to load metrics");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadMetrics();
    return () => { cancelled = true; };
  }, [signedIn, range]);

  const filtered = filter === "all" ? metrics : metrics.filter((m) => m.platform === filter);
  const filteredPrev = filter === "all" ? prevMetrics : prevMetrics.filter((m) => m.platform === filter);

  const filteredTotals = filter === "all"
    ? totals
    : {
        views: filtered.reduce((s, m) => s + (m.views ?? 0), 0),
        likes: filtered.reduce((s, m) => s + (m.likes ?? 0), 0),
        comments: filtered.reduce((s, m) => s + (m.comments ?? 0), 0),
        shares: filtered.reduce((s, m) => s + (m.shares ?? 0), 0),
      };

  const filteredPrevTotals = filter === "all"
    ? prevTotals
    : {
        views: filteredPrev.reduce((s, m) => s + (m.views ?? 0), 0),
        likes: filteredPrev.reduce((s, m) => s + (m.likes ?? 0), 0),
        comments: filteredPrev.reduce((s, m) => s + (m.comments ?? 0), 0),
        shares: filteredPrev.reduce((s, m) => s + (m.shares ?? 0), 0),
      };

  // Growth is only shown when every post of the previous period was read.
  const now = Date.now();
  const comparable = canCompare(coverage, range, filter, now);
  const notes = coverageNotes(coverage, range, filter, platformLabels, now);
  const comparison = comparable ? filteredPrevTotals : { views: 0, likes: 0, comments: 0, shares: 0 };

  const totalViews = filtered.length > 0 ? knownViews(filtered) : 0;
  const totalLikes = filtered.length > 0 ? knownTotal(filtered.map((m) => m.likes)) : 0;
  const totalComments = filtered.length > 0 ? knownTotal(filtered.map((m) => m.comments)) : 0;
  const rate = engagementRate(filtered);
  const prevRate = comparable ? engagementRate(filteredPrev) : null;

  // Facebook and Bluesky never report views; Instagram only does with the insights permission.
  const mayLackViews = filter === "facebook" || filter === "bluesky" || filter === "instagram";
  const showViews = !mayLackViews || filtered.some((m) => m.views !== null);
  const showShares = filtered.some((m) => m.shares !== undefined);
  // Impressions and clicks are Pinterest-only, so they'd be misleading next to other platforms' totals.
  const showReach = filter === "pinterest";
  const reach = {
    impressions: filtered.reduce((s, m) => s + (m.impressions ?? 0), 0),
    clicks: filtered.reduce((s, m) => s + (m.clicks ?? 0), 0),
  };
  const prevReach = {
    impressions: filteredPrev.reduce((s, m) => s + (m.impressions ?? 0), 0),
    clicks: filteredPrev.reduce((s, m) => s + (m.clicks ?? 0), 0),
  };
  const kpiCount = 3 + (showViews ? 1 : 0) + (showShares ? 1 : 0) + (showReach ? 2 : 0);
  const kpiCols = LG_COLS[Math.min(kpiCount, 6)] ?? "lg:grid-cols-4";

  return (
    <main className="min-h-screen bg-[#050505] text-white relative overflow-hidden">
      <AppNav />

      <div className="relative z-10 mx-auto max-w-7xl px-4 pt-6 sm:px-6 sm:pt-8 pb-16">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Analytics</h1>

          <div className="flex flex-wrap items-center gap-3">
          {/* Export buttons */}
          {!loading && (
            <ExportReport
              metrics={filtered}
              range={range}
              platform={filter}
              warnings={warnings}
              notes={notes}
            />
          )}

          {/* View tabs */}
          <div className="flex rounded-xl border border-white/[0.07] bg-white/[0.02] p-0.5">
            <button
              onClick={() => setActiveTab("overview")}
              className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all ${
                activeTab === "overview"
                  ? "bg-white/10 text-white"
                  : "text-white/60 hover:text-white/90"
              }`}
            >
              Overview
            </button>
            <button
              onClick={() => setActiveTab("posts")}
              className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all ${
                activeTab === "posts"
                  ? "bg-white/10 text-white"
                  : "text-white/60 hover:text-white/90"
              }`}
            >
              Posts
            </button>
          </div>
          </div>
        </div>

        {/* A single native picker keeps all networks reachable on narrow screens. */}
        <div className="flex flex-wrap items-center gap-2 mb-4 lg:gap-4">
          {/* Time range */}
          <div className="flex rounded-xl border border-white/[0.07] bg-white/[0.02] p-0.5">
            {(["24h", "1w", "1m", "1y"] as RangeFilter[]).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`min-h-11 px-2.5 sm:px-3.5 rounded-lg text-sm font-medium transition-all ${
                  range === r
                    ? "bg-blue-500/20 text-blue-200"
                    : "text-white/60 hover:text-white/90"
                }`}
              >
                {r === "24h" ? "24h" : r === "1w" ? "7d" : r === "1m" ? "30d" : "1y"}
              </button>
            ))}
          </div>

          <div className="hidden h-6 w-px bg-white/[0.06] xl:block" />

          {/* Platform filters */}
          <select
            aria-label="Filter by platform"
            className="min-h-12 min-w-0 flex-1 rounded-xl border border-white/10 bg-neutral-900 px-2 text-sm text-white lg:hidden"
            value={filter}
            onChange={(event) => setFilter(event.target.value as PlatformFilter)}
          >
            {platformFilters.map((key) => <option key={key} value={key}>{key === "all" ? "All platforms" : platformLabels[key]}</option>)}
          </select>
          <div className="hidden flex-wrap gap-1.5 lg:flex">
            {platformFilters.map((p) => (
              <PlatformPill
                key={p}
                platform={p}
                label={p === "all" ? "All Platforms" : platformLabels[p]}
                active={filter === p}
                onClick={() => setFilter(p)}
              />
            ))}
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/[0.05] p-4 mb-6">
            <p className="text-sm text-red-400">{error}</p>
          </div>
        )}

        {!loading && warnings.length > 0 && (
          <div role="status" className="rounded-2xl border border-amber-500/20 bg-amber-500/[0.05] p-4 mb-6 flex gap-3">
            <Warning className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" weight="bold" />
            <div className="min-w-0">
              <p className="text-sm text-amber-300">Some platforms couldn&apos;t load — their numbers may be missing or incomplete.</p>
              <ul className="mt-1.5 space-y-0.5">
                {warnings.slice(0, 5).map((w) => (
                  <li key={w} className="text-xs text-amber-200/60 break-words">{w}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {!loading && notes.length > 0 && (
          <ul className="mb-6 space-y-0.5">
            {notes.map((n) => (
              <li key={n} className="text-xs text-white/60">{n}</li>
            ))}
          </ul>
        )}

        {/* KPI Cards */}
        <div className={`grid gap-3 mb-6 grid-cols-2 ${kpiCols}`}>
          {showReach && (
            <KpiCard
              label="Impressions"
              value={reach.impressions}
              prevValue={comparable ? prevReach.impressions : undefined}
              loading={loading}
              icon={<Binoculars className="w-4 h-4" weight="duotone" />}
            />
          )}
          {showViews && (
            <KpiCard
              label="Views"
              value={totalViews}
              prevValue={comparison.views}
              loading={loading}
              icon={
                <Eye className="w-4 h-4" weight="duotone" />
              }
            />
          )}
          <KpiCard
            label={filter === "pinterest" ? "Saves" : "Likes"}
            value={totalLikes}
            prevValue={comparison.likes}
            loading={loading}
            icon={
              <Heart className="w-4 h-4" weight="duotone" />
            }
          />
          <KpiCard
            label="Comments"
            value={totalComments}
            prevValue={comparison.comments}
            loading={loading}
            icon={
              <ChatCircle className="w-4 h-4" weight="duotone" />
            }
          />
          {showShares && (
            <KpiCard
              label="Shares"
              value={filteredTotals.shares}
              prevValue={comparison.shares}
              loading={loading}
              icon={
                <ShareNetwork className="w-4 h-4" weight="duotone" />
              }
            />
          )}
          {showReach && (
            <KpiCard
              label="Clicks"
              value={reach.clicks}
              prevValue={comparable ? prevReach.clicks : undefined}
              loading={loading}
              icon={<CursorClick className="w-4 h-4" weight="duotone" />}
            />
          )}
          <KpiCard
            label="Eng. Rate"
            value={rate}
            prevValue={prevRate ?? undefined}
            loading={loading}
            suffix="%"
            icon={
              <ChartBar className="w-4 h-4" weight="duotone" />
            }
          />
        </div>

        {/* Content based on active tab */}
        {activeTab === "overview" ? (
          <div className="space-y-6">
            {/* AI Insights */}
            {!loading && authToken && (
              <AiInsights
                metrics={filtered}
                totals={filteredTotals}
                prevTotals={comparison}
                range={range}
                authToken={authToken}
              />
            )}

            {/* Follower growth */}
            {!loading && authToken && (
              <FollowerGrowth authToken={authToken} range={range} />
            )}

            {/* Trend chart */}
            {!loading && (
              <EngagementChart metrics={filtered} range={range} />
            )}

            {/* Three-column: Platform breakdown + Content mix + Best time heatmap */}
            {!loading && (
              <div className={`grid grid-cols-1 gap-6 ${filtered.length > 0 ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
                <PlatformBreakdown metrics={filtered} />
                <ContentTypeChart metrics={filtered} />
                <BestTimeHeatmap metrics={filtered} />
              </div>
            )}

            {/* Hashtag performance */}
            {!loading && (
              <HashtagPerformance metrics={filtered} />
            )}

            {/* Top posts preview */}
            {!loading && filtered.length > 0 && (
              <TopPosts metrics={filtered} />
            )}
          </div>
        ) : (
          /* Posts tab - detailed post list */
          <div>
            {loading ? (
              <div className="space-y-2">
                {[...Array(8)].map((_, i) => (
                  <div key={i} className="h-16 rounded-2xl border border-white/[0.06] bg-white/[0.02] animate-pulse" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-10 text-center">
                <p className="text-white/60">No posted content yet. Metrics will appear here once your posts are published.</p>
              </div>
            ) : (
              <TopPosts metrics={filtered} />
            )}
          </div>
        )}

        {/* Loading overlay for charts */}
        {loading && activeTab === "overview" && (
          <div className="space-y-6 mt-6">
            <div className="h-[360px] rounded-3xl border border-white/[0.06] bg-white/[0.02] animate-pulse" />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="h-[360px] rounded-3xl border border-white/[0.06] bg-white/[0.02] animate-pulse" />
              <div className="h-[360px] rounded-3xl border border-white/[0.06] bg-white/[0.02] animate-pulse" />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
