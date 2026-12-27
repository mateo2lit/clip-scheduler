// src/components/ai-clips/ClipCard.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { SubtitleStyle, type ConvertMode } from "@/app/ai-clips/types";
import { LiveCaption, SubtitlePreview, TitlePreview } from "@/components/ai-clips/SubtitlePreview";
import { captionY, clipTitle, prepareWords } from "@/lib/captionStyle";
import { renderLabel, renderBarPct, RENDER_WHY } from "@/app/ai-clips/waitCopy";
import { Play, Pause, Calendar, DownloadSimple, Prohibit, ArrowsOut } from "@phosphor-icons/react/dist/ssr";

// The clip playing now, so starting one stops the other instead of both sounding at once.
let playingVideo: HTMLVideoElement | null = null;

// ── Helpers ───────────────────────────────────────────────────────────────────

// Real stages reported by ai-clip-burn.yml (ai_clip_burn_jobs.progress_stage), in order.
const RENDER_STAGES = ["starting", "preparing", "rendering", "uploading"] as const;


// ── TitleOverlay ──────────────────────────────────────────────────────────────

function TitleOverlay({
  style,
  fallbackText,
  cardRef,
  onDragEnd,
  width,
  height,
}: {
  style: SubtitleStyle;
  fallbackText: string;
  cardRef: React.RefObject<HTMLDivElement | null>;
  onDragEnd?: (y: number) => void;
  width: number;
  height: number;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [localY, setLocalY] = useState<number | null>(null);

  const title = clipTitle(style, fallbackText);
  if (!title) return null;

  const getY = (clientY: number) => {
    if (!cardRef.current) return style.titleCustomY ?? 0.5;
    const rect = cardRef.current.getBoundingClientRect();
    return Math.max(0.01, Math.min(0.98, (clientY - rect.top) / rect.height));
  };

  function handlePointerDown(e: React.PointerEvent) {
    if (!onDragEnd) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setIsDragging(true);
  }
  function handlePointerMove(e: React.PointerEvent) {
    if (!isDragging) return;
    setLocalY(getY(e.clientY));
  }
  function handlePointerUp(e: React.PointerEvent) {
    if (!isDragging) return;
    const y = getY(e.clientY);
    setIsDragging(false);
    setLocalY(null);
    onDragEnd?.(y);
  }

  return (
    <TitlePreview
      title={localY === null ? title : { ...title, customY: localY }}
      width={width}
      height={height}
      className={`z-20 ${onDragEnd ? "cursor-grab active:cursor-grabbing" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {onDragEnd && (
        <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-white/20" />
      )}
    </TitlePreview>
  );
}

// ── DownloadOverlay ───────────────────────────────────────────────────────────

export type DownloadInfo = { stage: string; stageIdx: number; progress: number } | null;

// ── ViralityBadge ─────────────────────────────────────────────────────────────

/** Colour bands match the calibration the model is given in ai-clips.yml. */
export function viralityTier(score: number): { label: string; classes: string } {
  if (score >= 85) return { label: "Excellent", classes: "bg-emerald-400/90 text-black" };
  if (score >= 65) return { label: "Strong", classes: "bg-amber-300/90 text-black" };
  if (score >= 40) return { label: "Fair", classes: "bg-white/80 text-black" };
  return { label: "Weak", classes: "bg-white/25 text-white" };
}

function ViralityBadge({ score, reason }: { score: number; reason?: string }) {
  const tier = viralityTier(score);
  return (
    <div
      className={`absolute bottom-2 right-2 z-20 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums shadow-lg ${tier.classes}`}
      title={reason ? `${tier.label} · ${score}/100 — ${reason}` : `${tier.label} · ${score}/100`}
    >
      {score}
      <span className="text-[8px] font-semibold opacity-60">/100</span>
    </div>
  );
}

function DownloadOverlay({ active, progress, stageIdx, label }: { active: boolean; progress: number; stageIdx: number; label: string }) {
  if (!active) return null;

  return (
    <div className="absolute inset-0 bg-black/75 backdrop-blur-[2px] z-30 flex flex-col items-center justify-center gap-3 px-4 rounded-2xl">
      <div className="w-full bg-white/10 rounded-full h-1 overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300 ease-out"
          style={{
            width: `${progress}%`,
            background: "linear-gradient(90deg, #7c3aed, #2563eb)",
          }}
        />
      </div>
      <p className="text-[10px] text-white/80 text-center font-medium">{label}</p>
      <p className="text-[9px] text-white/60 text-center leading-snug">{RENDER_WHY}</p>
      <div className="flex gap-1">
        {RENDER_STAGES.map((_, i) => (
          <div
            key={i}
            className={`w-1 h-1 rounded-full transition-all duration-300 ${
              i <= stageIdx ? "bg-violet-400" : "bg-white/15"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

// ── ClipCard ──────────────────────────────────────────────────────────────────

export function ClipCard({
  index,
  uploadId,
  title,
  subtitleWords,
  subtitleStyle,
  jobId,
  token,
  convertMode,
  onScheduled,
  onStyleChange,
  cardWidth = 185,
  onExpand,
  onDownloadChange,
  volume,
  visible = true,
  score,
  reason,
}: {
  index: number;
  uploadId: string;
  title: string;
  score?: number;
  reason?: string;
  subtitleWords: any[];
  subtitleStyle: SubtitleStyle;
  jobId: string;
  token: string;
  convertMode: ConvertMode;
  onScheduled: (uploadId: string, title: string, render?: { burnJobId: string; sourceUploadId: string }) => void;
  onStyleChange?: (updates: Partial<SubtitleStyle>) => void;
  cardWidth?: number;
  onExpand?: () => void;
  onDownloadChange?: (info: DownloadInfo) => void;
  /** 0-1, for listening only */
  volume: number;
  /** false while its dialog is closed: the card stays mounted, but must not keep playing */
  visible?: boolean;
}) {
  const cardHeight = (cardWidth * 16) / 9;

  const [burning, setBurning] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [dlProgress, setDlProgress] = useState(0);
  const [dlStageIdx, setDlStageIdx] = useState(0);
  const [dlLabel, setDlLabel] = useState(() => renderLabel({ stage: null, pct: null, elapsedSec: 0 }).headline);
  const dlRealRef = useRef<{ stage: string | null; pct: number | null }>({ stage: null, pct: null });
  const [burnError, setBurnError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/uploads/${uploadId}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((j) => { if (!cancelled && j.signedUrl) setVideoUrl(j.signedUrl); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [uploadId, token]);

  useEffect(() => {
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  // Real render progress (from the burn job) drives the in-card overlay and the parent indicator
  useEffect(() => {
    if (!downloading) {
      setDlProgress(0);
      setDlStageIdx(0);
      setDlLabel(renderLabel({ stage: null, pct: null, elapsedSec: 0 }).headline);
      return;
    }
    const startedAt = Date.now();
    const tick = () => {
      const { stage, pct } = dlRealRef.current;
      setDlProgress(renderBarPct(stage, pct));
      setDlStageIdx(Math.max(0, RENDER_STAGES.indexOf((stage ?? "starting") as (typeof RENDER_STAGES)[number])));
      setDlLabel(renderLabel({ stage, pct, elapsedSec: (Date.now() - startedAt) / 1000 }).headline);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [downloading]);

  // Report download state to parent (used for page-level indicator)
  useEffect(() => {
    onDownloadChange?.(
      downloading
        ? { stage: dlLabel, stageIdx: dlStageIdx, progress: dlProgress }
        : null
    );
  }, [downloading, dlProgress, dlStageIdx, dlLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
      return;
    }
    const tick = () => {
      if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; } };
  }, [playing]);

  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.volume = volume;
    // iPhones ignore volume but do honour muted
    videoRef.current.muted = volume === 0;
  }, [volume, videoUrl]);

  useEffect(() => { if (!visible) videoRef.current?.pause(); }, [visible]);

  function togglePlay() {
    if (!videoRef.current) return;
    if (playing) videoRef.current.pause();
    else videoRef.current.play().catch(() => {});
  }

  const hasRealWords = prepareWords(subtitleWords).length > 0;
  const hasSubtitles = subtitleStyle.animation !== "none" && hasRealWords;
  const titleEnabled = subtitleStyle.titleEnabled ?? true;
  const needsBurn = hasSubtitles || convertMode !== "landscape" || titleEnabled;

  const captionPositionY = captionY(subtitleStyle);

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    dlRealRef.current = { stage: null, pct: null };
    setBurnError(null);

    if (!needsBurn) {
      if (!videoUrl) { setDownloading(false); return; }
      try {
        const response = await fetch(videoUrl);
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${title.replace(/[^a-zA-Z0-9 \-]/g, "").trim() || `clip-${index + 1}`}.mp4`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch {
        if (videoUrl) window.open(videoUrl, "_blank");
      }
      setDownloading(false);
      return;
    }

    try {
      const res = await fetch(`/api/ai-clips/${jobId}/burn-clip`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ clip_index: index, subtitle_style: subtitleStyle, mode: convertMode }),
      });
      const json = await res.json();
      if (!json.ok) {
        setBurnError(json.error || "Failed to start burn.");
        setDownloading(false);
        return;
      }

      const burnJobId = json.burnJobId;
      const startTime = Date.now();

      await new Promise<void>((resolve, reject) => {
        const poll = setInterval(async () => {
          // A render takes 2 to 3 minutes once it starts, but it can wait in line first
          if (Date.now() - startTime > 20 * 60 * 1000) {
            clearInterval(poll);
            reject(new Error("Adding captions took too long. Please try again."));
            return;
          }
          try {
            const pollRes = await fetch(`/api/ai-clips/burn/${burnJobId}`, { headers: { Authorization: `Bearer ${token}` } });
            const pollJson = await pollRes.json();
            if (pollJson.ok && pollJson.job) {
              dlRealRef.current = { stage: pollJson.job.progress_stage ?? null, pct: pollJson.job.progress_pct ?? null };
              if (pollJson.job.status === "done" && pollJson.job.result_upload_id) {
                clearInterval(poll);
                const uploadRes = await fetch(`/api/uploads/${pollJson.job.result_upload_id}`, { headers: { Authorization: `Bearer ${token}` } });
                const uploadJson = await uploadRes.json();
                if (uploadJson.signedUrl) {
                  const response = await fetch(uploadJson.signedUrl);
                  const blob = await response.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${title.replace(/[^a-zA-Z0-9 \-]/g, "").trim() || `clip-${index + 1}`}.mp4`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }
                resolve();
              } else if (pollJson.job.status === "failed") {
                clearInterval(poll);
                reject(new Error(pollJson.job.error || "Burn failed."));
              }
            }
          } catch {}
        }, 2000);
      });
    } catch (e: any) {
      setBurnError(e?.message || "Download failed.");
    }
    setDownloading(false);
  }

  async function handleSchedule(withSubtitles: boolean) {
    setBurnError(null);

    if (!withSubtitles || (subtitleStyle.animation === "none" && !titleEnabled) || (!hasRealWords && !titleEnabled)) {
      try {
        const res = await fetch(`/api/ai-clips/${jobId}`, { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json();
        if (json.ok && json.job?.result_upload_ids?.[index]) {
          onScheduled(json.job.result_upload_ids[index], title);
        }
      } catch {
        setBurnError("Failed to navigate. Please try again.");
      }
      return;
    }

    setBurning(true);
    try {
      const res = await fetch(`/api/ai-clips/${jobId}/burn-clip`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ clip_index: index, subtitle_style: subtitleStyle, mode: convertMode }),
      });
      const json = await res.json();
      if (!json.ok) {
        setBurnError(json.error || "Failed to start subtitle burn.");
        setBurning(false);
        return;
      }

      // The captioned video renders in the background; the scheduling screen shows its progress.
      setBurning(false);
      onScheduled(json.uploadId, title, { burnJobId: json.burnJobId, sourceUploadId: uploadId });
    } catch (e: any) {
      setBurning(false);
      setBurnError(e?.message || "Unknown error");
    }
  }

  return (
    <div className="flex-shrink-0" style={{ width: `${cardWidth}px` }}>
      {/* 9:16 portrait card */}
      <div
        ref={cardRef}
        className="relative rounded-2xl overflow-hidden bg-black border border-white/10"
        style={{ aspectRatio: "9 / 16" }}
      >
        {/* Video */}
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            className="absolute inset-0 w-full h-full object-cover cursor-pointer"
            playsInline
            onPlay={(e) => {
              if (playingVideo !== e.currentTarget) playingVideo?.pause();
              playingVideo = e.currentTarget;
              setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onClick={togglePlay}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-violet-900/40 via-blue-900/30 to-purple-900/40 flex items-center justify-center">
            <div className="h-6 w-6 rounded-full border-2 border-violet-400/30 border-t-violet-400 animate-spin" />
          </div>
        )}

        {/* Virality score */}
        {typeof score === "number" && <ViralityBadge score={score} reason={reason} />}

        {/* Title overlay — draggable */}
        <TitleOverlay
          style={subtitleStyle}
          fallbackText={title}
          cardRef={cardRef}
          onDragEnd={onStyleChange ? (y) => onStyleChange({ titleCustomY: y }) : undefined}
          width={cardWidth}
          height={cardHeight}
        />

        {/* Play button. While playing it stays reachable by keyboard and shows on focus; clicks go to the video. */}
        {videoUrl && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? `Pause clip ${index + 1}` : `Play clip ${index + 1}`}
            className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-black/50 backdrop-blur-sm border border-white/20 flex items-center justify-center focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-400 ${
              playing ? "opacity-0 pointer-events-none" : ""
            }`}
          >
            {playing
              ? <Pause className="w-5 h-5 text-white" weight="fill" />
              : <Play className="w-5 h-5 text-white ml-0.5" weight="fill" />}
          </button>
        )}

        {/* Caption — live time-synced when playing, static preview otherwise */}
        {subtitleStyle.animation !== "none" && (
          hasRealWords ? (
            playing ? (
              <LiveCaption
                words={subtitleWords}
                currentTime={currentTime}
                style={subtitleStyle}
                width={cardWidth}
                height={cardHeight}
              />
            ) : (
              <SubtitlePreview
                style={subtitleStyle}
                words={subtitleWords}
                width={cardWidth}
                height={cardHeight}
              />
            )
          ) : (
            <div className="absolute bottom-8 left-0 right-0 flex justify-center pointer-events-none">
              <span className="text-[9px] text-white/60 bg-black/50 rounded px-1.5 py-0.5">No speech detected</span>
            </div>
          )
        )}

        {/* Drag hint when style change is enabled and not playing */}
        {onStyleChange && !playing && hasRealWords && subtitleStyle.animation !== "none" && (
          <div
            className="absolute inset-x-0 h-6 z-10 cursor-ns-resize flex items-center justify-center"
            style={{
              top: `${captionPositionY * 100}%`,
              transform: "translateY(-50%)",
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!cardRef.current || e.buttons === 0) return;
              const rect = cardRef.current.getBoundingClientRect();
              const y = Math.max(0.01, Math.min(0.98, (e.clientY - rect.top) / rect.height));
              onStyleChange({ customCaptionY: y });
            }}
            onPointerUp={(e) => {
              if (!cardRef.current) return;
              const rect = cardRef.current.getBoundingClientRect();
              const y = Math.max(0.01, Math.min(0.98, (e.clientY - rect.top) / rect.height));
              onStyleChange({ customCaptionY: y });
            }}
          />
        )}

        {/* Clip number badge */}
        <div className="absolute bottom-2 left-2 z-20 rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] text-white/60 font-medium pointer-events-none">
          Clip {index + 1}
        </div>

        {/* Download loading overlay */}
        <DownloadOverlay active={downloading} progress={dlProgress} stageIdx={dlStageIdx} label={dlLabel} />
      </div>

      {/* Action row */}
      <div className="flex items-center justify-center gap-2 mt-2.5">
        <button
          onClick={() => handleSchedule(true)}
          disabled={burning}
          title={burning ? "Opening the scheduler…" : "Schedule to publish"}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-500/20 border border-violet-500/30 text-xs text-violet-300 hover:bg-violet-500/30 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {burning ? (
            <span className="inline-block h-3 w-3 rounded-full border-2 border-violet-300/30 border-t-violet-300 animate-spin" />
          ) : (
            <Calendar className="w-3 h-3" weight="duotone" />
          )}
          <span>Post</span>
        </button>

        <button
          onClick={handleDownload}
          disabled={(!videoUrl && !needsBurn) || downloading}
          title={needsBurn ? "Download with effects" : "Download clip"}
          className="p-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-white/60 hover:text-white/90 transition-colors disabled:opacity-30"
        >
          {downloading ? (
            <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
          ) : (
            <DownloadSimple className="w-3.5 h-3.5" weight="bold" />
          )}
        </button>

        {hasSubtitles && (
          <button
            onClick={() => handleSchedule(false)}
            disabled={burning}
            title="Post without subtitles"
            className="p-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-white/60 hover:text-white/90 transition-colors disabled:opacity-30"
          >
            <Prohibit className="w-3.5 h-3.5" weight="bold" />
          </button>
        )}

        {onExpand && (
          <button
            onClick={onExpand}
            title="Larger preview"
            className="p-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-white/60 hover:text-white/90 transition-colors"
          >
            <ArrowsOut className="w-3.5 h-3.5" weight="bold" />
          </button>
        )}
      </div>

      {burnError && <p role="alert" className="text-[10px] text-red-400 text-center mt-1 px-1">{burnError}</p>}
      <p className="text-[11px] text-white/60 text-center mt-1 px-1 line-clamp-2 leading-tight">{title}</p>
    </div>
  );
}
