"use client";

import { teamMe } from "@/lib/teamMe";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { WAITING_FOR_CAPTIONS, CAPTIONS_FAILED } from "@/app/ai-clips/waitCopy";
import { YOUTUBE_UNCONFIRMED } from "@/lib/postingRules";
import { postStatusChanges } from "@/lib/postStatusChanges";
import { Clock, PencilSimple, Warning, CheckCircle, FilmSlate } from "@phosphor-icons/react/dist/ssr";
import { humanizePostError } from "@/lib/postErrorMessages";
import { PostsHeader, PostSectionHeading, ProviderIcon, providerLabel, thumbnailSize } from "@/components/PostList";
import { AppNav } from "@/components/AppNav";
import { WAITING_STATUSES } from "@/lib/postCounts";
import {
  WAITING_SECTION_LABEL,
  canApproveGroup,
  cancelConfirmText,
  computeGroupStatus,
  groupScheduledFor,
  overdueWaiting,
  ownAccountIdsFrom,
  type GroupStatus,
} from "@/lib/postGroupStatus";
import { describeFailures, mayBeLiveQuestion, retryPosts, runPerPost, sendAction } from "@/lib/postActions";
import { buildEditPatches, buildEditSections, textEditTookEffect, type EditSection } from "@/lib/scheduledEdit";
import { PAST_TIME_MESSAGE, isPastTime, toLocalInput } from "@/lib/calendarRange";
import { accountNamesWhenSeveral } from "@/lib/accountNames";
import { queueRefreshMs } from "@/lib/queuePolling";
import { RENDER_FAILED_MESSAGE, renderRetryTargets } from "@/lib/renderGate";

/** The current sign-in token. Asked for on every action, because one read at page load expires. */
async function getToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

type ScheduledPost = {
  id: string;
  title: string | null;
  description: string | null;
  provider: string | null;
  scheduled_for: string;
  status: string;
  created_at: string;
  last_error: string | null;
  group_id: string | null;
  thumbnail_path?: string | null;
  upload_id?: string | null;
  platform_account_id?: string | null;
};

type PostGroup = {
  groupId: string;
  title: string | null;
  description: string | null;
  scheduled_for: string;
  posts: ScheduledPost[];
  groupStatus: GroupStatus;
};

