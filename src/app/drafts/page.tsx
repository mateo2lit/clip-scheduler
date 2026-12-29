"use client";

import { teamMe } from "@/lib/teamMe";
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { PencilSimple, Trash } from "@phosphor-icons/react/dist/ssr";
import { AppNav } from "@/components/AppNav";
import { PostsHeader, ProviderIcon, providerLabel } from "@/components/PostList";
import { PostThumbnail } from "@/components/PostThumbnail";
import { StoredVideosView, useStoredVideos } from "@/components/uploads/StoredVideos";
import { sendAction } from "@/lib/postActions";

type DraftPost = {
  id: string;
  title: string | null;
  description: string | null;
  provider: string | null;
  thumbnail_path: string | null;
  upload_id: string | null;
  created_at: string;
  group_id: string | null;
};

type DraftGroup = {
  groupId: string;
  title: string | null;
  description: string | null;
  created_at: string;
  posts: DraftPost[];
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

function getMonthLabel(iso: string) {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  } catch { return "Unknown"; }
}

function groupDrafts(drafts: DraftPost[]): DraftGroup[] {
  const groups = new Map<string, DraftPost[]>();

  for (const draft of drafts) {
    const key = draft.group_id || draft.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(draft);
  }

  return Array.from(groups.entries()).map(([groupId, groupPosts]) => ({
    groupId,
    title: groupPosts[0].title,
    description: groupPosts[0].description,
    created_at: groupPosts[0].created_at,
    posts: groupPosts,
  }));
}

