"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/app/login/supabaseClient";
import { GENERATION_COPY, generationEstimateSec, formatAbout, isSlow, SLOW_COPY, UPLOAD_INSTEAD, YOUTUBE_LINK_UNSUPPORTED, isDownloadFailure, type GenerationStage } from "@/app/ai-clips/waitCopy";
import { SubtitleStyle, DEFAULT_SUBTITLE_STYLE } from "@/app/ai-clips/types";
import { SubtitleStylePicker } from "@/components/ai-clips/SubtitleStylePicker";
import { LinkSimple, CaretRight, Check, CloudArrowUp } from "@phosphor-icons/react/dist/ssr";
import type { FinishProgress } from "@/lib/aiClips/finishLargeJob";
import { pollJob } from "@/lib/aiClips/pollJob";
import { chunkSecondsFor } from "@/lib/aiClips/chunkPlan";
import type { VideoTracks } from "@/lib/aiClips/largeFileSupport";
import { loadCaptionStyle, saveCaptionStyle } from "@/app/ai-clips/captionStylePref";

// ─── Types ────────────────────────────────────────────────────────────────────

type AiClipJobStatus =
  | "pending"
  | "uploading"
  | "transcribing"
  | "detecting"
  | "cutting"
  | "done"
  | "failed";

type AiClipJob = {
  id: string;
  clip_count: number;
  source_duration_minutes: number;
  status: AiClipJobStatus;
  clips_generated: number | null;
  result_upload_ids: string[] | null;
  result_titles: string[] | null;
  result_subtitles: any[] | null;
  result_moments_json?: { index: number; score?: number; title?: string; start_sec: number; end_sec: number }[] | null;
  processing_path?: "small" | "large";
  team_id?: string;
  error: string | null;
  created_at: string;
  updated_at: string;
};

// Large files never leave the user's computer: the tab reads the audio out, and
// once moments are found it cuts the clips itself. These replace the server-side
// wording for the stages the browser does.
const LARGE_READING_COPY = {
  title: "Reading your video's audio",
  why: "Your video stays on your computer. We send just its audio, which is much faster than uploading the whole file.",
};
const NO_AUDIO_MESSAGE = "This video has no sound. AI Clips finds the best moments by listening to what's said, so pick a video with audio.";
const LARGE_KEEP_OPEN = "Keep this tab open: once the moments are found, your clips are cut right here in your browser.";

/** A large job whose moments are found but whose clips haven't been cut yet. */
function needsLargeFinish(job: AiClipJob): boolean {
  return job.processing_path === "large" && job.status === "done" && !job.result_upload_ids?.length;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const MONTHLY_CREDIT_LIMIT = 300;

const STATUS_CONFIG: Record<AiClipJobStatus, { label: string; min: number; max: number; color: string }> = {
  pending:      { label: `${GENERATION_COPY.pending.title}…`,      min: 0,  max: 5,  color: "from-blue-500 to-purple-500" },
  uploading:    { label: `${GENERATION_COPY.uploading.title}…`,    min: 5,  max: 15, color: "from-blue-500 to-purple-500" },
  transcribing: { label: `${GENERATION_COPY.transcribing.title}…`, min: 15, max: 50, color: "from-blue-500 to-purple-500" },
  detecting:    { label: `${GENERATION_COPY.detecting.title}…`,    min: 50, max: 65, color: "from-violet-500 to-purple-500" },
  cutting:      { label: `${GENERATION_COPY.cutting.title}…`,      min: 65, max: 95, color: "from-blue-500 to-purple-500" },
  done:         { label: "Done",                  min: 100, max: 100, color: "from-emerald-400 to-teal-400" },
  failed:       { label: "Failed",                min: 100, max: 100, color: "from-red-500 to-rose-500" },
};

// ─── Large-path imports + constants ──────────────────────────────────────────

import { detectCodecCapabilities } from "@/lib/aiClips/codecDetect";
import { probeMp4 } from "@/lib/aiClips/audioExtractor";
import { LogoLink } from "@/components/LogoLink";

const LARGE_ENABLED = process.env.NEXT_PUBLIC_AI_CLIPS_LARGE_ENABLED === "true";
const FILE_SIZE_THRESHOLD_BYTES = 1024 * 1024 * 1024;       // 1 GB
const DURATION_THRESHOLD_SECONDS = 30 * 60;                 // 30 min

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function readVideoDurationSafe(file: File): Promise<{ minutes: number; useLargePath: boolean; failed: boolean; hasAudio: boolean | null; tracks: VideoTracks | null }> {
  // Always try mp4box first — fast and doesn't hang
  let durationSec = 0;
  // null = couldn't tell (non-MP4); the server still fails it cleanly
  let hasAudio: boolean | null = null;
  let tracks: VideoTracks | null = null;
  try {
    ({ durationSec, hasAudio, tracks } = await probeMp4(file));
  } catch {
    // Fall back to <video> blob URL with a 10s timeout for non-MP4 small files
    durationSec = await new Promise<number>((resolve) => {
      const video = document.createElement("video");
      const timer = setTimeout(() => { URL.revokeObjectURL(video.src); resolve(0); }, 10_000);
      video.preload = "metadata";
      video.onloadedmetadata = () => { clearTimeout(timer); URL.revokeObjectURL(video.src); resolve(video.duration); };
      video.onerror = () => { clearTimeout(timer); resolve(0); };
      video.src = URL.createObjectURL(file);
    });
  }

  const minutes = durationSec / 60;
  const failed = !Number.isFinite(durationSec) || durationSec <= 0;
  const useLargePath = file.size > FILE_SIZE_THRESHOLD_BYTES || durationSec > DURATION_THRESHOLD_SECONDS;
  return { minutes: Math.ceil(minutes * 10) / 10, useLargePath, failed, hasAudio, tracks };
}

function uploadFileWithProgress(file: File, signedUrl: string, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => { if (xhr.status >= 200 && xhr.status < 300) resolve(); else reject(new Error(`Upload failed: ${xhr.status}`)); };
    xhr.onerror = () => reject(new Error("Upload network error"));
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("Content-Type", file.type || "video/mp4");
    xhr.send(file);
  });
}

