"use client";

import { useState } from "react";
import { FilmSlate } from "@phosphor-icons/react/dist/ssr";
import { supabase } from "@/app/login/supabaseClient";
import { thumbnailSize } from "@/components/PostList";

type ThumbnailPost = {
  thumbnail_path?: string | null;
  provider?: string | null;
  platform_post_id?: string | null;
  privacy_status?: string | null;
};

function getStoredThumbnailUrl(thumbnailPath: string) {
  const bucket = process.env.NEXT_PUBLIC_UPLOADS_BUCKET || process.env.NEXT_PUBLIC_STORAGE_BUCKET || "clips";
  const { data } = supabase.storage.from(bucket).getPublicUrl(thumbnailPath);
  return data?.publicUrl || null;
}

/** Use the finished YouTube cover first, with the saved frame as a fallback. */
export function PostThumbnail({ posts, className = thumbnailSize, showPrivate = false }: {
  posts: ThumbnailPost[];
  className?: string;
  showPrivate?: boolean;
}) {
  const path = posts.find((p) => p.thumbnail_path)?.thumbnail_path;
  const id = posts.find((p) => p.provider === "youtube" && p.platform_post_id)?.platform_post_id;
  const candidates = [
    ...(id ? [`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, `https://i.ytimg.com/vi/${id}/mqdefault.jpg`] : []),
    ...(path ? [getStoredThumbnailUrl(path)] : []),
  ];
  const privatePost = showPrivate && posts.some((p) => p.provider === "youtube" && p.privacy_status?.toLowerCase() === "private");
  return <ThumbnailImage key={`${id}:${path}`} candidates={candidates} className={className} privatePost={privatePost} />;
}

function ThumbnailImage({ candidates, className, privatePost }: {
  candidates: (string | null)[];
  className: string;
  privatePost: boolean;
}) {
  const [index, setIndex] = useState(0);
  const src = candidates[index];
  if (!src) {
    return (
      <div className={`${className} flex items-center justify-center bg-white/5`}>
        {privatePost ? <span className="text-xs text-white/65">Private</span> : <FilmSlate aria-hidden className="h-6 w-6 text-white/60" weight="duotone" />}
      </div>
    );
  }
  return (
    <img src={src} alt="" className={className} loading="lazy" decoding="async"
      onError={() => setIndex((i) => i + 1)} />
  );
}