function formatDate(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

function formatTime(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function groupPosts(posts: ScheduledPost[]): PostGroup[] {
  const groups = new Map<string, ScheduledPost[]>();

  for (const post of posts) {
    const key = post.group_id || post.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(post);
  }

  return Array.from(groups.entries()).map(([groupId, groupPosts]) => ({
    groupId,
    title: groupPosts[0].title,
    description: groupPosts[0].description,
    scheduled_for: groupScheduledFor(groupPosts),
    posts: groupPosts,
    groupStatus: computeGroupStatus(groupPosts),
  }));
}

const unconfirmed = (group: PostGroup) => group.posts.some((p) =>
  p.status === "ig_processing" && p.provider === "youtube" && p.last_error === YOUTUBE_UNCONFIRMED
);

function getGroupStatusDisplay(group: PostGroup) {
  if (group.groupStatus === "pending_approval") {
    return { text: "Waiting for approval", color: "text-amber-400", pulse: false };
  }
  if (group.groupStatus === "failed") {
    return { text: "Failed", color: "text-red-400", pulse: false };
  }
  if (group.groupStatus === "partial_failure") {
    const failedPlatforms = group.posts.filter((p) => p.status === "failed").map((p) => providerLabel(p.provider));
    return { text: `Failed: ${failedPlatforms.join(", ")}`, color: "text-red-400", pulse: false };
  }
  if (group.groupStatus === "posting") {
    if (unconfirmed(group)) return { text: "YouTube unconfirmed", color: "text-amber-300", pulse: false };
    return { text: "Posting\u2026", color: "text-amber-400", pulse: true };
  }
  const diffMs = new Date(group.scheduled_for).getTime() - Date.now();
  if (diffMs < 0) {
    return { text: "Posting soon\u2026", color: "text-amber-400", pulse: false };
  }
  return { text: "Scheduled", color: "text-blue-300", pulse: false };
}

function PostingBar({ intensity = "strong" }: { intensity?: "strong" | "soft" }) {
  return (
    <div className={`h-[3px] w-full overflow-hidden rounded-b-2xl ${intensity === "strong" ? "bg-amber-500/10" : "bg-amber-500/[0.05]"}`}>
      <div
        className={`h-full w-1/2 rounded-full ${intensity === "strong" ? "bg-gradient-to-r from-transparent via-amber-400/90 to-transparent" : "bg-gradient-to-r from-transparent via-amber-400/40 to-transparent"}`}
        style={{ animation: "postingSlide 1.6s ease-in-out infinite" }}
      />
    </div>
  );
}

function getStoredThumbnailUrl(thumbnailPath: string | null | undefined) {
  if (!thumbnailPath) return null;
  const bucket = process.env.NEXT_PUBLIC_UPLOADS_BUCKET || process.env.NEXT_PUBLIC_STORAGE_BUCKET || "clips";
  const { data } = supabase.storage.from(bucket).getPublicUrl(thumbnailPath);
  return data?.publicUrl || null;
}

function getScheduledGroupLabel(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const nowDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((targetDay.getTime() - nowDay.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return "Earlier";
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  if (diffDays < 7) return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function ScheduledThumbnail({ group }: { group: PostGroup }) {
  const thumb = group.posts.map((p) => getStoredThumbnailUrl(p.thumbnail_path)).find(Boolean) || null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (thumb && thumb !== failedUrl) {
    return <img src={thumb} alt="" className={thumbnailSize} loading="lazy" decoding="async" onError={() => setFailedUrl(thumb)} />;
  }
  return (
    <div className={`${thumbnailSize} flex items-center justify-center bg-white/5`}>
      <FilmSlate className="h-6 w-6 text-white/45" />
    </div>
  );
}

export default function ScheduledPage() {
  const [posts, setPosts] = useState<ScheduledPost[]>([]);
  // upload_id → render_status, for AI Clips posts whose captions are still rendering
  const [renderStatuses, setRenderStatuses] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(true);
  // Ids of the accounts the signed-in user connected in this team: only they approve those posts.
  const [ownAccountIds, setOwnAccountIds] = useState<string[] | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [canceling, setCanceling] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  // One set of text boxes when every platform has the same text, one per platform when not.
  const [editSections, setEditSections] = useState<EditSection[]>([]);
  const [editTime, setEditTime] = useState({ value: "", initial: "" });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editLoading, setEditLoading] = useState<string | null>(null);
  const [accountNames, setAccountNames] = useState<Map<string, string>>(new Map());
  const [loadError, setLoadError] = useState(false);

  const teamIdRef = useRef<string | null>(null);
  const knownStatusRef = useRef<Map<string, string>>(new Map());
  // Posts removed on this page. A refresh that started before the delete can still return
  // them, and they must not then be reported as failed or published.
  const removedHereRef = useRef<Set<string>>(new Set());
  // Bumped by every refresh and every local change; a refresh that finishes after a newer
  // one (or after a remove/retry) carries stale rows and is dropped.
  const fetchGenRef = useRef(0);
  const initializedRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function showToast(msg: string, type: "success" | "error" = "success") {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, type });
    toastTimerRef.current = setTimeout(() => setToast(null), type === "error" ? 10000 : 5000);
  }

  // What is on screen now, for the timer that decides when to refresh
  const lastFetchRef = useRef(0);
  const liveRef = useRef<{ posts: ScheduledPost[]; rendering: boolean }>({ posts: [], rendering: false });
  liveRef.current = { posts, rendering: loadError || Object.values(renderStatuses).includes("rendering") };

  async function fetchPosts() {
    if (!teamIdRef.current) return;
    const gen = ++fetchGenRef.current;
    lastFetchRef.current = Date.now();
    const { data, error } = await supabase
      .from("scheduled_posts")
      .select("id, title, description, provider, scheduled_for, status, created_at, last_error, group_id, thumbnail_path, upload_id, platform_account_id")
      .eq("team_id", teamIdRef.current)
      .in("status", ["scheduled", "pending_approval", "posting", "ig_processing", "failed"])
      .order("scheduled_for", { ascending: true });

    if (gen !== fetchGenRef.current) return; // stale: something newer happened meanwhile
    setLoadError(!!error);
    if (error) return; // keep the last good list; the next refresh tries again
    const newPosts = (data ?? []).filter((p) => !removedHereRef.current.has(p.id));

    // AI Clips posts can be scheduled before their captioned video finishes rendering
    const renderUploadIds = Array.from(new Set(
      newPosts.filter((p: any) => p.status === "scheduled" && p.upload_id).map((p: any) => p.upload_id as string)
    ));
    if (renderUploadIds.length > 0) {
      try {
        const { data: sess } = await supabase.auth.getSession();
        const r = await fetch(`/api/uploads/render-status?ids=${renderUploadIds.join(",")}`, {
          headers: { Authorization: `Bearer ${sess.session?.access_token}` },
        });
        const j = await r.json();
        if (gen === fetchGenRef.current) setRenderStatuses(j?.ok ? j.statuses : {});
      } catch {
        // Non-fatal: the label just doesn't show
      }
    } else {
      setRenderStatuses({});
    }
    if (gen !== fetchGenRef.current) return;
    const newStatusMap = new Map(newPosts.map((p) => [p.id, p.status]));

    if (initializedRef.current) {
      const { newlyFailed, vanished } = postStatusChanges(knownStatusRef.current, newStatusMap, removedHereRef.current);

      if (newlyFailed.length > 0) {
        showToast(
          `${newlyFailed.length} post${newlyFailed.length > 1 ? "s" : ""} failed to publish`,
          "error"
        );
      } else if (vanished.length > 0) {
        // A post leaving the list may have been published, deleted elsewhere or made a
        // draft, so only ones the database shows as posted are announced.
        const { data: posted } = await supabase
          .from("scheduled_posts")
          .select("id")
          .in("id", vanished)
          .eq("status", "posted");
        const publishedCount = posted?.length ?? 0;
        if (publishedCount > 0 && gen === fetchGenRef.current) {
          showToast(
            `${publishedCount} post${publishedCount > 1 ? "s" : ""} published`,
            "success"
          );
        }
      }
    }

    if (gen !== fetchGenRef.current) return;
    initializedRef.current = true;
    knownStatusRef.current = newStatusMap;
    setPosts(newPosts);
  }

  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let pollInterval: ReturnType<typeof setInterval> | null = null;

    async function init() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) {
        window.location.href = "/login";
        return;
      }

      const headers = { Authorization: `Bearer ${auth.session.access_token}` };
      try {
        const res = await teamMe({ headers });
        const json = await res.json();
        if (json.ok) teamIdRef.current = json.teamId;
      } catch {}
      if (cancelled) return;

      if (!teamIdRef.current) {
        setLoadError(true);
        setLoading(false);
        return;
      }

      // Account names are extra detail: the list works without them. The server also marks the
      // accounts this user connected; until then the approve button stays hidden.
      fetch("/api/platform-accounts", { headers })
        .then((res) => res.json())
        .then((json) => {
          if (cancelled) return;
          if (json?.ok) setAccountNames(accountNamesWhenSeveral(json.data ?? []));
          setOwnAccountIds(ownAccountIdsFrom(json));
        })
        .catch(() => {});

      await fetchPosts();
      if (!cancelled) {
        setLoading(false);
        pollInterval = setInterval(() => {
          if (cancelled || document.visibilityState !== "visible") return;
          const { posts, rendering } = liveRef.current;
          if (Date.now() - lastFetchRef.current >= queueRefreshMs(posts, rendering, Date.now()) - 500) fetchPosts();
        }, 5000);
      }
    }

    init();

    return () => {
      cancelled = true;
      if (pollInterval) clearInterval(pollInterval);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [loadAttempt]);

  const groups = groupPosts(posts);

  const nameOf = (id: string) => providerLabel(posts.find((p) => p.id === id)?.provider ?? null);

  async function retryRenders(groupId: string, targets: Map<string, string>) {
    setRetrying(groupId);
    fetchGenRef.current++;
    try {
      const errors = new Set<string>();
      for (const [uploadId, postId] of targets) {
        const result = await sendAction(getToken, `/api/scheduled-posts/${postId}/retry`, "PATCH", { retry_render: uploadId });
        if (!result.ok) errors.add(result.message);
      }
      await fetchPosts();
      if (errors.size) showToast([...errors].join(" "), "error");
      else showToast("Render retry accepted. Posts will wait for the video.");
    } finally {
      setRetrying(null);
    }
  }

  async function handleRetry(groupId: string, postIds: string[]) {
    setRetrying(groupId);
    fetchGenRef.current++;
    const { done, failed, statusOf } = await retryPosts(getToken, postIds, (id) => confirm(mayBeLiveQuestion(nameOf(id))));

    fetchGenRef.current++;
    for (const id of done) knownStatusRef.current.set(id, statusOf(id));
    setPosts((prev) =>
      prev.map((p) => (done.includes(p.id) ? { ...p, status: statusOf(p.id), last_error: null } : p))
    );
    if (failed.length > 0) showToast(`Not retried. ${describeFailures(failed, nameOf)}`, "error");
    setRetrying(null);
  }

  /** Cancels waiting posts or removes failed ones. The server refuses once publishing has started. */
  async function removePosts(groupId: string, toRemove: ScheduledPost[], question: string) {
    if (!confirm(question)) return;
    setCanceling(groupId);
    fetchGenRef.current++;
    const { done, failed } = await runPerPost(toRemove.map((p) => p.id), (id) =>
      sendAction(getToken, `/api/scheduled-posts/${id}`, "DELETE")
    );

    fetchGenRef.current++;
    for (const id of done) {
      removedHereRef.current.add(id);
      knownStatusRef.current.delete(id);
    }
    const failureText = describeFailures(failed, nameOf);
    setPosts((prev) => prev.filter((p) => !done.includes(p.id)));
    if (failed.length > 0) showToast(`Still in your queue. ${failureText}`, "error");
    setCanceling(null);
  }

  async function handleStartEdit(group: PostGroup) {
    setEditLoading(group.groupId);
    const ids = group.posts.filter((p) => p.status === "scheduled").map((p) => p.id);
    // Every column, because each platform's own text lives in its settings and text posts keep
    // theirs separately. "*" also works where a newer column does not exist yet.
    const { data, error } = await supabase.from("scheduled_posts").select("*").in("id", ids);
    setEditLoading(null);
    if (error || !data || data.length === 0) {
      showToast("Couldn't open this post for editing. Please try again.", "error");
      return;
    }
    const order = new Map(ids.map((id, i) => [id, i]));
    data.sort((a: any, b: any) => order.get(a.id)! - order.get(b.id)!);
    setEditSections(buildEditSections(data));
    const local = toLocalInput(group.scheduled_for);
    setEditTime({ value: local, initial: local });
    setEditError(null);
    setEditingGroupId(group.groupId);
  }

  function changeSection(index: number, change: Partial<EditSection>) {
    setEditSections((prev) => prev.map((s, i) => (i === index ? { ...s, ...change } : s)));
  }

  async function handleSaveEdit() {
    setEditError(null);
    let newTimeIso: string | null = null;
    if (editTime.value !== editTime.initial) {
      const date = new Date(editTime.value);
      if (Number.isNaN(date.getTime())) { setEditError("Pick a date and time."); return; }
      if (isPastTime(date)) { setEditError(PAST_TIME_MESSAGE); return; }
      newTimeIso = date.toISOString();
    }
    const patches = new Map(buildEditPatches(editSections, newTimeIso).map(({ id, patch }) => [id, patch]));
    if (patches.size === 0) {
      setEditingGroupId(null);
      return;
    }

    setEditSaving(true);
    const keptOldText: string[] = [];
    const { done, failed } = await runPerPost(Array.from(patches.keys()), async (id) => {
      const patch = patches.get(id)!;
      const result = await sendAction(getToken, `/api/scheduled-posts/${id}`, "PATCH", patch);
      if (result.ok && !textEditTookEffect(patch, result.body?.post)) keptOldText.push(id);
      return result;
    });
    await fetchPosts();
    setEditSaving(false);

    const problems: string[] = [];
    if (failed.length > 0) problems.push(`Not saved. ${describeFailures(failed, nameOf)}`);
    if (keptOldText.length > 0) {
      const names = Array.from(new Set(keptOldText.map(nameOf))).join(", ");
      problems.push(`${names} will still use the old text. To change it there, cancel that post and schedule it again.`);
    }
    if (problems.length > 0) {
      if (done.length > keptOldText.length) problems.push("Changes for the other platforms were saved.");
      setEditError(problems.join(" "));
      return;
    }
    setEditingGroupId(null);
    showToast("Post updated", "success");
  }

  const [filter, setFilter] = useState<"all" | "queued" | "review">("all");
  // A partial failure can still have destinations waiting to publish.
  const queued = groups.filter((group) => group.posts.some((post) => WAITING_STATUSES.includes(post.status)));
  // Everything a person has to act on: failed posts, failed captions, and posts waiting for approval.
  const review = groups.filter((group) => group.posts.some((post) =>
    post.status === "failed" || post.status === "pending_approval" ||
    (post.status === "scheduled" && post.upload_id && renderStatuses[post.upload_id] === "failed")
  ));
  const filters = [
    { key: "all", label: "All", count: groups.length },
    { key: "queued", label: "Queued", count: queued.length },
    { key: "review", label: "Review", count: review.length },
  ] as const;
  const visibleGroups = filter === "review" ? review : filter === "queued" ? queued : groups;
  const platformCount = new Set(groups.flatMap((g) => g.posts.map((p) => p.provider || "unknown"))).size;

  // Group by date label
  const byDate: { label: string; groups: PostGroup[] }[] = [];
  for (const group of visibleGroups) {
    // A group waiting for approval goes out only once approved, so a passed time is not "Earlier".
    const label = overdueWaiting(group.groupStatus, group.scheduled_for, Date.now()) ? WAITING_SECTION_LABEL : getScheduledGroupLabel(group.scheduled_for);
    const existing = byDate.find((d) => d.label === label);
    if (existing) existing.groups.push(group);
    else byDate.push({ label, groups: [group] });
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#050505] text-white">
      <AppNav />

      <div className="relative z-10 mx-auto max-w-5xl px-4 pb-20 pt-5 sm:px-6 sm:pt-8">
        <PostsHeader title="Scheduled">
          {loading ? "Loading queue…" : groups.length > 0 && (
            <>
              <div role="group" aria-label="Filter queue" className="flex items-center gap-1">
                {filters.map(({ key, label, count }) => (
                  <button key={key} type="button" aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={`flex min-h-11 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors sm:gap-2 sm:px-4 sm:text-sm ${
                      filter === key ? "border-blue-400/40 bg-blue-400/15 text-blue-200" : "border-transparent hover:bg-white/5 hover:text-white"
                    }`}>
                    {label}
                    <span className={key === "review" && count ? "text-amber-300" : "tabular-nums"}>{count}</span>
                  </button>
                ))}
              </div>
              <span className="ml-auto hidden sm:inline">{platformCount} platform{platformCount === 1 ? "" : "s"}</span>
            </>
          )}
        </PostsHeader>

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
                    <div className="h-6 w-16 animate-pulse rounded-full bg-white/[0.04]" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : loadError && groups.length === 0 ? (
          <div role="alert" className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.02] px-6 py-20 text-center">
            <p className="font-semibold text-white">Couldn&apos;t load your queue</p>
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
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-400/20 bg-blue-400/[0.08]">
              <Clock className="h-5 w-5 text-blue-400" weight="duotone" />
            </div>
            <p className="font-semibold text-white">No scheduled posts</p>
            <p className="mt-1.5 max-w-xs text-sm text-white/60">Upload a video and choose a publish time to populate your queue.</p>
            <Link href="/upload" className="mt-6 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white/80">
              Upload your first video
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            {loadError && (
              <p role="status" className="rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-4 py-2.5 text-xs text-amber-200">
                Couldn&apos;t refresh your queue. Trying again. What you see may be out of date.
              </p>
            )}
            {visibleGroups.length === 0 && (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 text-center text-sm text-white/75">
                <p role="status">{filter === "review" ? "No posts need review." : "No posts are waiting to publish."}</p>
                <button className="min-h-11 text-blue-300" onClick={() => setFilter("all")}>Show all posts</button>
              </div>
            )}
            {byDate.map(({ label, groups: dateGroups }) => (
              <div key={label}>
                <PostSectionHeading label={label} count={dateGroups.length} />
                <div className="divide-y divide-white/[0.08] overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]">
                  {dateGroups.map((group) => {
                    const statusInfo = getGroupStatusDisplay(group);
                    const failedPosts = group.posts.filter((p) => p.status === "failed");
                    const waitingPosts = group.posts.filter((p) => p.status === "scheduled");
                    // Neither has started going out, so both can still be cancelled.
                    const cancellablePosts = group.posts.filter((p) => p.status === "scheduled" || p.status === "pending_approval");
                    const renders = renderRetryTargets(group.posts, renderStatuses);
                    const failedPostIds = failedPosts.filter(p => !p.upload_id || p.last_error !== RENDER_FAILED_MESSAGE).map(p => p.id);
                    const hasFailed = failedPosts.length > 0;
                    const isEditing = editingGroupId === group.groupId;
                    const isFailed = group.groupStatus === "failed" || group.groupStatus === "partial_failure";
                    const isPosting = group.groupStatus === "posting";
                    const isPostingSoon = group.groupStatus === "scheduled" && new Date(group.scheduled_for) < new Date();

                    return (
                      <div
                        key={group.groupId}
                        className={isFailed ? "bg-red-500/[0.045]" : isPosting || isPostingSoon ? "bg-amber-500/[0.035]" : "hover:bg-white/[0.015]"}
                      >
                        {isEditing && (
                          <div className="border-b border-white/[0.06] p-3 sm:p-4">
                            <div className="rounded-xl border border-blue-500/20 bg-blue-500/[0.04] p-4 space-y-4">
                              <p className="text-xs font-medium uppercase tracking-wider text-blue-300">Edit Post</p>
                              {editSections.length > 1 && (
                                <p className="text-xs text-white/60">The text differs between platforms, so each one is edited on its own.</p>
                              )}
                              {editSections.map((section, i) => {
                                const fieldId = `edit-${section.ids[0]}`;
                                const suffix = editSections.length > 1 ? ` for ${section.providers.map(providerLabel).join(", ")}` : "";
                                return (
                                  <div key={section.ids[0]} className={`space-y-3 ${editSections.length > 1 ? "rounded-xl border border-white/[0.08] p-3" : ""}`}>
                                    {editSections.length > 1 && (
                                      <p className="flex items-center gap-1.5 text-xs font-medium text-white/80">
                                        <ProviderIcon provider={section.providers[0]} className="w-3 h-3" />
                                        {providerLabel(section.providers[0])}
                                        {section.ids.length > 1 && <span className="text-white/60">({section.ids.length} accounts)</span>}
                                      </p>
                                    )}
                                    {section.title !== null && (
                                      <div>
                                        <label htmlFor={`${fieldId}-title`} className="block text-xs text-white/60 mb-1">Title</label>
                                        <input
                                          id={`${fieldId}-title`}
                                          aria-label={`Title${suffix}`}
                                          type="text"
                                          value={section.title}
                                          onChange={(e) => changeSection(i, { title: e.target.value })}
                                          className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white placeholder:text-white/50 focus:border-blue-500/40 focus:outline-none"
                                          placeholder="Post title"
                                        />
                                      </div>
                                    )}
                                    <div>
                                      <label htmlFor={`${fieldId}-text`} className="block text-xs text-white/60 mb-1">{section.title === null ? "Text" : "Description"}</label>
                                      <textarea
                                        id={`${fieldId}-text`}
                                        aria-label={`${section.title === null ? "Text" : "Description"}${suffix}`}
                                        value={section.description}
                                        onChange={(e) => changeSection(i, { description: e.target.value })}
                                        rows={3}
                                        className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white placeholder:text-white/50 focus:border-blue-500/40 focus:outline-none resize-y"
                                        placeholder={section.title === null ? "Post text" : "Post description"}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                              <div>
                                <label htmlFor={`edit-time-${group.groupId}`} className="block text-xs text-white/60 mb-1">Schedule Time</label>
                                <input
                                  id={`edit-time-${group.groupId}`}
                                  type="datetime-local"
                                  value={editTime.value}
                                  onChange={(e) => setEditTime((t) => ({ ...t, value: e.target.value }))}
                                  className="max-w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white focus:border-blue-500/40 focus:outline-none [color-scheme:dark]"
                                />
                              </div>
                              {editError && (
                                <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300 break-words">{editError}</p>
                              )}
                              <div className="flex gap-2 pt-1">
                                <button
                                  onClick={handleSaveEdit}
                                  disabled={editSaving}
                                  className="rounded-full bg-white px-5 py-2.5 text-xs font-semibold text-black hover:bg-white/90 disabled:opacity-50 transition-colors sm:px-4 sm:py-1.5"
                                >
                                  {editSaving ? "Saving..." : "Save"}
                                </button>
                                <button
                                  onClick={() => setEditingGroupId(null)}
                                  disabled={editSaving}
                                  className="rounded-full border border-white/10 bg-white/5 px-5 py-2.5 text-xs text-white/60 hover:bg-white/10 transition-colors sm:px-4 sm:py-1.5"
                                >
                                  Close
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {(isPosting || isPostingSoon) && (
                          <div className={`flex flex-wrap items-center gap-2.5 border-b px-4 py-2.5 ${isPosting ? "border-amber-500/15 bg-amber-500/[0.05]" : "border-amber-500/08 bg-amber-500/[0.025]"}`}>
                            <div className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${isPosting ? "bg-amber-400/20" : "bg-amber-400/10"}`}>
                              <svg className={`h-3 w-3 text-amber-400 ${isPosting ? "animate-spin" : "animate-pulse"}`} fill="none" viewBox="0 0 24 24">
                                {isPosting
                                  ? <><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></>
                                  : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} stroke="currentColor" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                                }
                              </svg>
                            </div>
                            <span className={`text-xs font-medium ${isPosting ? "text-amber-300" : "text-amber-300/80"}`}>
                              {unconfirmed(group) ? YOUTUBE_UNCONFIRMED : isPosting ? "Uploading to platforms…" : "Preparing to publish…"}
                            </span>
                            {isPosting && (
                              <div className="ml-auto flex flex-wrap gap-1">
                                {group.posts.filter((p) => p.status === "posting" || p.status === "ig_processing").map((p) => (
                                  <span key={p.id} className="flex items-center gap-1 rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">
                                    <ProviderIcon provider={p.provider} className="w-2.5 h-2.5" />
                                    {providerLabel(p.provider)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 p-3 sm:gap-x-5 sm:p-5">
                          <div className="sm:row-span-2"><ScheduledThumbnail group={group} /></div>

                          <div className="contents">
                            <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                              <div className="min-w-0 max-w-full">
                                <p className="line-clamp-2 break-words text-sm font-semibold text-white sm:text-base">{group.title || "Untitled"}</p>
                                {group.description && (
                                  <p className="mt-1 line-clamp-1 break-all text-xs text-white/60 sm:text-sm">{group.description}</p>
                                )}
                              </div>
                              <div className="min-w-0 sm:max-w-[45%] sm:shrink-0 sm:text-right">
                                <p className={`inline-flex items-center gap-1 text-xs font-medium ${statusInfo.color} ${statusInfo.pulse ? "animate-pulse" : ""}`}>
                                  {isFailed ? <Warning className="h-4 w-4 shrink-0" /> : <Clock className="h-4 w-4 shrink-0" />}{statusInfo.text}
                                </p>
                                <p className="mt-0.5 text-xs text-white/75">
                                  {formatTime(group.scheduled_for)} · {formatDate(group.scheduled_for)}
                                </p>
                              </div>
                            </div>

                            {hasFailed && group.posts.find((p) => p.last_error) && (() => {
                              const failedWithError = group.posts.filter(
                                (p) => p.status === "failed" && p.last_error
                              );
                              const friendly = failedWithError
                                .map((p) => `${providerLabel(p.provider)}: ${p.last_error === RENDER_FAILED_MESSAGE && p.upload_id
                                  ? "Video render failed. Retry the render to keep this post." : humanizePostError(p.provider, p.last_error)}`)
                                .join(" • ");
                              const rawDetails = failedWithError
                                .map((p) => `${providerLabel(p.provider)}: ${p.last_error}`)
                                .join("\n\n");
                              return (
                                <p
                                  className="col-span-full break-words text-sm text-red-300 sm:col-start-2"
                                  title={rawDetails}
                                >
                                  {friendly}
                                </p>
                              );
                            })()}

                            <div className="col-span-full flex flex-wrap items-center justify-between gap-2 sm:col-start-2">
                              <div className="flex flex-wrap gap-1.5">
                                {group.posts.map((post) => {
                                  const account = post.platform_account_id ? accountNames.get(post.platform_account_id) : undefined;
                                  return (
                                  <span
                                    key={post.id}
                                    className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium ${
                                      post.status === "failed"
                                        ? "border-red-500/30 bg-red-500/10 text-red-300"
                                        : post.status === "posting" || post.status === "ig_processing"
                                        ? "border-amber-500/30 bg-amber-500/10 text-amber-300 animate-pulse"
                                        : post.status === "pending_approval"
                                        ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                        : "border-transparent bg-white/[0.06] text-white/80"
                                    }`}
                                    title={`${providerLabel(post.provider)}${account ? ` (${account})` : ""}: ${post.status === "pending_approval" ? "needs approval" : post.status}${post.last_error ? ` — ${humanizePostError(post.provider, post.last_error)}` : ""}`}
                                  >
                                    <ProviderIcon provider={post.provider} />
                                    {providerLabel(post.provider)}
                                    {account && <span className="max-w-[120px] truncate font-normal text-white/60">{account}</span>}
                                    {post.status === "pending_approval" && <span>· Needs approval</span>}
                                    {post.status === "scheduled" && post.upload_id && renderStatuses[post.upload_id] === "rendering" && (
                                      <span className="text-violet-300" title={WAITING_FOR_CAPTIONS.why}>· {WAITING_FOR_CAPTIONS.label}</span>
                                    )}
                                    {post.status === "scheduled" && post.upload_id && renderStatuses[post.upload_id] === "failed" && (
                                      // Warn before the post's time, while there's still time to Retry
                                      <span className="text-red-300" title={CAPTIONS_FAILED.why}>· {CAPTIONS_FAILED.label}</span>
                                    )}
                                  </span>
                                  );
                                })}
                              </div>

                              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                                {waitingPosts.length > 0 && !isPosting && !isEditing && (
                                  <button
                                    onClick={() => handleStartEdit(group)}
                                    disabled={editSaving || editLoading !== null}
                                    title="Edit post"
                                    className="inline-flex min-h-11 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3.5 text-xs font-medium text-white/60 hover:bg-white/10 hover:text-white/80 transition-colors disabled:opacity-50 sm:min-h-9 sm:px-3"
                                  >
                                    <PencilSimple className="w-3 h-3" weight="bold" />
                                    {editLoading === group.groupId ? "Opening..." : "Edit"}
                                  </button>
                                )}
                                {group.groupStatus === "pending_approval" && canApproveGroup(group.posts, ownAccountIds) && (
                                  // Changed and approved on the approval page, by the person who connected the accounts; no Edit here.
                                  <Link
                                    href={`/approve/${group.groupId}`}
                                    className="inline-flex min-h-11 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-3.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/20 sm:min-h-9 sm:px-3"
                                  >
                                    Review and approve
                                  </Link>
                                )}
                                {renders.size > 0 && (
                                  <button
                                    onClick={() => retryRenders(group.groupId, renders)}
                                    disabled={retrying !== null || canceling === group.groupId}
                                    className="inline-flex min-h-11 items-center gap-1 rounded-full border border-violet-300/30 bg-violet-400/10 px-3.5 text-xs font-medium text-violet-100 hover:bg-violet-400/20 disabled:opacity-50 sm:min-h-9 sm:px-3"
                                  >
                                    {retrying === group.groupId ? "Retrying…" : renders.size === 1 ? "Retry render" : `Retry ${renders.size} renders`}
                                  </button>
                                )}
                                {failedPostIds.length > 0 && (
                                  <button
                                    onClick={() => handleRetry(group.groupId, failedPostIds)}
                                    disabled={retrying !== null}
                                    className="inline-flex min-h-11 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3.5 text-xs font-medium text-white/60 hover:bg-white/10 hover:text-white transition-colors disabled:opacity-50 sm:min-h-9 sm:px-3"
                                  >
                                    {retrying === group.groupId ? "Retrying..." : renders.size ? "Retry other posts" : "Retry"}
                                  </button>
                                )}
                                {/* A platform that is already publishing cannot be cancelled, so it gets no button. */}
                                {cancellablePosts.length > 0 && (
                                  <button
                                    onClick={() => removePosts(group.groupId, cancellablePosts, cancelConfirmText(cancellablePosts.map((p) => p.status)))}
                                    disabled={canceling === group.groupId}
                                    className="inline-flex min-h-11 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3.5 text-xs font-medium text-white/60 transition-colors hover:border-red-500/20 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50 sm:min-h-9 sm:px-3"
                                  >
                                    {canceling === group.groupId ? "Canceling..." : cancellablePosts.length < group.posts.length ? "Cancel waiting" : "Cancel"}
                                  </button>
                                )}
                                {hasFailed && (
                                  <button
                                    onClick={() => removePosts(group.groupId, failedPosts, `Remove ${failedPosts.length > 1 ? "these failed posts" : "this failed post"} from your queue?`)}
                                    disabled={canceling === group.groupId}
                                    className="inline-flex min-h-11 items-center gap-1 rounded-full border border-red-500/20 bg-red-500/10 px-3.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-50 sm:min-h-9 sm:px-3"
                                  >
                                    {canceling === group.groupId ? "Removing..." : failedPosts.length < group.posts.length ? "Remove failed" : "Remove"}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                        {(isPosting || isPostingSoon) && (
                          <PostingBar intensity={isPosting ? "strong" : "soft"} />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Always on the page, so screen readers announce what appears in it */}
      <div role="status" className="fixed bottom-6 left-4 right-4 z-50 flex justify-end sm:left-auto sm:right-6 sm:max-w-md">
        {toast && (
          <div
            className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm shadow-xl backdrop-blur-xl transition-all ${
              toast.type === "error"
                ? "border-red-500/30 bg-red-500/10 text-red-300"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            }`}
          >
            {toast.type === "error" ? (
              <Warning className="h-4 w-4 shrink-0" weight="duotone" />
            ) : (
              <CheckCircle className="h-4 w-4 shrink-0" weight="duotone" />
            )}
            <span className="min-w-0 break-words">{toast.msg}</span>
          </div>
        )}
      </div>
    </main>
  );
}
