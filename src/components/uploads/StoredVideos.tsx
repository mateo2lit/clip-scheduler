"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Trash } from "@phosphor-icons/react/dist/ssr";
import { supabase } from "@/app/login/supabaseClient";
import { PostThumbnail } from "@/components/PostThumbnail";
import { Modal } from "@/components/Modal";
import { sendAction } from "@/lib/postActions";
import type { StoredVideo } from "@/lib/uploadList";

const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token ?? null;

const SHOWN_AT_FIRST = 5;

function details(video: StoredVideo): string {
  const added = video.created_at
    ? `Added ${new Date(video.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
    : null;
  const size = video.size ? (video.size >= 1e9 ? `${(video.size / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(video.size / 1e6))} MB`) : null;
  const failed = video.failed_posts > 0 ? `${video.failed_posts} failed ${video.failed_posts === 1 ? "post" : "posts"} used it` : null;
  return [added, size, failed].filter(Boolean).join(" · ");
}

export function useStoredVideos() {
  const [videos, setVideos] = useState<StoredVideo[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [asking, setAsking] = useState<StoredVideo | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [refusal, setRefusal] = useState<{ message: string; needsConfirm: boolean } | null>(null);
  const [deletedName, setDeletedName] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getToken();
        const res = await fetch("/api/uploads", { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || !json.ok || !Array.isArray(json.videos)) throw new Error(json.error);
        setVideos(json.videos);
        setLoadFailed(false);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  function reload() {
    setVideos(null);
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  }

  function ask(video: StoredVideo) {
    setRefusal(null);
    setDeletedName(null);
    setAsking(video);
  }

  async function remove(video: StoredVideo) {
    setDeleting(true);
    const result = await sendAction(getToken, `/api/uploads/${video.id}${refusal?.needsConfirm ? "?confirm=1" : ""}`, "DELETE");
    setDeleting(false);
    if (!result.ok) {
      setRefusal({ message: result.message, needsConfirm: result.needsConfirm === true });
      return;
    }
    setVideos((prev) => (prev ?? []).filter((v) => v.id !== video.id));
    setDeletedName(video.name);
    setAsking(null);
    // The button that opened the question is gone with its row.
    setTimeout(() => headingRef.current?.focus(), 0);
  }

  return {
    videos, loadFailed, showAll, deletedName, asking, deleting, refusal, headingRef,
    onReload: reload,
    onShowAll: () => setShowAll(true),
    onAsk: ask,
    onCancel: () => { if (!deleting) setAsking(null); },
    onDelete: remove,
  };
}

export function StoredVideosView({ videos, loadFailed, showAll, deletedName, asking, deleting, refusal, headingRef, onReload, onShowAll, onAsk, onCancel, onDelete }: {
  videos: StoredVideo[] | null;
  loadFailed: boolean;
  showAll: boolean;
  deletedName: string | null;
  asking: StoredVideo | null;
  deleting: boolean;
  /** Why the server kept the video. With needsConfirm it can still be deleted by saying so. */
  refusal: { message: string; needsConfirm: boolean } | null;
  headingRef?: React.Ref<HTMLHeadingElement>;
  onReload: () => void;
  onShowAll: () => void;
  onAsk: (video: StoredVideo) => void;
  onCancel: () => void;
  onDelete: (video: StoredVideo) => void;
}) {
  if (loadFailed && !videos) {
    return (
      <p role="alert" className="text-sm text-white/70">
        Couldn&apos;t load your uploaded videos.{" "}
        <button type="button" onClick={onReload} className="min-h-11 underline hover:text-white">Try again</button>
      </p>
    );
  }
  if (!videos) return <p role="status" className="text-sm text-white/65">Loading uploaded videos…</p>;
  if (!videos.length) {
    return deletedName ? (
      <p role="status" ref={headingRef} tabIndex={-1} className="break-all text-sm text-emerald-300">Deleted {deletedName}.</p>
    ) : null;
  }
  const shown = showAll ? videos : videos.slice(0, SHOWN_AT_FIRST);
  const refused = refusal && !refusal.needsConfirm;

  return (
    <section aria-labelledby="stored-videos-title">
      <h2 id="stored-videos-title" ref={headingRef} tabIndex={-1} className="text-lg font-semibold text-white sm:text-xl">Uploaded videos</h2>
      <p className="mt-2 text-[15px] leading-[22px] text-white/70 sm:text-base">These videos are saved. Choose one to start a post.</p>
      <p role="status" className="text-sm text-emerald-300">{deletedName && <span className="mt-2 block break-all">Deleted {deletedName}.</span>}</p>

      <ul className="mt-4 space-y-4">
        {shown.map((video) => (
          <li key={video.id} className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:grid-cols-[4rem_minmax(0,1fr)_auto] sm:p-6">
            <PostThumbnail posts={[video]} className="h-16 w-16 rounded-xl border border-white/10 object-cover" />
            <div className="min-w-0">
              <p className="line-clamp-2 font-medium [overflow-wrap:anywhere]" title={video.name}>{video.name}</p>
              <p className="mt-1 text-[13px] leading-5 text-white/65">{details(video)}</p>
              {!video.ready && (video.render_status === "failed"
                ? <p className="mt-1 text-sm text-red-300">We couldn&apos;t finish making this video.</p>
                : <p className="mt-1 text-sm text-blue-200">We&apos;re still making this video.</p>)}
            </div>
            <div className="col-span-full flex flex-wrap items-center gap-4 empty:hidden sm:col-span-1">
              {video.ready && (
                <Link
                  href={`/uploads?uploadId=${encodeURIComponent(video.id)}`}
                  aria-label={`Create post with ${video.name}`}
                  className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-white px-5 text-sm font-semibold text-black hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300 sm:flex-none"
                >
                  Create post
                </Link>
              )}
              {video.can_delete && (
                <button
                  type="button"
                  onClick={() => onAsk(video)}
                  aria-label={`Delete ${video.name}`}
                  className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium text-white/65 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300"
                >
                  <Trash className="h-3.5 w-3.5" weight="bold" />
                  Delete
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {videos.length > shown.length && (
        <button type="button" onClick={onShowAll} className="mt-3 min-h-11 text-sm text-white/70 underline hover:text-white">
          Show all {videos.length}
        </button>
      )}

      {asking && (
        <Modal labelledBy="delete-video-title" onClose={onCancel} className="max-w-md">
          <div className="rounded-2xl border border-white/10 bg-[#0e1118] p-6">
            <h2 id="delete-video-title" className="text-lg font-semibold text-white">{refused ? "This video wasn't deleted" : "Delete this video?"}</h2>
            <p className="mt-2 break-all text-sm font-medium text-white/90">{asking.name}</p>
            {!refused && <p className="mt-1 text-sm text-white/70">It will be deleted from Clip Dash for good. This can&apos;t be undone.</p>}
            <div role="alert">
              {refusal && <p className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">{refusal.message}</p>}
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button type="button" onClick={onCancel} disabled={deleting} className="min-h-[44px] rounded-full border border-white/15 bg-white/5 px-5 text-sm text-white/90 transition-colors hover:bg-white/10 disabled:opacity-60">
                {refused ? "Close" : "Keep it"}
              </button>
              {!refused && (
                <button type="button" onClick={() => onDelete(asking)} disabled={deleting} className="min-h-[44px] rounded-full bg-red-500 px-5 text-sm font-semibold text-white transition-colors hover:bg-red-400 disabled:opacity-60">
                  {deleting ? "Deleting..." : refusal ? "Delete anyway" : "Delete video"}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