/** The current sign-in token. Supabase renews it about hourly, so long jobs ask again each time. */
async function freshToken(fallback: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? fallback;
}

// Chrome's wording for a file it lost access to mid-read ("The requested file could not
// be read, typically due to permission problems...") tells the user nothing actionable.
function describeSubmitError(e: any): string {
  if (e?.name === "NotReadableError" || e?.name === "NotFoundError") {
    return "Your browser lost access to the video file while reading it. Make sure it has finished downloading and is saved on this computer (not online-only in OneDrive), then pick it again.";
  }
  return e?.message || "Something went wrong.";
}

// Closes a job whose browser-side half failed, so it doesn't block new jobs until the
// 3-hour stale reaper. Best effort: the reaper is still the backstop if this call fails.
async function abandonJob(jobId: string, authToken: string, error: string): Promise<void> {
  try {
    await fetch(`/api/ai-clips/${jobId}/abandon`, {
      method: "POST",
      headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ error }),
    });
  } catch {}
}

function formatMinutes(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

// ─── Progress hook ────────────────────────────────────────────────────────────

function useSimulatedProgress(status: AiClipJobStatus | null, uploadPct: number) {
  const [progress, setProgress] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!status) return;
    if (status === "uploading") { setProgress(5 + uploadPct * 0.1); return; }
    const cfg = STATUS_CONFIG[status];
    if (!cfg) return;
    if (status === "done" || status === "failed") {
      setProgress(100);
      if (intervalRef.current) clearInterval(intervalRef.current);
      return;
    }
    const target = cfg.min + (cfg.max - cfg.min) * 0.8;
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => {
      setProgress((prev) => {
        if (prev >= target) { clearInterval(intervalRef.current!); return prev; }
        return prev + Math.max((target - prev) * 0.04, 0.2);
      });
    }, 200);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [status, uploadPct]);

  return progress;
}

// ─── Project Card ─────────────────────────────────────────────────────────────