export default function DraftsPage() {
  const stored = useStoredVideos();
  const [drafts, setDrafts] = useState<DraftPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [deleteError, setDeleteError] = useState<{ groupId: string; message: string } | null>(null);
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) {
        window.location.href = "/login";
        return;
      }


      const accessToken = auth.session.access_token;
      let teamId: string | null = null;
      try {
        const res = await teamMe({
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const json = await res.json();
        if (json.ok) teamId = json.teamId;
      } catch {}

      if (!teamId) {
        setLoadError(true);
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from("scheduled_posts")
        .select("id, title, description, provider, created_at, group_id, thumbnail_path, upload_id")
        .eq("team_id", teamId)
        .eq("status", "draft")
        .order("created_at", { ascending: false });

      if (error) setLoadError(true); // a failed load must not look like "No drafts"
      else setDrafts(data ?? []);
      setLoading(false);
    }

    load().catch(() => { setLoadError(true); setLoading(false); });
  }, [loadAttempt]);

  async function handleDelete(groupId: string) {
    setConfirmDelete(null);
    setDeleteError(null);
    setDeletingIds((prev) => new Set(prev).add(groupId));
    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token ?? null;
    const result = await sendAction(getToken, `/api/scheduled-posts?groupId=${encodeURIComponent(groupId)}`, "DELETE");
    if (result.ok) {
      setDrafts((prev) => prev.filter((d) => (d.group_id || d.id) !== groupId));
      stored.onReload(); // The draft's video may now be available.
    } else setDeleteError({ groupId, message: `Not deleted. ${result.message}` });
    setDeletingIds((prev) => {
      const next = new Set(prev);
      next.delete(groupId);
      return next;
    });
  }

  const groups = groupDrafts(drafts);
  const empty = !loading && !loadError && !groups.length && !stored.loadFailed && stored.videos?.length === 0;

  // Group by month
  const byMonth: { label: string; groups: DraftGroup[] }[] = [];
  for (const group of groups) {
    const label = getMonthLabel(group.created_at);
    const existing = byMonth.find((m) => m.label === label);
    if (existing) existing.groups.push(group);
    else byMonth.push({ label, groups: [group] });
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#050505] text-white">
      <AppNav />

      <div className="relative z-10 mx-auto max-w-5xl px-4 pb-20 pt-6 sm:px-6 sm:pt-10">
        <PostsHeader title="Drafts" />
        <div className="space-y-8">
          {loading ? (
            <p role="status" className="text-sm text-white/65">Loading drafts…</p>
          ) : loadError && groups.length === 0 ? (
            <div role="alert" className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 text-center sm:p-6">
              <p className="font-semibold text-white">Couldn&apos;t load your drafts</p>
              <p className="mt-1.5 max-w-xs text-sm text-white/60">Check your connection and try again.</p>
              <button
                type="button"
                onClick={() => { setLoading(true); setLoadError(false); setLoadAttempt((n) => n + 1); }}
                className="mt-4 min-h-11 rounded-full border border-white/15 px-5 text-sm font-medium hover:bg-white/10"
              >
                Try again
              </button>
            </div>
          ) : empty ? (
            <section className="rounded-3xl border border-white/10 bg-white/[0.03] px-5 py-10 text-center sm:px-6">
              <h2 className="text-lg font-semibold sm:text-xl">No drafts or uploaded videos yet</h2>
              <p className="mt-2 text-sm text-white/65">Start a new post and save it here to finish later.</p>
              <Link href="/uploads" className="mt-4 inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm font-medium hover:bg-white/10">
                Upload a video
              </Link>
            </section>
          ) : groups.length > 0 && (
            <div className="space-y-8">
              {byMonth.map(({ label, groups: monthGroups }) => (
                <div key={label}>
                  <h2 className="mb-4 text-lg font-semibold sm:text-xl">{label}</h2>
                  <div className="space-y-4">
                    {monthGroups.map((group) => (
                      <div
                        key={group.groupId}
                        className="flex items-start gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6"
                      >
                        {group.posts.some((post) => post.upload_id || post.thumbnail_path) && (
                          <PostThumbnail posts={group.posts} />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                            <div className="min-w-0 max-w-full">
                              <p className="truncate font-medium text-white/90">{group.title || "Untitled draft"}</p>
                              {group.description && (
                                <p className="mt-0.5 line-clamp-1 text-[13px] text-white/65">{group.description}</p>
                              )}
                            </div>
                            <div className="sm:shrink-0 sm:text-right">
                              <p className="text-[13px] text-white/65">{formatDate(group.created_at)}</p>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1.5">
                              {group.posts.map((draft) => (
                                <span
                                  key={draft.id}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[13px] text-white/80"
                                >
                                  <ProviderIcon provider={draft.provider} className="w-3 h-3" />
                                  {draft.provider ? providerLabel(draft.provider) : "No platform"}
                                </span>
                              ))}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {confirmDelete === group.groupId ? (
                                <>
                                  <button
                                    onClick={() => handleDelete(group.groupId)}
                                    disabled={deletingIds.has(group.groupId)}
                                    className="inline-flex min-h-11 items-center rounded-full border border-red-500/30 bg-red-500/10 px-4 text-sm font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-50"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    onClick={() => setConfirmDelete(null)}
                                    className="min-h-11 px-2 text-sm text-white/65 hover:text-white"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <Link
                                    href={`/uploads?draft=${encodeURIComponent(group.groupId)}`}
                                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 px-4 text-sm font-medium hover:bg-white/10"
                                  >
                                    <PencilSimple className="w-3 h-3" weight="bold" />
                                    Edit
                                  </Link>
                                  <button
                                    onClick={() => setConfirmDelete(group.groupId)}
                                    disabled={deletingIds.has(group.groupId)}
                                    className="inline-flex h-11 w-11 items-center justify-center rounded-full text-white/65 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
                                    title="Delete draft"
                                    aria-label={`Delete draft: ${group.title || "Untitled draft"}`}
                                  >
                                    <Trash className="h-3.5 w-3.5" weight="bold" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                          {deleteError?.groupId === group.groupId && (
                            <p role="alert" className="mt-2 break-words text-sm text-red-300">{deleteError.message}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <StoredVideosView {...stored} />
        </div>
      </div>
    </main>
  );
}
