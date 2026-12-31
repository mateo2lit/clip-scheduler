"use client";

import { teamMe } from "@/lib/teamMe";
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import {
  ArrowUp,
  ArrowDown,
  Plus,
  CaretRight,
  CalendarBlank,
  ChatCircleDots,
  ChartBar,
  Sparkle,
  LinkSimple,
  Clock,
  Check,
  PencilSimple,
  Question,
  Warning,
} from "@phosphor-icons/react/dist/ssr";
import { AppNav } from "@/components/AppNav";
import { GettingStarted } from "@/components/GettingStarted";
import { PastDueBanner } from "@/components/PastDueBanner";
import { PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { thumbnailUrl } from "@/app/calendar/types";
import { countPostGroups, FAILED_NOTICE_DAYS } from "@/lib/failedPosts";
import { WAITING_STATUSES, countWaitingPosts, readAllRows } from "@/lib/postCounts";
import { accountStorageKey, safeGet, safeSet } from "@/lib/accountStorage";
import { CHECKLIST_DISMISSED_KEY, gettingStarted } from "@/lib/gettingStarted";
import { trialAvailable } from "@/lib/plans";
import { accountsToReconnect, nextPosts, whenLabel, type UpcomingPost } from "@/lib/dashboardSummary";

const UPCOMING_SHOWN = 4;

// null = could not be loaded, shown as a dash rather than a wrong 0
type PostCounts = {
  scheduled: number | null;
  posted: number | null;
  drafts: number | null;
};

type AnalyticsTotals = {
  views: number;
  prevViews: number;
};

function formatStat(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

export default function DashboardPage() {
  const [counts, setCounts] = useState<PostCounts>({ scheduled: null, posted: null, drafts: null });
  const [loading, setLoading] = useState(true);
  const [totals, setTotals] = useState<AnalyticsTotals | null>(null);
  const [totalsLoading, setTotalsLoading] = useState(true);
  const [failedCount, setFailedCount] = useState(0);
  // Posts an AI assistant or the API prepared that wait for a person's approval
  const [pendingCount, setPendingCount] = useState(0);
  const [failedGroupId, setFailedGroupId] = useState<string | null>(null);
  const [pastDue, setPastDue] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [canManageAccounts, setCanManageAccounts] = useState(false);
  const [toReconnect, setToReconnect] = useState<string[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingPost[]>([]);
  // For the first-steps checklist. null = not known, and then the checklist stays hidden.
  const [accountCount, setAccountCount] = useState<number | null>(null);
  const [hasUpload, setHasUpload] = useState<boolean | null>(null);
  const [waitingGroupId, setWaitingGroupId] = useState<string | null>(null);
  const [planNeeded, setPlanNeeded] = useState<"trial" | "subscribe" | null>(null);
  const [checklistKey, setChecklistKey] = useState<string | null>(null);
  const [checklistDismissed, setChecklistDismissed] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      setLoading(true);

      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) {
        window.location.href = "/login";
        return;
      }

      if (cancelled) return;

      const token = auth.session.access_token;
      const dismissedKey = accountStorageKey(CHECKLIST_DISMISSED_KEY, auth.session.user.id);
      setChecklistKey(dismissedKey);
      setChecklistDismissed(safeGet(window.localStorage, dismissedKey) !== null);

      // Redirect to onboarding if not yet completed (enforces paywall)
      try {
        const onbRes = await fetch("/api/onboarding", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const onbJson = await onbRes.json().catch(() => ({}));
        // A paused teammate is refused here too. They have nothing to set up: teamMe explains it.
        if (!onbJson.completed && onbJson.code !== "team_paused") {
          window.location.href = "/onboarding";
          return;
        }
      } catch {}
      let teamId: string | null = null;
      try {
        const res = await teamMe({
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (json.ok) {
          teamId = json.teamId;
          setIsOwner(json.role === "owner");
          setCanManageAccounts(json.role === "owner" || json.role === "admin");
        }
      } catch {}

      if (!teamId || cancelled) {
        setLoading(false);
        setTotalsLoading(false);
        return;
      }

      // Billing state — reads Stripe, so it doesn't hold up the rest
      fetch("/api/team/plan", { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => res.json())
        .then((json) => {
          if (cancelled) return;
          setPastDue(json.plan_status === "past_due");
          if (json.ok && !json.free_remaining && !["trialing", "active", "past_due"].includes(json.plan_status)) setPlanNeeded(trialAvailable(json) ? "trial" : "subscribe");
        })
        .catch(() => {});

      // Accounts whose sign-in has run out: posts to them fail until someone reconnects
      fetch("/api/platform-accounts", { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => res.json())
        .then((json) => {
          if (cancelled || !json.ok) return;
          setToReconnect(accountsToReconnect(json.data, (p) => PLATFORM_LABELS[p] ?? p));
          if (Array.isArray(json.data)) setAccountCount(json.data.filter((a: { needs_reconnect?: boolean }) => !a.needs_reconnect).length);
        })
        .catch(() => {});

      // Post counts, one per upload like the Scheduled, Posted and Drafts pages: several rows when it goes to several accounts
      const rowsWith = (statuses: string[]) =>
        readAllRows<{ id: string; group_id: string | null; status: string }>((from, to) =>
          supabase
            .from("scheduled_posts")
            .select("id, group_id, status")
            .eq("team_id", teamId)
            .in("status", statuses)
            .order("id", { ascending: true })
            .range(from, to)
        );
      const failedSince = new Date(Date.now() - FAILED_NOTICE_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const [waitingRows, postedRows, draftRows, failedRes, upcomingRes, pendingRes] = await Promise.all([
        rowsWith(WAITING_STATUSES),
        rowsWith(["posted"]),
        rowsWith(["draft"]),
        supabase
          .from("scheduled_posts")
          .select("id, group_id")
          .eq("team_id", teamId)
          .eq("status", "failed")
          .gte("scheduled_for", failedSince)
          .order("scheduled_for", { ascending: false }),
        supabase
          .from("scheduled_posts")
          .select("id, group_id, title, provider, scheduled_for, thumbnail_path")
          .eq("team_id", teamId)
          .eq("status", "scheduled")
          .gte("scheduled_for", new Date().toISOString())
          .order("scheduled_for", { ascending: true })
          .limit(60), // rows, one per account: enough to fill the list
        // Counted in groups, as the Scheduled page does: a group of several posts is one approval.
        supabase
          .from("scheduled_posts")
          .select("id, group_id")
          .eq("team_id", teamId)
          .eq("status", "pending_approval"),
      ]);

      if (cancelled) return;

      setWaitingGroupId(waitingRows?.[0]?.group_id ?? null);
      setCounts({
        scheduled: waitingRows && countWaitingPosts(waitingRows),
        posted: postedRows && countPostGroups(postedRows),
        drafts: draftRows && countPostGroups(draftRows),
      });
      setFailedCount(countPostGroups(failedRes.data));
      setPendingCount(countPostGroups(pendingRes.data));
      setFailedGroupId(failedRes.data?.[0]?.group_id ?? null);
      setUpcoming(nextPosts(upcomingRes.data, UPCOMING_SHOWN));
      setLoading(false);

      // Only the checklist asks this, and it goes away with the first published post
      if (postedRows?.length === 0) {
        fetch("/api/uploads", { headers: { Authorization: `Bearer ${token}` } })
          .then((res) => res.json())
          .then((json) => { if (!cancelled && json.ok) setHasUpload(json.has_any === true); })
          .catch(() => {});
      }

      // Analytics totals — slow (external API calls), loads separately
      // Use localStorage as a stale-while-revalidate cache keyed by teamId
      const cacheKey = `dashboard_stats_v3_${teamId}`;
      const cacheTtl = 15 * 60 * 1000; // 15 min
      let cacheHit = false;
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const cached = JSON.parse(raw) as { views: number; prevViews: number; cachedAt: number };
          if (!cancelled) {
            setTotals({ views: cached.views, prevViews: cached.prevViews });
            setTotalsLoading(false);
          }
          cacheHit = true;
          // If fresh, skip the network call entirely
          if (Date.now() - cached.cachedAt < cacheTtl) return;
          // If stale, fall through to refresh silently in background
        }
      } catch {}

      try {
        // range=2m → fetch 60 days of metrics, split client-side into this month vs prev month
        const analyticsRes = await fetch("/api/analytics/metrics?range=2m", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const analyticsJson = await analyticsRes.json();
        if (!cancelled && analyticsJson.ok) {
          const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
          const metrics: any[] = analyticsJson.metrics ?? [];
          const thisMonth = metrics.filter((m) => new Date(m.postedAt).getTime() >= thirtyDaysAgo);
          const prevMonth = metrics.filter((m) => new Date(m.postedAt).getTime() < thirtyDaysAgo);
          const fresh = {
            views: thisMonth.reduce((s: number, m: any) => s + (m.views ?? 0), 0),
            prevViews: prevMonth.reduce((s: number, m: any) => s + (m.views ?? 0), 0),
          };
          setTotals(fresh);
          try {
            localStorage.setItem(cacheKey, JSON.stringify({ ...fresh, cachedAt: Date.now() }));
          } catch {}
        }
      } catch {}
      if (!cancelled && !cacheHit) setTotalsLoading(false);
    }

    boot();
    return () => {
      cancelled = true;
    };
  }, []);

  const checklist = gettingStarted({
    loading,
    dismissed: checklistDismissed,
    posted: counts.posted,
    waiting: counts.scheduled,
    waitingGroupId,
    failed: failedCount,
    failedGroupId,
    accounts: accountCount,
    hasUpload,
    canConnect: canManageAccounts,
  });
  const retryHref = failedCount === 1 ? checklist?.find((step) => step.retry)?.href : null;

  return (
    <main className="min-h-screen bg-[#050505] text-white relative overflow-hidden">
      <AppNav />

      <div className="relative z-10 mx-auto max-w-6xl px-4 pt-10 pb-16 sm:px-6">
        {pastDue && <PastDueBanner isOwner={isOwner} className="mb-4" />}

        {pendingCount > 0 && (
          <Link
            href="/scheduled"
            className="group mb-4 flex items-center justify-between gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 transition-colors hover:bg-amber-500/15"
          >
            <span className="flex items-center gap-2">
              <Clock className="h-4 w-4 shrink-0" weight="fill" />
              {pendingCount === 1 ? "1 post is" : `${pendingCount} posts are`} waiting for approval.
            </span>
            <CaretRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" weight="bold" />
          </Link>
        )}

        {failedCount > 0 && (
          <Link
            href={retryHref ?? "/scheduled"}
            className="group mb-4 flex items-center justify-between gap-3 rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-300 transition-colors hover:bg-red-500/15"
          >
            <span className="flex items-center gap-2">
              <Warning className="h-4 w-4 shrink-0" weight="fill" />
              {failedCount === 1 ? "1 post" : `${failedCount} posts`} failed to publish in the last {FAILED_NOTICE_DAYS} days. Review and retry.
            </span>
            <CaretRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" weight="bold" />
          </Link>
        )}

        {toReconnect.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            <p className="flex min-w-0 flex-1 basis-60 items-start gap-2">
              <Warning className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">
                  {toReconnect.length === 1 ? "1 account needs" : `${toReconnect.length} accounts need`} reconnecting:
                </span>{" "}
                {toReconnect.join(", ")}. Posts to {toReconnect.length === 1 ? "it" : "them"} may fail until then.
                {!canManageAccounts && " Ask your team's owner or an admin to reconnect."}
              </span>
            </p>
            {canManageAccounts && (
              <Link
                href="/settings?tab=connected"
                className="shrink-0 rounded-full bg-amber-400 px-4 py-2 text-xs font-semibold text-black transition-colors hover:bg-amber-300"
              >
                Reconnect
              </Link>
            )}
          </div>
        )}

        {checklist && (
          <GettingStarted
            steps={checklist}
            plan={planNeeded}
            isOwner={isOwner}
            onDismiss={() => {
              if (checklistKey) safeSet(window.localStorage, checklistKey, "1");
              setChecklistDismissed(true);
            }}
          />
        )}

        {/* Stats row */}
        {!checklist && (
          <div className="grid grid-cols-3 gap-2 sm:gap-4">
            <div className="rounded-2xl sm:rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] px-3 py-3 sm:px-5 sm:py-4">
              <p className="text-[10px] sm:text-xs text-white/60 uppercase tracking-normal sm:tracking-wider">Views <span className="normal-case tracking-normal text-white/60">· 30d</span></p>
              <div className="flex flex-wrap items-end gap-x-2 mt-1.5">
                <p className="text-xl sm:text-3xl font-bold tabular-nums text-white">
                  {totalsLoading ? (
                    <span className="inline-block w-12 h-8 rounded bg-white/[0.06] animate-pulse" />
                  ) : totals ? (
                    formatStat(totals.views)
                  ) : (
                    <span className="text-white/60 text-2xl">—</span>
                  )}
                </p>
                {!totalsLoading && totals && totals.prevViews > 0 && (
                  <span className={`mb-1 flex items-center gap-0.5 text-xs font-medium ${totals.views >= totals.prevViews ? "text-emerald-400" : "text-red-400"}`}>
                    {totals.views >= totals.prevViews ? (
                      <ArrowUp className="w-3 h-3" weight="bold" />
                    ) : (
                      <ArrowDown className="w-3 h-3" weight="bold" />
                    )}
                    {Math.abs(Math.round(((totals.views - totals.prevViews) / totals.prevViews) * 100))}%
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-2xl sm:rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] px-3 py-3 sm:px-5 sm:py-4">
              <p className="text-[10px] sm:text-xs text-white/60 uppercase tracking-normal sm:tracking-wider">Posted</p>
              <p className="text-xl sm:text-3xl font-bold mt-1.5 tabular-nums text-emerald-400">
                {loading ? (
                  <span className="inline-block w-8 h-8 rounded bg-white/[0.06] animate-pulse" />
                ) : (
                  counts.posted ?? <span className="text-white/60 text-2xl">—</span>
                )}
              </p>
            </div>
            <div className="rounded-2xl sm:rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] px-3 py-3 sm:px-5 sm:py-4">
              <p className="text-[10px] sm:text-xs text-white/60 uppercase tracking-normal sm:tracking-wider">Scheduled</p>
              <p className="text-xl sm:text-3xl font-bold mt-1.5 tabular-nums text-blue-400">
                {loading ? (
                  <span className="inline-block w-8 h-8 rounded bg-white/[0.06] animate-pulse" />
                ) : (
                  counts.scheduled ?? <span className="text-white/60 text-2xl">—</span>
                )}
              </p>
            </div>
          </div>
        )}

        {/* Upload CTA */}
        {!checklist && (
          <div className="mt-6">
            <Link
              href="/uploads"
              className="group flex items-center justify-between gap-4 rounded-3xl border border-violet-500/20 bg-gradient-to-r from-violet-500/[0.06] to-fuchsia-500/[0.03] shadow-[0_0_50px_rgba(139,92,246,0.07)] p-6 hover:border-violet-400/30 hover:from-violet-500/[0.09] hover:to-fuchsia-500/[0.06] transition-all"
            >
              <div className="flex items-center gap-4">
                <div className="h-11 w-11 shrink-0 rounded-xl bg-gradient-to-br from-violet-500/20 to-fuchsia-500/20 flex items-center justify-center group-hover:from-violet-500/30 group-hover:to-fuchsia-500/30 transition-all">
                  <Plus className="w-5 h-5 text-violet-400" weight="bold" />
                </div>
                <div>
                  <p className="font-semibold text-white/90">Upload a new video</p>
                  <p className="text-sm text-white/60 mt-0.5">Schedule across all your platforms in one go</p>
                </div>
              </div>
              <CaretRight className="w-5 h-5 shrink-0 text-white/20 group-hover:text-violet-400/60 group-hover:translate-x-0.5 transition-all" weight="bold" />
            </Link>
          </div>
        )}

        {/* The next posts, or the way to the calendar while there are none */}
        {upcoming.length > 0 ? (
          <section
            aria-labelledby="upcoming-title"
            className="mt-4 rounded-3xl border border-white/10 bg-white/[0.03] p-4 shadow-[0_20px_70px_rgba(2,6,23,0.45)] sm:p-5"
          >
            <div className="flex items-center justify-between gap-3 px-1">
              <h2 id="upcoming-title" className="font-semibold text-white/90">Coming up</h2>
              <Link href="/calendar" className="flex min-h-[40px] items-center gap-1 text-sm text-white/60 transition-colors hover:text-white/90">
                Open calendar
                <CaretRight className="h-4 w-4" weight="bold" />
              </Link>
            </div>
            <ul className="mt-1 divide-y divide-white/[0.06]">
              {upcoming.map((post) => (
                <li key={post.id} className="flex items-center gap-3 px-1 py-3">
                  {post.thumbnailPath ? (
                    <img
                      src={thumbnailUrl(post.thumbnailPath, process.env.NEXT_PUBLIC_SUPABASE_URL!) ?? undefined}
                      alt=""
                      className="h-10 w-[71px] shrink-0 rounded-lg border border-white/[0.08] object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-[71px] shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03]">
                      <CalendarBlank className="h-4 w-4 text-white/40" weight="duotone" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white/90">{post.title || "Untitled"}</p>
                    <p className="mt-0.5 text-xs text-white/60 tabular-nums">{whenLabel(post.scheduledFor, new Date())}</p>
                  </div>
                  <div className="flex max-w-[76px] sm:max-w-[45%] shrink-0 flex-wrap items-center justify-end gap-1.5">
                    <span className="sr-only">{post.providers.map((p) => PLATFORM_LABELS[p] ?? p).join(", ")}</span>
                    {post.providers.map((p) => (
                      <PlatformIcon key={p} provider={p} className="h-3.5 w-3.5 text-white/70" />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : (
        <div className="mt-4">
          <Link
            href="/calendar"
            className="group flex items-center justify-between gap-4 rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] p-6 hover:bg-white/[0.04] hover:border-white/20 transition-all"
          >
            <div className="flex items-center gap-4">
              <div className="h-11 w-11 shrink-0 rounded-xl bg-purple-500/10 flex items-center justify-center group-hover:bg-purple-500/15 transition-colors">
                <CalendarBlank className="w-5 h-5 text-purple-400" weight="duotone" />
              </div>
              <div>
                <p className="font-semibold text-white/90">Content Calendar</p>
                <p className="text-sm text-white/60 mt-0.5">See all your posts on a monthly calendar</p>
              </div>
            </div>
            <CaretRight className="w-5 h-5 shrink-0 text-white/20 group-hover:text-white/40 group-hover:translate-x-0.5 transition-all" weight="bold" />
          </Link>
        </div>
        )}

        {/* Quick access row */}
        <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-4">
          <Link
            href="/comments"
            className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 hover:bg-white/[0.04] hover:border-white/20 transition-all"
          >
            <div className="h-8 w-8 shrink-0 rounded-lg bg-cyan-500/10 flex items-center justify-center group-hover:bg-cyan-500/15 transition-colors">
              <ChatCircleDots className="w-4 h-4 text-cyan-400" weight="duotone" />
            </div>
            <span className="text-sm font-medium text-white/70 group-hover:text-white/90 transition-colors">Comments</span>
          </Link>
          <Link
            href="/analytics"
            className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 hover:bg-white/[0.04] hover:border-white/20 transition-all"
          >
            <div className="h-8 w-8 shrink-0 rounded-lg bg-sky-500/10 flex items-center justify-center group-hover:bg-sky-500/15 transition-colors">
              <ChartBar className="w-4 h-4 text-sky-400" weight="duotone" />
            </div>
            <span className="text-sm font-medium text-white/70 group-hover:text-white/90 transition-colors">Analytics</span>
          </Link>
          <Link
            href="/link-in-bio"
            className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 hover:bg-white/[0.04] hover:border-white/20 transition-all"
          >
            <div className="h-8 w-8 shrink-0 rounded-lg bg-pink-500/10 flex items-center justify-center group-hover:bg-pink-500/15 transition-colors">
              <LinkSimple className="w-4 h-4 text-pink-400" weight="bold" />
            </div>
            <span className="text-sm font-medium text-white/70 group-hover:text-white/90 transition-colors">Link in Bio</span>
          </Link>
          <Link
            href="/ai-clips"
            className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 hover:bg-white/[0.04] hover:border-white/20 transition-all"
          >
            <div className="h-8 w-8 shrink-0 rounded-lg bg-violet-500/10 flex items-center justify-center group-hover:bg-violet-500/15 transition-colors">
              <Sparkle className="w-4 h-4 text-violet-400" weight="duotone" />
            </div>
            <span>
              <span className="block text-sm font-medium text-white/70 group-hover:text-white/90 transition-colors">AI Clips</span>
              <span className="block text-xs text-white/60">Team plan</span>
            </span>
          </Link>
        </div>

        {/* Section label */}
        <div className="mt-10 mb-4">
          <h2 className="text-xs font-semibold text-white/60 uppercase tracking-widest">Overview</h2>
        </div>

        {/* Navigation Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            {
              href: "/scheduled",
              label: "Scheduled",
              desc: "Queued for publishing",
              count: counts.scheduled,
              color: "blue",
              icon: <Clock className="w-5 h-5" weight="duotone" />,
            },
            {
              href: "/posted",
              label: "Posted",
              desc: "Successfully published",
              count: counts.posted,
              color: "emerald",
              icon: <Check className="w-5 h-5" weight="bold" />,
            },
            {
              href: "/drafts",
              label: "Drafts",
              desc: "Saved for later",
              count: counts.drafts,
              color: "amber",
              icon: <PencilSimple className="w-5 h-5" weight="bold" />,
            },
          ].map((card) => {
            const compact = checklist && card.count === 0;
            return (
              <Link
                key={card.href}
                href={card.href}
                className={`group rounded-3xl border motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-blue-300 ${compact ? "flex items-center gap-4 p-4" : "p-5 sm:p-6"} ${
                  card.color === "blue"
                    ? "border-blue-500/[0.12] bg-blue-500/[0.02] shadow-[0_0_40px_rgba(59,130,246,0.04)] hover:bg-blue-500/[0.04] hover:border-blue-400/20"
                    : card.color === "emerald"
                    ? "border-emerald-500/[0.12] bg-emerald-500/[0.02] shadow-[0_0_40px_rgba(16,185,129,0.04)] hover:bg-emerald-500/[0.04] hover:border-emerald-400/20"
                    : "border-amber-500/[0.12] bg-amber-500/[0.02] shadow-[0_0_40px_rgba(245,158,11,0.04)] hover:bg-amber-500/[0.04] hover:border-amber-400/20"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div
                    className={`inline-flex rounded-xl p-3 ${
                      card.color === "blue"
                        ? "bg-blue-500/10 text-blue-400"
                        : card.color === "emerald"
                        ? "bg-emerald-500/10 text-emerald-400"
                        : "bg-amber-500/10 text-amber-400"
                    }`}
                  >
                    {card.icon}
                  </div>
                  <span
                    className={`text-3xl font-bold tabular-nums ${
                      card.color === "blue"
                        ? "text-blue-300/80"
                        : card.color === "emerald"
                        ? "text-emerald-300/80"
                        : "text-amber-300/80"
                    }`}
                  >
                    {compact ? null : loading ? (
                      <span className="inline-block w-8 h-8 rounded bg-white/[0.06] animate-pulse" />
                    ) : (
                      card.count ?? "—"
                    )}
                  </span>
                </div>
                <div className={compact ? "" : "mt-5"}>
                  <h3 className="font-semibold text-white/90">{card.label}</h3>
                  <p className="text-sm text-white/60 mt-0.5">{card.desc}</p>
                </div>
                {compact ? (
                  <CaretRight aria-hidden="true" className="ml-auto size-4 shrink-0 text-white/60 group-hover:text-white" weight="bold" />
                ) : (
                  <div
                    className={`mt-5 pt-4 border-t border-white/5 flex items-center text-sm text-white/60 transition-colors ${
                      card.color === "blue"
                        ? "group-hover:text-blue-400/70"
                        : card.color === "emerald"
                        ? "group-hover:text-emerald-400/70"
                        : "group-hover:text-amber-400/70"
                    }`}
                  >
                    View all
                    <CaretRight className="w-4 h-4 ml-1 motion-safe:group-hover:translate-x-0.5 motion-safe:transition-transform" weight="bold" />
                  </div>
                )}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Floating help button */}
      <a
        href="/support"
        className="fixed bottom-6 right-6 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/60 shadow-lg backdrop-blur-sm transition-all hover:border-white/20 hover:bg-white/[0.12] hover:text-white/90"
        title="Help & Support"
        aria-label="Help and support"
      >
        <Question className="h-4 w-4" weight="bold" />
      </a>
    </main>
  );
}