function ProjectCard({ job, token }: { job: AiClipJob; token: string | null }) {
  const gradients = [
    "from-violet-900/50 via-purple-900/40 to-indigo-900/50",
    "from-blue-900/50 via-indigo-900/40 to-violet-900/50",
    "from-emerald-900/40 via-teal-900/40 to-blue-900/50",
    "from-rose-900/40 via-violet-900/40 to-purple-900/50",
  ];
  // Pick deterministic gradient based on job id
  const gradientIdx = job.id.charCodeAt(0) % gradients.length;
  const gradient = gradients[gradientIdx];
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Jobs generated before virality scoring shipped have no moments — the badge
  // just doesn't render for those.
  const scores = (job.result_moments_json ?? [])
    .map((m) => m?.score)
    .filter((s): s is number => typeof s === "number");
  const topScore = scores.length ? Math.max(...scores) : null;

  useEffect(() => {
    let cancelled = false;

    async function loadPreview() {
      if (!token || job.status !== "done" || !job.result_upload_ids?.[0]) return;

      try {
        const res = await fetch(`/api/uploads/${job.result_upload_ids[0]}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (!cancelled && json.ok && json.signedUrl) {
          setPreviewUrl(json.signedUrl);
        }
      } catch {}
    }

    loadPreview();
    return () => {
      cancelled = true;
    };
  }, [job.result_upload_ids, job.status, token]);

  return (
    <Link href={`/ai-clips/${job.id}`} className="group block">
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden hover:border-white/20 transition-all">
        <div className={`relative aspect-video bg-gradient-to-br ${gradient} flex items-center justify-center`}>
          {previewUrl && job.status === "done" && (
            <video
              src={previewUrl}
              className="absolute inset-0 h-full w-full object-cover"
              preload="metadata"
              muted
              playsInline
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-transparent" />
          {job.status === "done" ? (
            <>
              <div className="relative z-10 text-center">
                <div className="text-3xl font-bold text-white/80 mb-1">
                  {job.clips_generated ?? job.clip_count}
                </div>
                <div className="text-xs text-white/40">{needsLargeFinish(job) ? "moments" : "clips"}</div>
              </div>
              {needsLargeFinish(job) ? (
                <div className="absolute top-2 right-2 z-10 rounded-full bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 text-[10px] text-amber-300 font-medium">
                  Finish
                </div>
              ) : (
                <div className="absolute top-2 right-2 z-10 rounded-full bg-emerald-500/20 border border-emerald-500/30 px-2 py-0.5 text-[10px] text-emerald-400 font-medium">
                  Ready
                </div>
              )}
              {topScore !== null && (
                <div
                  className="absolute top-2 left-2 z-10 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 px-2 py-0.5 text-[10px] font-semibold text-white/85 tabular-nums"
                  title="Highest virality score in this project"
                >
                  ★ {topScore}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="relative z-10 text-center">
                <div className="text-2xl mb-1">❌</div>
                <div className="text-xs text-white/30">Failed</div>
              </div>
            </>
          )}
        </div>
        <div className="p-3">
          <p className="text-sm font-medium text-white/80 group-hover:text-white transition-colors">
            {needsLargeFinish(job)
              ? `${job.clips_generated} moment${job.clips_generated !== 1 ? "s" : ""} found · pick file to finish`
              : job.clips_generated
              ? `${job.clips_generated} clip${job.clips_generated !== 1 ? "s" : ""} generated`
              : job.status === "failed"
              ? "Generation failed"
              : "Completed"}
          </p>
          <p className="text-xs text-white/30 mt-0.5">
            {job.source_duration_minutes > 0 ? formatMinutes(job.source_duration_minutes) + " source · " : ""}
            {new Date(job.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
          </p>
        </div>
      </div>
    </Link>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function AiClipsPage() {
  const router = useRouter();
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [planOk, setPlanOk] = useState<boolean | null>(null);
  const [creditsUsed, setCreditsUsed] = useState(0);

  // Input state
  const [inputMode, setInputMode] = useState<"url" | "file">("url");
  const [urlInput, setUrlInput] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileDurationMinutes, setFileDurationMinutes] = useState(0);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [clipCount, setClipCount] = useState(5);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [showSubtitleConfig, setShowSubtitleConfig] = useState(false);
  const [showFileOptions, setShowFileOptions] = useState(false);

  // Settings panel state
  const [settingsTab, setSettingsTab] = useState<"ai" | "none">("ai");
  const [genre, setGenre] = useState("auto");
  const [clipLength, setClipLength] = useState("auto");
  const [autoHook, setAutoHook] = useState(true);
  const [momentPrompt, setMomentPrompt] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Large-path state
  const [largePathCaps, setLargePathCaps] = useState<import("@/types/aiClipsLarge").CodecCapabilities | null>(null);
  const [largePathRefusal, setLargePathRefusal] = useState<string | null>(null);
  const [extractionProgress, setExtractionProgress] = useState({ done: 0, total: 0, sec: 0, totalSec: 0 });
  // The file a large job is reading from; kept so its clips can be cut in this tab.
  const largeFileRef = useRef<File | null>(null);
  const largeFinishJobRef = useRef<string | null>(null);
  const [finishing, setFinishing] = useState<FinishProgress | null>(null);
  const [finishError, setFinishError] = useState<{ jobId: string; message: string } | null>(null);

  const [activeJob, setActiveJob] = useState<AiClipJob | null>(null);
  const [pastJobs, setPastJobs] = useState<AiClipJob[]>([]);
  // Set when a pasted link couldn't be downloaded and the user chose to upload the file instead.
  const [uploadInsteadFor, setUploadInsteadFor] = useState<string | null>(null);

  const stopPollingRef = useRef<(() => void) | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isLargeJob = activeJob?.processing_path === "large";
  const readingPct = extractionProgress.totalSec > 0
    ? Math.min(100, Math.round((extractionProgress.sec / extractionProgress.totalSec) * 100))
    : 0;
  const simulatedProgress = useSimulatedProgress(activeJob?.status ?? null, isLargeJob ? readingPct : uploadProgress);
  // Cutting in the browser has real progress: each clip is a cut then an upload.
  const progress = finishing
    ? (() => {
        const { min, max } = STATUS_CONFIG.cutting;
        // Cutting is ~1 s per clip; uploading is the slow part, so it gets most of each clip's share.
        const step = finishing.phase === "saving"
          ? finishing.total
          : finishing.clip - 1 + (finishing.phase === "uploading" ? 0.1 + 0.9 * (finishing.fraction ?? 0) : 0);
        return min + (max - min) * (step / finishing.total);
      })()
    : simulatedProgress;

  // Leaving mid-way strands the job: the browser is doing the work.
  const browserIsWorking = !!finishing || (isLargeJob && !!activeJob && activeJob.status !== "done" && activeJob.status !== "failed");
  useEffect(() => {
    if (!browserIsWorking) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [browserIsWorking]);

  /** Cuts and uploads a large job's clips from the file this tab still holds. */
  async function finishLargeInTab(job: AiClipJob, token: string) {
    const file = largeFileRef.current;
    if (!file) return;
    setFinishError(null);
    setFinishing({ phase: "cutting", clip: 1, total: job.result_moments_json?.length || 1 });
    try {
      const { finishLargeJob } = await import("@/lib/aiClips/finishLargeJob");
      await finishLargeJob(file, job, () => freshToken(token), setFinishing);
      largeFileRef.current = null;
      const res = await fetch(`/api/ai-clips/${job.id}`, { headers: { Authorization: `Bearer ${await freshToken(token)}` } });
      const json = await res.json().catch(() => null);
      const finished: AiClipJob = json?.ok && json.job ? json.job : job;
      setActiveJob(finished);
      setPastJobs((prev) => [finished, ...prev.filter((j) => j.id !== finished.id)]);
    } catch (e: any) {
      // The moments are saved; the project page can finish the job once the file is reconnected.
      setFinishError({ jobId: job.id, message: describeSubmitError(e) });
      setPastJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
    } finally {
      setFinishing(null);
    }
  }

  // ── Boot ────────────────────────────────────────────────────────────────

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) { window.location.href = "/login"; return; }
      if (cancelled) return;

      setSessionEmail(auth.session.user.email ?? null);
      const token = auth.session.access_token;
      setAuthToken(token);

      try {
        const planRes = await fetch("/api/team/plan", { headers: { Authorization: `Bearer ${token}` } });
        const planJson = await planRes.json();
        setPlanOk(planJson.plan === "team" && (planJson.plan_status === "active" || planJson.plan_status === "trialing"));
      } catch { setPlanOk(false); }

      try {
        const jobsRes = await fetch("/api/ai-clips", { headers: { Authorization: `Bearer ${token}` } });
        const jobsJson = await jobsRes.json();
        if (jobsJson.ok && !cancelled) {
          const jobs: AiClipJob[] = jobsJson.data ?? [];
          setCreditsUsed(jobsJson.creditsUsed ?? 0);
          const active = jobs.find((j) => j.status !== "done" && j.status !== "failed");
          const past = jobs.filter((j) => j.status === "done" || j.status === "failed");
          if (active) { setActiveJob(active); startPolling(active.id, token); }
          setPastJobs(past);
        }
      } catch {}

      const fromJobId = new URLSearchParams(window.location.search).get("from");
      if (fromJobId && !cancelled) {
        window.history.replaceState(null, "", "/ai-clips");
        prefillFromJob(fromJobId, token);
      }
    }

    boot();
    return () => { cancelled = true; stopPollingRef.current?.(); };
  }, []);

  // Keep the token current while the page stays open; an old one is refused after about an hour.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) setAuthToken(session.access_token);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => { setSubtitleStyle(loadCaptionStyle(DEFAULT_SUBTITLE_STYLE)); }, []);

  // ── Polling ─────────────────────────────────────────────────────────────

  const startPolling = useCallback((jobId: string, token: string) => {
    stopPollingRef.current?.();
    stopPollingRef.current = pollJob<AiClipJob>(
      async () => {
        const res = await fetch(`/api/ai-clips/${jobId}`, { headers: { Authorization: `Bearer ${await freshToken(token)}` } });
        const json = await res.json();
        return json.ok && json.job ? json.job : null;
      },
      (job) => {
        setActiveJob(job);
        if (job.status !== "done") return;
        setCreditsUsed((prev) => prev + (job.source_duration_minutes ?? 0));
        if (needsLargeFinish(job) && largeFileRef.current) {
          // Moments are in; this tab still has the video, so cut the clips now.
          if (largeFinishJobRef.current === job.id) return;
          largeFinishJobRef.current = job.id;
          void finishLargeInTab(job, token);
          return;
        }
        setPastJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      },
    );
  }, []);

  function handleUrlChange(val: string) {
    setUrlInput(val);
    setUrlError(null);
  }

  // ── File handling ────────────────────────────────────────────────────────

  async function handleFileSelected(selectedFile: File) {
    setFile(selectedFile);
    setSubmitError(null);
    setLargePathRefusal(null);
    setLargePathCaps(null);

    const { minutes, useLargePath, failed, hasAudio, tracks } = await readVideoDurationSafe(selectedFile);
    setFileDurationMinutes(minutes);

    // Refused here, before a job exists, so a file that can't be clipped never uses minutes.
    if (useLargePath && LARGE_ENABLED && hasAudio !== false) {
      const caps = await detectCodecCapabilities(selectedFile, tracks);
      setLargePathCaps(caps);
      if (!caps.canExtract) {
        setLargePathRefusal(caps.reasons.join(" "));
        setFile(null);
        setFileDurationMinutes(0);
        return;
      }
    }

    if (failed) {
      setSubmitError(
        `Couldn't read the duration of "${selectedFile.name}". This usually means the file isn't an MP4 (H.264) video — for example .mpg, .mpeg, .ts, .flv, or .wmv files aren't supported by browsers. Convert to MP4 first using HandBrake or: ffmpeg -i input -c:v libx264 -c:a aac -movflags +faststart output.mp4`
      );
      setFile(null);
      setFileDurationMinutes(0);
      return;
    }

    if (hasAudio === false) {
      setSubmitError(NO_AUDIO_MESSAGE);
      setFile(null);
      setFileDurationMinutes(0);
      return;
    }

    if (useLargePath && !LARGE_ENABLED) {
      setSubmitError("This file is too large for the current pipeline. Compress to under 1 GB or paste a URL instead.");
      setFile(null);
      return;
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f && f.type.startsWith("video/")) { handleFileSelected(f); setInputMode("file"); setShowFileOptions(true); }
  }

  // ── Upload instead of a link that couldn't be downloaded ────────────────

  async function prefillFromJob(jobId: string, token: string) {
    try {
      const res = await fetch(`/api/ai-clips/${jobId}`, { headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json();
      if (!json.ok || !json.job) return;
      const job = json.job;
      if (job.clip_count) setClipCount(job.clip_count);
      if (job.genre) setGenre(job.genre);
      if (job.clip_length) setClipLength(job.clip_length);
      if (typeof job.auto_hook === "boolean") setAutoHook(job.auto_hook);
      if (typeof job.moment_prompt === "string") setMomentPrompt(job.moment_prompt);
      setUploadInsteadFor(job.source_url || "your link");
      setActiveJob((prev) => (prev?.id === jobId ? null : prev));
      setSubmitError(null);
      setInputMode("file");
      setShowFileOptions(true);
    } catch {}
  }

  // ── Generate from URL ────────────────────────────────────────────────────

  async function handleGenerateFromUrl() {
    if (!authToken || submitting) return;
    setUrlError(null);
    setSubmitError(null);

    const url = urlInput.trim();
    if (!url) { setUrlError("Please enter a URL."); return; }
    if (/^https?:\/\/([a-z]+\.)?(youtube\.com|youtu\.be)/i.test(url)) {
      setUrlError(YOUTUBE_LINK_UNSUPPORTED);
      return;
    }
    if (!/^https?:\/\/(www\.|m\.)?twitch\.tv\//i.test(url)) {
      setUrlError("Only Twitch VOD links are supported. For other videos, upload the file.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/ai-clips/prepare-url", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ source_url: url, clip_count: clipCount, genre, clip_length: clipLength, auto_hook: autoHook, moment_prompt: momentPrompt }),
      });
      const json = await res.json();
      if (!json.ok) { setSubmitError(json.error || "Failed to start job."); setSubmitting(false); return; }

      const optimisticJob: AiClipJob = {
        id: json.jobId,
        clip_count: clipCount,
        source_duration_minutes: 0,
        status: "uploading",
        clips_generated: null,
        result_upload_ids: null,
        result_titles: null,
        result_subtitles: null,
        error: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      setActiveJob(optimisticJob);
      setUrlInput("");
      setSubmitting(false);
      startPolling(json.jobId, authToken);
    } catch (e: any) {
      setSubmitError(e?.message || "Something went wrong.");
      setSubmitting(false);
    }
  }

  // ── Generate from file ───────────────────────────────────────────────────

  async function handleGenerateFromFile() {
    if (!file || !authToken || submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    setUploadProgress(0);
    let jobId: string | null = null;

    try {
      const prepRes = await fetch("/api/ai-clips/prepare", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ clip_count: clipCount, source_duration_minutes: fileDurationMinutes, genre, clip_length: clipLength, auto_hook: autoHook, moment_prompt: momentPrompt }),
      });
      const prepJson = await prepRes.json();
      if (!prepJson.ok) { setSubmitError(prepJson.error || "Failed to create job."); setSubmitting(false); return; }

      jobId = prepJson.jobId as string;
      const { uploadUrl } = prepJson;
      const optimisticJob: AiClipJob = {
        id: jobId, clip_count: clipCount, source_duration_minutes: fileDurationMinutes,
        status: "uploading", clips_generated: null, result_upload_ids: null,
        result_titles: null, result_subtitles: null, error: null,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      setActiveJob(optimisticJob);

      await uploadFileWithProgress(file, uploadUrl, (pct) => setUploadProgress(pct));

      const startRes = await fetch(`/api/ai-clips/${jobId}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await freshToken(authToken)}` },
      });
      const startJson = await startRes.json();
      if (!startJson.ok) {
        const message = startJson.error || "Failed to start processing.";
        await abandonJob(jobId, authToken, message);
        setSubmitError(message); setActiveJob(null); setSubmitting(false); return;
      }

      setFile(null);
      setFileDurationMinutes(0);
      setSubmitting(false);
      startPolling(jobId, authToken);
    } catch (e: any) {
      const message = describeSubmitError(e);
      if (jobId) await abandonJob(jobId, authToken, message);
      setSubmitError(message);
      setSubmitting(false);
      setActiveJob(null);
    }
  }

  // ── Generate from file (large path) ─────────────────────────────────────

  async function handleGenerateFromFileLarge() {
    if (!file || !authToken || submitting || !largePathCaps?.canExtract) return;
    setSubmitError(null);
    setSubmitting(true);
    setUploadProgress(0);
    setExtractionProgress({ done: 0, total: 0, sec: 0, totalSec: 0 });
    let jobId: string | null = null;

    try {
      // 1. Prepare large path job
      const prepRes = await fetch("/api/ai-clips/prepare-large", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          clip_count: clipCount,
          source_duration_minutes: fileDurationMinutes,
          genre,
          clip_length: clipLength,
          auto_hook: autoHook,
          moment_prompt: momentPrompt,
          notify_email: true,
        }),
      });
      const prepJson = await prepRes.json();
      if (!prepJson.ok) {
        setSubmitError(prepJson.error || "Failed to create job.");
        setSubmitting(false);
        return;
      }

      jobId = prepJson.jobId as string;
      const { chunkUploadToken } = prepJson;
      largeFileRef.current = file;
      largeFinishJobRef.current = null;
      setFinishError(null);

      const optimisticJob: AiClipJob = {
        id: jobId, clip_count: clipCount, source_duration_minutes: fileDurationMinutes, processing_path: "large",
        status: "uploading", clips_generated: null, result_upload_ids: null,
        result_titles: null, result_subtitles: null, error: null,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      setActiveJob(optimisticJob);

      // 2. Extract + upload chunks
      const { extractAudioChunks } = await import("@/lib/aiClips/audioExtractor");
      const { uploadChunkStream } = await import("@/lib/aiClips/chunkedUploader");

      // MP4/MOV audio is read straight from the file (no WebCodecs needed); the extractor
      // hands non-AAC audio to FFmpeg.wasm itself.
      const generator = extractAudioChunks(file, {
        chunkSeconds: chunkSecondsFor(fileDurationMinutes * 60),
        onProgress: (sec, totalSec) => setExtractionProgress((p) => ({ ...p, sec, totalSec })),
      });

      await uploadChunkStream(generator, chunkUploadToken, {
        onChunkUploaded: (idx) => setExtractionProgress((p) => ({ ...p, done: idx + 1 })),
      });

      // 3. Start the matrix
      const startRes = await fetch(`/api/ai-clips/large/${jobId}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await freshToken(authToken)}` },
      });
      const startJson = await startRes.json();
      if (!startJson.ok) {
        const message = startJson.error || "Failed to start processing.";
        await abandonJob(jobId, authToken, message);
        setSubmitError(message);
        setActiveJob(null);
        setSubmitting(false);
        return;
      }

      setFile(null);
      setFileDurationMinutes(0);
      setSubmitting(false);
      startPolling(jobId, authToken);
    } catch (e: any) {
      const message = describeSubmitError(e);
      if (jobId) await abandonJob(jobId, authToken, message);
      setSubmitError(message);
      setSubmitting(false);
      setActiveJob(null);
    }
  }

  // ── Computed ─────────────────────────────────────────────────────────────

  const creditsRemaining = Math.max(0, MONTHLY_CREDIT_LIMIT - creditsUsed);
  const wouldExceedLimit = fileDurationMinutes > 0 && creditsUsed + fileDurationMinutes > MONTHLY_CREDIT_LIMIT;
  const hasActiveJob = !!finishing || (!!activeJob && activeJob.status !== "done" && activeJob.status !== "failed");
  // While this tab cuts a large job's clips the server already says "done"; show it as cutting.
  const displayStatus: AiClipJobStatus | undefined = finishing ? "cutting" : activeJob?.status;
  const statusCfg = displayStatus ? STATUS_CONFIG[displayStatus] : null;
  const stageLabel = finishing
    ? finishing.phase === "saving"
      ? "Saving your clips…"
      : finishing.phase === "cutting"
        ? `Cutting clip ${finishing.clip} of ${finishing.total}…`
        : `Uploading clip ${finishing.clip} of ${finishing.total}${finishing.fraction ? ` (${Math.round(finishing.fraction * 100)}%)` : ""}…`
    : isLargeJob && (displayStatus === "pending" || displayStatus === "uploading")
      ? `${LARGE_READING_COPY.title}…`
      : statusCfg?.label || activeJob?.status;

  // The upload-instead banner has done its job once the new generation starts.
  useEffect(() => { if (hasActiveJob) setUploadInsteadFor(null); }, [hasActiveJob]);

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <main
      className="min-h-screen bg-[#050505] text-white relative overflow-hidden"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* Nav */}
      <nav className="relative z-10 border-b border-white/5">
        <div className="mx-auto max-w-5xl px-6 py-4 flex items-center justify-between">
          <LogoLink className="flex items-center" />
          <div className="flex items-center gap-3">
            <Link href="/dashboard" className="text-sm text-white/40 hover:text-white/70 transition-colors">Dashboard</Link>
            <Link href="/uploads" className="text-sm text-white/40 hover:text-white/70 transition-colors">Upload</Link>
            <Link href="/settings" className="text-sm text-white/40 hover:text-white/70 transition-colors">Settings</Link>
            <div className="h-7 w-7 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 flex items-center justify-center text-[11px] font-semibold">
              {sessionEmail ? sessionEmail[0].toUpperCase() : "?"}
            </div>
          </div>
        </div>
      </nav>

      <div className="relative z-10 mx-auto max-w-5xl px-6 pt-8 pb-16 space-y-6">

        {/* Header row */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="rounded-full border border-violet-400/30 bg-violet-400/10 px-3 py-1 text-xs font-medium text-violet-300">✨ AI Clips</span>
              <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-white/50">Team Plan</span>
            </div>
            <h1 className="text-3xl font-semibold tracking-tight text-white">AI Clips</h1>
            <p className="mt-1.5 text-sm text-white/50 max-w-lg">
              Paste a Twitch VOD link or upload a video. AI finds the best moments, cuts clips and adds subtitles.
            </p>
          </div>

          {/* Credits badge */}
          {planOk === true && (
            <div className="flex flex-col items-end gap-2 flex-shrink-0">
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
                  <span className="text-amber-400 text-sm">⚡</span>
                  <span className="text-sm font-semibold text-white tabular-nums">{Math.round(creditsRemaining)}</span>
                  <span className="text-xs text-white/40">min left</span>
                </div>
                <Link
                  href="/settings"
                  className="rounded-full border border-violet-400/30 bg-violet-400/10 px-3 py-1.5 text-xs font-medium text-violet-300 hover:bg-violet-400/20 transition-colors whitespace-nowrap"
                >
                  Add more credits
                </Link>
              </div>
              <div className="w-48 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    creditsUsed / MONTHLY_CREDIT_LIMIT > 0.85
                      ? "bg-gradient-to-r from-amber-400 to-orange-400"
                      : "bg-gradient-to-r from-violet-500 to-purple-500"
                  }`}
                  style={{ width: `${Math.min((creditsUsed / MONTHLY_CREDIT_LIMIT) * 100, 100)}%` }}
                />
              </div>
              <p className="text-[10px] text-white/30 tabular-nums">{formatMinutes(creditsUsed)} / {MONTHLY_CREDIT_LIMIT} min used</p>
            </div>
          )}
        </div>

        {/* Plan gate */}
        {planOk === false && (
          <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 px-5 py-4">
            <p className="text-sm text-amber-300">
              AI Clips is available on the <strong>Team plan</strong> only.{" "}
              <Link href="/settings" className="underline">Upgrade →</Link>
            </p>
          </div>
        )}

        {/* A job that just failed */}
        {activeJob?.status === "failed" && (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-5 py-4">
            <p className="text-sm text-red-400">{activeJob.error || "Generation failed. Please try again."}</p>
            <div className="mt-3 flex items-center gap-4 flex-wrap">
              {isDownloadFailure(activeJob.error) && authToken && (
                <button
                  onClick={() => prefillFromJob(activeJob.id, authToken)}
                  className="rounded-xl bg-gradient-to-r from-violet-500 to-purple-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-90 transition-opacity"
                >
                  {UPLOAD_INSTEAD.button}
                </button>
              )}
              <button onClick={() => setActiveJob(null)} className="text-xs text-red-300 hover:text-red-200 transition-colors">
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Input section */}
        {(!hasActiveJob) && (
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_24px_80px_rgba(0,0,0,0.35)] backdrop-blur-xl p-6 space-y-5">

            {uploadInsteadFor && (
              <div className="rounded-2xl border border-violet-400/30 bg-violet-400/10 px-4 py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-violet-200">{UPLOAD_INSTEAD.banner}</p>
                  <p className="text-xs text-white/40 mt-0.5 truncate">{uploadInsteadFor}</p>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0">
                  {!file && (
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-xl bg-gradient-to-r from-violet-500 to-purple-500 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition-opacity"
                    >
                      Choose video file
                    </button>
                  )}
                  <button onClick={() => setUploadInsteadFor(null)} className="text-xs text-white/40 hover:text-white/70" aria-label="Dismiss">
                    ✕
                  </button>
                </div>
              </div>
            )}

            {/* URL input — primary */}
            <div>
              <label className="block text-xs text-white/40 uppercase tracking-wider mb-2">Paste a Twitch VOD link</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 pointer-events-none">
                    <LinkSimple className="w-4 h-4" weight="bold" />
                  </div>
                  <input
                    type="url"
                    placeholder="https://www.twitch.tv/videos/..."
                    value={urlInput}
                    onChange={(e) => handleUrlChange(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") handleGenerateFromUrl(); }}
                    className="w-full bg-white/5 border border-white/10 rounded-xl pl-9 pr-3 py-3 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-400/50 transition-colors"
                  />
                </div>
                <button
                  onClick={handleGenerateFromUrl}
                  disabled={submitting || !urlInput.trim() || hasActiveJob || planOk !== true}
                  className="rounded-xl bg-gradient-to-r from-violet-500 to-purple-500 px-4 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {submitting && inputMode === "url" ? (
                    <span className="flex items-center gap-2">
                      <span className="inline-block h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                      Starting…
                    </span>
                  ) : (
                    "Generate clips →"
                  )}
                </button>
              </div>
              {urlError && <p className="mt-1.5 text-xs text-red-400">{urlError}</p>}
              <p className="mt-1.5 text-xs text-white/25">For YouTube videos, upload the file below.</p>
            </div>

            {/* Divider */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-white/10" />
              <span className="text-xs text-white/20">or</span>
              <div className="flex-1 h-px bg-white/10" />
            </div>

            {/* File upload toggle */}
            <div>
              <button
                onClick={() => setShowFileOptions((v) => !v)}
                className="flex items-center gap-2 text-sm text-white/50 hover:text-white/70 transition-colors"
              >
                <CaretRight className={`w-4 h-4 transition-transform ${showFileOptions ? "rotate-90" : ""}`} weight="bold" />
                Upload a video file
              </button>

              {showFileOptions && (
                <div className="mt-3 space-y-4">
                  <label
                    onClick={() => setInputMode("file")}
                    className="group cursor-pointer focus-within:border-violet-400/60 rounded-2xl border-2 border-dashed border-white/10 hover:border-white/20 transition-colors p-6 flex flex-col items-center justify-center gap-3 text-center"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="video/*"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) { handleFileSelected(f); setInputMode("file"); }
                        e.target.value = "";
                      }}
                    />
                    {file ? (
                      <>
                        <div className="h-10 w-10 rounded-full bg-violet-500/20 flex items-center justify-center">
                          <Check className="w-5 h-5 text-violet-400" weight="bold" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-white">{file.name}</p>
                          <p className="text-xs text-white/40 mt-0.5">
                            {fileDurationMinutes > 0 ? formatMinutes(fileDurationMinutes) : "Reading duration…"}
                            {" · "}
                            {(file.size / 1024 / 1024).toFixed(0)} MB
                          </p>
                        </div>
                        <button
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setFile(null); setFileDurationMinutes(0); setSubmitError(null); setLargePathRefusal(null); }}
                          className="text-xs text-white/30 hover:text-white/60 transition-colors"
                        >
                          Change file
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="h-10 w-10 rounded-full bg-white/5 flex items-center justify-center group-hover:bg-white/10 transition-colors">
                          <CloudArrowUp className="w-5 h-5 text-white/30" weight="duotone" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-white/70">Drop a video file here</p>
                          <p className="text-xs text-white/30 mt-0.5">or click to browse · MP4, MOV, MKV</p>
                          <p className="text-xs text-white/30 mt-0.5">Over 30 minutes or 1 GB: MP4 or MOV with H.264 video</p>
                        </div>
                      </>
                    )}
                  </label>

                  {file && fileDurationMinutes > 0 && (
                    <div className={`rounded-xl px-4 py-2.5 text-xs flex items-center gap-2 ${
                      wouldExceedLimit
                        ? "border border-amber-400/30 bg-amber-400/10 text-amber-300"
                        : "border border-white/10 bg-white/5 text-white/50"
                    }`}>
                      {wouldExceedLimit ? "⚠️" : "ℹ️"}
                      {wouldExceedLimit
                        ? `This video (${formatMinutes(fileDurationMinutes)}) would exceed your monthly limit. ${formatMinutes(creditsRemaining)} remaining.`
                        : `This will use ${formatMinutes(fileDurationMinutes)} of credits · ${formatMinutes(creditsRemaining)} remaining`}
                    </div>
                  )}

                  {largePathRefusal && (
                    <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-xs text-amber-300">
                      ⚠️ {largePathRefusal}
                    </div>
                  )}

                  {file && (
                    <button
                      onClick={() => {
                        setInputMode("file");
                        if (largePathCaps?.canExtract) handleGenerateFromFileLarge();
                        else handleGenerateFromFile();
                      }}
                      disabled={
                        submitting || !file || fileDurationMinutes <= 0 || wouldExceedLimit ||
                        hasActiveJob || planOk !== true || !!largePathRefusal
                      }
                      className="w-full rounded-2xl bg-gradient-to-r from-violet-500 to-purple-500 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {submitting && inputMode === "file" ? (
                        <span className="flex items-center justify-center gap-2">
                          <span className="inline-block h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                          {largePathCaps?.canExtract
                            ? extractionProgress.totalSec > 0
                              ? `Extracting audio ${Math.round((extractionProgress.sec / extractionProgress.totalSec) * 100)}%`
                              : "Preparing…"
                            : uploadProgress > 0 && uploadProgress < 100
                              ? `Uploading ${uploadProgress}%…`
                              : "Starting…"}
                        </span>
                      ) : (
                        "✨ Generate AI Clips"
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Settings panel — OpusClip style */}
            <div className="pt-2 border-t border-white/[0.06]">
              {/* Tabs */}
              <div className="flex gap-1 border-b border-white/[0.06] mb-4">
                <button
                  onClick={() => setSettingsTab("ai")}
                  className={`px-3 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
                    settingsTab === "ai"
                      ? "text-white border-white"
                      : "text-white/40 border-transparent hover:text-white/60"
                  }`}
                >
                  AI clipping
                </button>
                <button
                  onClick={() => setSettingsTab("none")}
                  className={`px-3 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
                    settingsTab === "none"
                      ? "text-white border-white"
                      : "text-white/40 border-transparent hover:text-white/60"
                  }`}
                >
                  Don't clip
                </button>
              </div>

              {settingsTab === "ai" && (
                <div className="space-y-4">
                  {/* Settings row */}
                  <div className="flex items-center gap-x-5 gap-y-3 flex-wrap text-sm">
                    <div className="flex items-center gap-2">
                      <span className="text-white/40 text-xs">Genre</span>
                      <select
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                        className="bg-[#1a1a1a] border border-white/10 rounded-lg px-2 py-1 text-xs text-white"
                      >
                        <option value="auto" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Auto</option>
                        <option value="podcast" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Podcast</option>
                        <option value="gaming" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Gaming</option>
                        <option value="sports" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Sports</option>
                        <option value="education" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Education</option>
                        <option value="interview" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Interview</option>
                        <option value="news" style={{ backgroundColor: "#1a1a1a", color: "white" }}>News</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-white/40 text-xs">Clip Length</span>
                      <select
                        value={clipLength}
                        onChange={(e) => setClipLength(e.target.value)}
                        className="bg-[#1a1a1a] border border-white/10 rounded-lg px-2 py-1 text-xs text-white"
                      >
                        <option value="auto" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Auto (30s–2m)</option>
                        <option value="short" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Short (15–45s)</option>
                        <option value="medium" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Medium (45s–1.5m)</option>
                        <option value="long" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Long (1.5–3m)</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-white/40 text-xs">Clips</span>
                      <select
                        value={String(clipCount)}
                        onChange={(e) => setClipCount(Number(e.target.value))}
                        className="bg-[#1a1a1a] border border-white/10 rounded-lg px-2 py-1 text-xs text-white"
                      >
                        {[3,4,5,6,7,8,9,10].map(n => (
                          <option key={n} value={n} style={{ backgroundColor: "#1a1a1a", color: "white" }}>{n}</option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      <span className="text-white/40 text-xs">Auto hook</span>
                      <button
                        onClick={() => setAutoHook((v) => !v)}
                        className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
                          autoHook ? "bg-green-500" : "bg-white/20"
                        }`}
                      >
                        <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                          autoHook ? "translate-x-4" : "translate-x-0.5"
                        }`} />
                      </button>
                    </div>
                  </div>

                  {/* Moment prompt */}
                  <div>
                    <p className="text-xs text-white/40 mb-1.5">Include specific moments</p>
                    <input
                      type="text"
                      placeholder="Example: find moments when we talked about the best plays"
                      value={momentPrompt}
                      onChange={(e) => setMomentPrompt(e.target.value)}
                      className="w-full bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-400/40 transition-colors"
                    />
                  </div>

                  {/* Subtitle style */}
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                    <button
                      onClick={() => setShowSubtitleConfig((v) => !v)}
                      className="flex items-center gap-2 text-sm text-white/50 hover:text-white/70 transition-colors w-full"
                    >
                      <span>Caption style</span>
                      <span className="ml-1 text-xs text-white/25">
                        ({subtitleStyle.animation === "none" ? "Off" : subtitleStyle.animation === "word_highlight" ? "Word Highlight" : "Line by Line"})
                      </span>
                      <span className="ml-auto text-white/25">{showSubtitleConfig ? "▲" : "▼"}</span>
                    </button>
                    {showSubtitleConfig && (
                      <div className="mt-4">
                        <SubtitleStylePicker style={subtitleStyle} onChange={(style) => { setSubtitleStyle(style); saveCaptionStyle(style); }} sourceFile={file} />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {settingsTab === "none" && (
                <div className="text-center py-6">
                  <p className="text-sm text-white/40">AI clipping disabled.</p>
                  <p className="text-xs text-white/25 mt-1">
                    Upload a file and go to the{" "}
                    <Link href="/uploads" className="text-violet-400 hover:text-violet-300 underline">
                      Uploads page
                    </Link>{" "}
                    to schedule it directly.
                  </p>
                </div>
              )}
            </div>

            {submitError && <p className="text-sm text-red-400">{submitError}</p>}
          </div>
        )}

        {/* Active job progress */}
        {hasActiveJob && (
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6">
            <div className="flex items-center justify-between mb-3">
              <p className="text-sm font-semibold text-white">{stageLabel}</p>
              <span className="text-xs text-white/40 tabular-nums">{Math.round(progress)}%</span>
            </div>
            <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                className={`h-full bg-gradient-to-r ${statusCfg?.color || "from-blue-500 to-purple-500"} transition-all duration-300`}
                style={{ width: `${progress}%` }}
              />
            </div>
            {activeJob?.status === "failed" && activeJob.error && (
              <p className="mt-3 text-sm text-red-400">{activeJob.error}</p>
            )}
            <div className="mt-4 flex gap-2 flex-wrap">
              {(["uploading", "transcribing", "detecting", "cutting"] as const).map((s) => {
                const stages = ["uploading", "transcribing", "detecting", "cutting"];
                const idx = stages.indexOf(s);
                const activeIdx = stages.indexOf(displayStatus as any);
                const done = idx < activeIdx;
                const active = s === displayStatus;
                return (
                  <span key={s} className={`rounded-full px-3 py-1 text-[11px] font-medium border ${
                    done ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                    : active ? "border-violet-400/40 bg-violet-400/10 text-violet-300"
                    : "border-white/10 bg-transparent text-white/20"
                  }`}>
                    {done ? "✓ " : ""}{isLargeJob && s === "uploading" ? "Reading audio…" : STATUS_CONFIG[s].label}
                  </span>
                );
              })}
            </div>
            {finishing && (
              <div className="mt-3 space-y-1 text-center">
                <p className="text-xs text-white/60">Your video stays on your computer, so each clip is cut right here in your browser and then uploaded.</p>
                <p className="text-xs text-white/40">Keep this tab open until your clips are ready.</p>
              </div>
            )}
            {!finishing && activeJob && activeJob.status in GENERATION_COPY && (() => {
              const stage = activeJob.status as GenerationStage;
              const est = generationEstimateSec(stage, activeJob.source_duration_minutes ?? 0, activeJob.clip_count ?? 5);
              // updated_at changes on every stage transition, so it marks when this stage began
              const elapsed = (Date.now() - new Date(activeJob.updated_at).getTime()) / 1000;
              return (
                <div className="mt-3 space-y-1 text-center">
                  <p className="text-xs text-white/60">
                    {isLargeJob && (stage === "pending" || stage === "uploading") ? LARGE_READING_COPY.why : GENERATION_COPY[stage].why}
                  </p>
                  <p className="text-xs text-white/40">
                    {isLargeJob
                      ? LARGE_KEEP_OPEN
                      : isSlow(elapsed, est)
                        ? SLOW_COPY
                        : `This step takes ${formatAbout(est)}. You can leave this page; your clips will be in Projects when they're done.`}
                  </p>
                </div>
              );
            })()}
          </div>
        )}

        {/* Large job whose clips couldn't be cut in this tab — the moments are saved */}
        {finishError && !finishing && (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-5 py-4 flex items-center justify-between gap-4">
            <p className="text-sm text-red-400">
              {finishError.message} Your moments are saved: open the project and pick the video again to finish your clips.
            </p>
            <Link
              href={`/ai-clips/${finishError.jobId}`}
              className="flex-shrink-0 text-sm font-semibold text-red-300 hover:text-red-200 transition-colors"
            >
              Open project →
            </Link>
          </div>
        )}

        {/* Done job — navigate to project page */}
        {activeJob?.status === "done" && !finishing && !(finishError?.jobId === activeJob.id) && (
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 flex items-center justify-between">
            <p className="text-sm text-emerald-400 font-medium">
              ✓ {activeJob.clips_generated} clip{activeJob.clips_generated !== 1 ? "s" : ""} ready
            </p>
            <Link
              href={`/ai-clips/${activeJob.id}`}
              className="text-sm font-semibold text-emerald-400 hover:text-emerald-300 transition-colors"
            >
              View project →
            </Link>
          </div>
        )}

        {/* Projects */}
        {pastJobs.length > 0 && (
          <div>
            <h2 className="text-base font-semibold text-white mb-4">Projects</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {pastJobs.map((job) => (
                <ProjectCard key={job.id} job={job} token={authToken} />
              ))}
            </div>
          </div>
        )}

        {/* Empty state */}
        {pastJobs.length === 0 && !hasActiveJob && planOk === true && (
          <div className="text-center py-12 text-white/20 text-sm">
            Your projects will appear here once you generate your first clips.
          </div>
        )}
      </div>
    </main>
  );
}
