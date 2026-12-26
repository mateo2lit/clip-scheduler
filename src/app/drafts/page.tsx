"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { CaretLeft, PencilSimple, Trash } from "@phosphor-icons/react/dist/ssr";
import { PlatformIcon } from "@/components/PlatformIcon";
import { LogoLink } from "@/components/LogoLink";
import { sendAction } from "@/lib/postActions";

type DraftPost = {
  id: string;
  title: string | null;
  description: string | null;
  provider: string | null;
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

function providerLabel(provider: string | null) {
  if (!provider) return "No platform";
  const labels: Record<string, string> = {
    youtube: "YouTube",
    tiktok: "TikTok",
    instagram: "Instagram",
    x: "X",
    facebook: "Facebook",
    linkedin: "LinkedIn",
    bluesky: "Bluesky",
    pinterest: "Pinterest",
  };
  return labels[provider.toLowerCase()] || provider;
}

function ProviderIcon({ provider, className = "w-3 h-3" }: { provider: string | null; className?: string }) {
  const p = provider?.toLowerCase();
  if (p === "youtube") return <svg className={`${className} text-red-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814ZM9.545 15.568V8.432L15.818 12l-6.273 3.568Z" /></svg>;
  if (p === "facebook") return <svg className={`${className} text-blue-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z" /></svg>;
  if (p === "instagram") return <svg className={`${className} text-pink-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069ZM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0Zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324ZM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881Z" /></svg>;
  if (p === "tiktok") return <svg className={`${className} text-white/70`} viewBox="0 0 24 24" fill="currentColor"><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07Z" /></svg>;
  if (p === "linkedin") return <svg className={`${className} text-blue-400`} viewBox="0 0 24 24" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286ZM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065Zm1.782 13.019H3.555V9h3.564v11.452ZM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003Z" /></svg>;
  if (p === "bluesky") return <svg className={`${className} text-sky-400`} viewBox="0 0 360 320" fill="currentColor"><path d="M180 142c-16.3-31.7-60.7-90.8-102-120C38 2 27.5-2 20 2 10 7.5 10 25.5 10 35V90c0 50 38 65 76 73-38 8-76 23-76 73v55c0 9.5 0 27.5 10 33 7.5 4 18 0 58-20 41.3-29.2 85.7-88.3 102-120zm0 0c16.3-31.7 60.7-90.8 102-120 40-20 50.5-24 58-20 10 5.5 10 23.5 10 33v55c0 50-38 65-76 73 38 8 76 23 76 73v55c0 9.5 0 27.5-10 33-7.5 4-18 0-58-20C240.7 230.8 196.3 171.7 180 142z"/></svg>;
  if (p === "x") return <PlatformIcon provider="x" className={`${className} text-white/80`} />;
  if (p === "pinterest") return <PlatformIcon provider="pinterest" className={`${className} text-red-500`} />;
  return <span className="text-[10px] text-white/40">{providerLabel(provider)}</span>;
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
  const [drafts, setDrafts] = useState<DraftPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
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

      setSessionEmail(auth.session.user.email ?? null);

      const accessToken = auth.session.access_token;
      let teamId: string | null = null;
      try {
        const res = await fetch("/api/team/me", {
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
        .select("id, title, description, provider, created_at, group_id")
        .eq("team_id", teamId)
        .eq("status", "draft")
        .order("created_at", { ascending: false });

      if (error) setLoadError(true); // a failed load must not look like "No drafts"
      else setDrafts(data ?? []);
      setLoading(false);
    }

    load();
  }, [loadAttempt]);

  async function handleDelete(groupId: string) {
    setConfirmDelete(null);
    setDeleteError(null);
    setDeletingIds((prev) => new Set(prev).add(groupId));
    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token ?? null;
    const result = await sendAction(getToken, `/api/scheduled-posts?groupId=${encodeURIComponent(groupId)}`, "DELETE");
    if (result.ok) setDrafts((prev) => prev.filter((d) => (d.group_id || d.id) !== groupId));
    else setDeleteError({ groupId, message: `Not deleted. ${result.message}` });
    setDeletingIds((prev) => {
      const next = new Set(prev);
      next.delete(groupId);
      return next;
    });
  }

  const groups = groupDrafts(drafts);
  const platformCount = new Set(groups.flatMap((g) => g.posts.map((p) => p.provider || "none"))).size;
  const withDescription = groups.filter((g) => !!g.description).length;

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
      <nav className="relative z-10 border-b border-white/5">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <LogoLink className="flex items-center" />
          <div className="flex items-center gap-3">
            <Link href="/settings" className="text-sm text-white/40 transition-colors hover:text-white/70">Settings</Link>
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-purple-500 text-[11px] font-semibold">
              {sessionEmail ? sessionEmail[0].toUpperCase() : "?"}
            </div>
          </div>
        </div>
      </nav>

      <div className="relative z-10 mx-auto max-w-5xl px-4 pb-20 pt-6 sm:px-6 sm:pt-10">
        <section className="mb-8 rounded-3xl border border-white/10 bg-white/[0.03] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.35)] backdrop-blur-xl sm:p-8">
          <div className="mb-5 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 font-medium text-amber-300">Drafts</span>
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 font-medium text-white/60">Workspace</span>
          </div>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-3">
              <Link href="/dashboard" aria-label="Back to dashboard" className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/40 transition-all hover:bg-white/10 hover:text-white/70">
                <CaretLeft className="h-4 w-4" weight="bold" />
              </Link>
              <div>
                <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">Saved Drafts</h1>
                <p className="mt-2 text-sm text-white/70 sm:text-base">
                  {loading ? "Loading drafts..." : `${groups.length} draft${groups.length === 1 ? "" : "s"} ready to finish and schedule.`}
                </p>
              </div>
            </div>
            <Link href="/upload" className="w-fit rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-white/90">
              New upload
            </Link>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-white/40">Drafts</p>
              <p className="mt-1 text-2xl font-semibold text-white">{loading ? "..." : groups.length}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-white/40">Platforms</p>
              <p className="mt-1 text-2xl font-semibold text-blue-300">{loading ? "..." : platformCount}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-white/40">With Description</p>
              <p className="mt-1 text-2xl font-semibold text-amber-300">{loading ? "..." : withDescription}</p>
            </div>
          </div>
        </section>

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
            <p className="font-semibold text-white">Couldn&apos;t load your drafts</p>
            <p className="mt-1.5 max-w-xs text-sm text-white/60">Check your connection and try again.</p>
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
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-400/20 bg-amber-400/[0.08]">
              <PencilSimple className="h-5 w-5 text-amber-400" weight="duotone" />
            </div>
            <p className="font-semibold text-white">No drafts</p>
            <p className="mt-1.5 max-w-xs text-sm text-white/40">Save a draft during scheduling to come back and finish later.</p>
            <Link href="/upload" className="mt-6 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white/80">
              Upload a video
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            {byMonth.map(({ label, groups: monthGroups }) => (
              <div key={label}>
                <div className="mb-3 flex items-center gap-3">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.15em] text-white/30">{label}</span>
                  <div className="h-px flex-1 bg-white/[0.06]" />
                  <span className="text-[11px] text-white/20">{monthGroups.length}</span>
                </div>
                <div className="space-y-2">
                  {monthGroups.map((group) => (
                    <div
                      key={group.groupId}
                      className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3 sm:gap-4 sm:p-4 transition-all hover:border-white/[0.12] hover:bg-white/[0.035]"
                    >
                      {/* Draft placeholder icon */}
                      <div className="h-[45px] w-[80px] sm:h-[72px] sm:w-[128px] shrink-0 rounded-xl border border-white/[0.08] bg-white/[0.03] flex items-center justify-center">
                        <PencilSimple className="w-5 h-5 text-amber-400/30" weight="duotone" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <div className="min-w-0 max-w-full">
                            <p className="truncate font-medium text-white/90">{group.title || "Untitled draft"}</p>
                            {group.description && (
                              <p className="mt-0.5 line-clamp-1 text-xs text-white/35">{group.description}</p>
                            )}
                          </div>
                          <div className="sm:shrink-0 sm:text-right">
                            <p className="text-xs text-white/50">{formatDate(group.created_at)}</p>
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1.5">
                            {group.posts.map((draft) => (
                              <span
                                key={draft.id}
                                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300"
                              >
                                <ProviderIcon provider={draft.provider} className="w-3 h-3" />
                                {providerLabel(draft.provider)}
                              </span>
                            ))}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {confirmDelete === group.groupId ? (
                              <>
                                <button
                                  onClick={() => handleDelete(group.groupId)}
                                  disabled={deletingIds.has(group.groupId)}
                                  className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 min-h-[40px] px-3.5 text-xs font-medium text-red-400 sm:min-h-0 sm:px-3 sm:py-1 sm:text-[11px] transition-all hover:bg-red-500/20 disabled:opacity-50"
                                >
                                  Confirm
                                </button>
                                <button
                                  onClick={() => setConfirmDelete(null)}
                                  className="min-h-[40px] px-2 text-xs text-white/60 transition-colors hover:text-white/80 sm:min-h-0 sm:px-0 sm:text-[11px]"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <Link
                                  href={`/uploads?draft=${encodeURIComponent(group.groupId)}`}
                                  className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 min-h-[40px] px-3.5 text-xs font-medium text-white/60 sm:min-h-0 sm:px-3 sm:py-1 sm:text-[11px] hover:bg-white/10 hover:text-white/80 transition-colors"
                                >
                                  <PencilSimple className="w-3 h-3" weight="bold" />
                                  Edit
                                </Link>
                                <button
                                  onClick={() => setConfirmDelete(group.groupId)}
                                  disabled={deletingIds.has(group.groupId)}
                                  className="inline-flex items-center justify-center rounded-full border border-white/10 bg-white/5 h-10 w-10 sm:h-auto sm:w-auto sm:p-1.5 text-white/50 transition-all hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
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
                          <p role="alert" className="mt-2 break-words text-xs text-red-300">{deleteError.message}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
