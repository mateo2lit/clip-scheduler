"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/app/login/supabaseClient";
import { UPLOAD_INSTEAD, YOUTUBE_LINK_UNSUPPORTED, isDownloadFailure } from "@/app/ai-clips/waitCopy";
import { SubtitleStyle, DEFAULT_SUBTITLE_STYLE } from "@/app/ai-clips/types";
import { SubtitleStylePicker } from "@/components/ai-clips/SubtitleStylePicker";
import { normaliseTwitchUrl } from "@/lib/aiClips/twitch";
import { MagnifyingGlass, TwitchLogo, CaretRight, CaretDown, FilmStrip, SlidersHorizontal, Sparkle, X, Clock } from "@phosphor-icons/react/dist/ssr";
import { SourceMark } from "@/components/ai-clips/SourceMark";
import { mkvDuration } from "@/lib/aiClips/mkvDuration";
import { stageFile } from "@/lib/aiClips/sourceTransfer";
import { pollJob } from "@/lib/aiClips/pollJob";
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

const NO_AUDIO_MESSAGE = "This video has no sound. AI Clips finds the best moments by listening to what's said, so pick a video with audio.";
/** A large job whose moments are found but whose clips haven't been cut yet. */
function needsLargeFinish(job: AiClipJob): boolean {
  return job.processing_path === "large" && job.status === "done" && (job.result_upload_ids?.length ?? 0) < (job.result_moments_json?.length ?? 0);
}

// ─── Constants ────────────────────────────────────────────────────────────────

const MONTHLY_CREDIT_LIMIT = 300;

// ─── Large-path imports + constants ──────────────────────────────────────────

import { detectCodecCapabilities } from "@/lib/aiClips/codecDetect";
import { probeMp4 } from "@/lib/aiClips/audioExtractor";
import { AppNav } from "@/components/AppNav";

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
    if (/\.mkv$/i.test(file.name)) {
      durationSec=mkvDuration(new Uint8Array(await file.slice(0,2*1024*1024).arrayBuffer()));
      if (!durationSec) throw new Error("Need browser metadata");
    } else ({ durationSec, hasAudio, tracks } = await probeMp4(file));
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

/** The current sign-in token. Supabase renews it about hourly, so long jobs ask again each time. */
async function freshToken(fallback: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? fallback;
}
function formatMinutes(minutes: number): string {
  if (minutes > 0 && minutes < 1) return "Under 1 min";
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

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
  const thumb = useRef<HTMLDivElement>(null);
  const [nearby,setNearby]=useState(false);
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

    let requested=false;
    const observer = new IntersectionObserver(([entry])=>{
      setNearby(entry.isIntersecting);
      if(entry.isIntersecting && !requested){ requested=true; void loadPreview(); }
    },{rootMargin:"150px"});
    if(thumb.current) observer.observe(thumb.current);
    return () => {
      observer.disconnect();
      cancelled = true;
    };
  }, [job.result_upload_ids, job.status, token]);

  return (
    <Link href={`/ai-clips/${job.id}`} prefetch={false} className="group block min-w-0 rounded-2xl focus-visible:outline-violet-400">
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden hover:border-white/20 transition-all">
        <div ref={thumb} className={`relative aspect-video bg-gradient-to-br ${gradient} flex items-center justify-center`}>
          {nearby && previewUrl && job.status === "done" && (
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
                  {needsLargeFinish(job) ? job.result_moments_json?.length : job.clips_generated ?? job.clip_count}
                </div>
                <div className="text-xs text-white/60">{needsLargeFinish(job) ? "moments" : "clips"}</div>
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
                  title="Top pick by story, sound and action"
                >
                  ★ {topScore}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="relative z-10 text-center">
                <X size={24} className="mx-auto text-rose-200 mb-1"/>
                <div className="text-xs text-white/60">{job.error?.startsWith("Cancelled")?"Cancelled":"Failed"}</div>
              </div>
            </>
          )}
        </div>
        <div className="p-3">
          <p className="truncate text-sm font-medium text-white/80 group-hover:text-white transition-colors">
            {needsLargeFinish(job)
              ? "Pick file to finish"
              : job.clips_generated
              ? job.result_titles?.[0] || `${job.clips_generated} clips generated`
              : job.status === "failed"
              ? job.error?.startsWith("Cancelled") ? "Cancelled" : "Generation failed"
              : "Completed"}
          </p>
          <p className="text-xs text-white/60 mt-0.5">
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
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [planOk, setPlanOk] = useState<boolean | null>(null);
  const [creditsUsed, setCreditsUsed] = useState(0);

  // Input state
  const [dragging,setDragging] = useState(false);
  const [loadError,setLoadError] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileDurationMinutes, setFileDurationMinutes] = useState(0);
  const [clipCount, setClipCount] = useState(5);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [showSubtitleConfig, setShowSubtitleConfig] = useState(false);
  const [genre, setGenre] = useState("auto");
  const [clipLength, setClipLength] = useState("auto");
  const [autoHook, setAutoHook] = useState(true);
  const [momentPrompt, setMomentPrompt] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Large-path state
  const [largePathCaps, setLargePathCaps] = useState<import("@/types/aiClipsLarge").CodecCapabilities | null>(null);
  const [largePathRefusal, setLargePathRefusal] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<AiClipJob | null>(null);
  const [pastJobs, setPastJobs] = useState<AiClipJob[]>([]);
  const [pageCursor,setPageCursor] = useState<string|null>(null);
  const [moreBusy,setMoreBusy] = useState(false);
  const [moreError,setMoreError] = useState(false);
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("all");

  async function loadOlder(){
    if(moreBusy || !pageCursor || !authToken) return;
    setMoreBusy(true);
    setMoreError(false);
    try {
      const res=await fetch("/api/ai-clips?before="+encodeURIComponent(pageCursor),{
        headers:{Authorization:"Bearer "+await freshToken(authToken)},
      });
      const json=await res.json();
      if(!res.ok || !json.ok || !Array.isArray(json.data)) throw new Error();
      setPastJobs(list=>{
        const ids=new Set(list.map(j=>j.id));
        return [...list,...json.data.filter((j:AiClipJob)=>!ids.has(j.id) && (j.status==="done" || j.status==="failed"))];
      });
      setPageCursor(json.next??null);
    } catch {setMoreError(true);}
    finally {setMoreBusy(false);}
  }

  const query=search.trim().toLowerCase();
  const projects=pastJobs.filter(j=>{
    if(filter==="finish" && !needsLargeFinish(j)) return false;
    if(filter==="ready" && (j.status!=="done" || needsLargeFinish(j))) return false;
    if(filter==="failed" && j.status!=="failed") return false;
    return !query || j.result_titles?.some(title=>title?.toLowerCase().includes(query)) ||
      new Date(j.created_at).toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric"}).toLowerCase().includes(query);
  });
  // Set when a pasted link couldn't be downloaded and the user chose to upload the file instead.
  const [uploadInsteadFor, setUploadInsteadFor] = useState<string | null>(null);

  const stopPollingRef = useRef<(() => void) | null>(null);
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
        if (job.status === "done" || job.status === "failed") {
          setPastJobs(prev => [job,...prev.filter(j => j.id !== job.id)]);
          setActiveJob(null);
          // The initial balance already includes active jobs. Refresh the total after
          // completion, since the final duration can differ from the estimate.
          void freshToken(token).then(t=>fetch("/api/ai-clips", { headers: { Authorization: "Bearer "+t } }))
            .then(r=>r.json()).then(j=>{
              if(!j.ok) throw new Error();
              setCreditsUsed(j.creditsUsed);
            }).catch(()=>setLoadError(true));
        } else setActiveJob(job);
      },
    );
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) { window.location.href = "/login"; return; }
      if (cancelled) return;

      const token = auth.session.access_token;
      setAuthToken(token);

      const jobsRequest = fetch("/api/ai-clips", { headers: { Authorization: `Bearer ${token}` } }).catch(()=>null);
      try {
        const planRes = await fetch("/api/team/plan", { headers: { Authorization: `Bearer ${token}` } });
        const planJson = await planRes.json();
        if (!planRes.ok || !planJson.plan) throw new Error();
        setPlanOk(planJson.plan === "team" && (planJson.plan_status === "active" || planJson.plan_status === "trialing"));
      } catch { setLoadError(true); }

      try {
        const jobsRes = await jobsRequest;
        if(!jobsRes?.ok) throw new Error();
        const jobsJson = await jobsRes.json();
        if (!jobsJson.ok) throw new Error();
        if (!cancelled) {
          const jobs: AiClipJob[] = jobsJson.data ?? [];
          setCreditsUsed(jobsJson.creditsUsed ?? 0);
          const active = jobs.find((j) => j.status !== "done" && j.status !== "failed");
          const past = jobs.filter((j) => j.status === "done" || j.status === "failed");
          if (active) { setActiveJob(active); startPolling(active.id, token); }
          setPastJobs(past);
          setPageCursor(jobsJson.next??null);
        }
      } catch { setLoadError(true); }

      const fromJobId = new URLSearchParams(window.location.search).get("from");
      if (fromJobId && !cancelled) {
        window.history.replaceState(null, "", "/ai-clips");
        prefillFromJob(fromJobId, token);
      }
    }

    boot();
    return () => { cancelled = true; stopPollingRef.current?.(); };
  }, [startPolling]);

  // Keep the token current while the page stays open; an old one is refused after about an hour.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) setAuthToken(session.access_token);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => { setSubtitleStyle(loadCaptionStyle(DEFAULT_SUBTITLE_STYLE)); }, []);

  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem("ai-start") || "{}");
      if (Number.isInteger(p.clipCount) && p.clipCount >= 3 && p.clipCount <= 10) setClipCount(p.clipCount);
      if (typeof p.genre === "string") setGenre(p.genre);
      if (typeof p.clipLength === "string") setClipLength(p.clipLength);
      if (typeof p.autoHook === "boolean") setAutoHook(p.autoHook);
    } catch {}
  }, []);
  function openProject(id: string) {
    try { localStorage.setItem("ai-start", JSON.stringify({clipCount, genre, clipLength, autoHook})); } catch {}
    router.push("/ai-clips/" + id);
  }

  function handleUrlChange(val: string) {
    setUrlInput(val);
    setUrlError(null);
  }

  // ── File handling ────────────────────────────────────────────────────────

  const selection = useRef(0);
  async function handleFileSelected(selectedFile: File) {
    const serial = ++selection.current;
    setUrlInput(""); setUrlError(null);
    setFile(selectedFile);
    setFileDurationMinutes(0);
    setSubmitError(null);
    setLargePathRefusal(null);
    setLargePathCaps(null);

    const { minutes, useLargePath, failed, hasAudio, tracks } = await readVideoDurationSafe(selectedFile);
    if (selection.current !== serial) return;

    // Refused here, before a job exists, so a file that can't be clipped never uses minutes.
    if (useLargePath && LARGE_ENABLED && hasAudio !== false) {
      const caps = await detectCodecCapabilities(selectedFile, tracks);
      if (selection.current !== serial) return;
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
    setFileDurationMinutes(minutes);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (submitting || hasActiveJob || planOk !== true) return;
    const f = e.dataTransfer.files[0];
    if (f && (f.type.startsWith("video/") || /\.(mp4|mkv|mov)$/i.test(f.name))) { void handleFileSelected(f); }
    else if(f) setSubmitError("Choose an MP4, MOV or MKV video.");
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
      setUrlInput("");

    } catch {}
  }

  // ── Generate from URL ────────────────────────────────────────────────────

  async function handleGenerateFromUrl() {
    if (!authToken || submitting || file || planOk !== true || hasActiveJob || loadError || !creditsRemaining) return;
    setUrlError(null);
    setSubmitError(null);

    const url = urlInput.trim();
    if (!url) { setUrlError("Please enter a URL."); return; }
    if (/^https?:\/\/([a-z]+\.)?(youtube\.com|youtu\.be)/i.test(url)) {
      setUrlError(YOUTUBE_LINK_UNSUPPORTED);
      return;
    }
    const vod = normaliseTwitchUrl(url);
    if (!vod) {
      setUrlError("Paste a Twitch video link like twitch.tv/videos/123456 or upload a file.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/ai-clips/prepare-url", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ source_url: vod, clip_count: clipCount, genre, clip_length: clipLength, auto_hook: autoHook, moment_prompt: momentPrompt }),
      });
      const json = await res.json();
      if (!json.ok) { setSubmitError(json.error || "Failed to start job."); setSubmitting(false); return; }

      openProject(json.jobId);
    } catch {
      setSubmitError("Could not start. Check your connection and try again.");
      setSubmitting(false);
    }
  }

  async function handleGenerateFromFile() {
    if (!file || !authToken || submitting || !fileDurationMinutes) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      const large = largePathCaps?.canExtract;
      const res = await fetch(large ? "/api/ai-clips/prepare-large" : "/api/ai-clips/prepare", {
        method: "POST",
        headers: { Authorization: "Bearer "+authToken, "Content-Type": "application/json" },
        body: JSON.stringify({ clip_count:clipCount, source_duration_minutes:fileDurationMinutes, genre,
          clip_length:clipLength, auto_hook:autoHook, moment_prompt:momentPrompt, notify_email:true }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Could not start.");
      stageFile(json.jobId, {file, minutes:fileDurationMinutes, uploadUrl:json.uploadUrl, chunkUploadToken:json.chunkUploadToken});
      openProject(json.jobId);
    } catch(e: any) {
      setSubmitError(e.message);
      setSubmitting(false);
    }
  }
  const creditsRemaining = Math.max(0, MONTHLY_CREDIT_LIMIT - creditsUsed);
  const wouldExceedLimit = fileDurationMinutes > 0 && creditsUsed + fileDurationMinutes > MONTHLY_CREDIT_LIMIT;
  const hasActiveJob = (!!activeJob && activeJob.status !== "done" && activeJob.status !== "failed");
  // The upload-instead banner has done its job once the new generation starts.
  useEffect(() => { if (hasActiveJob) setUploadInsteadFor(null); }, [hasActiveJob]);

  // ─────────────────────────────────────────────────────────────────────────

  const blocked = submitting || planOk !== true || loadError || !creditsRemaining ||
    (file ? !fileDurationMinutes || wouldExceedLimit || !!largePathRefusal : !urlInput.trim());
  return (
    <main
      className="studio min-h-screen text-white relative overflow-hidden"
      onDragEnter={e=>{if(e.dataTransfer.types.includes("Files"))setDragging(true);}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false);}}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <AppNav />

      <div className="relative z-10 mx-auto max-w-[900px] px-4 sm:px-7 pt-5 sm:pt-10 pb-16 space-y-5">
        <header className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-[32px] leading-tight font-semibold tracking-tight">AI Clips</h1>
            <p className="mt-1.5 text-[15px] text-zinc-400">Turn a long video into short clips you can edit and schedule.</p>
          </div>
          {planOk && <Link href="/settings?tab=subscription" className="flex items-center gap-2 min-h-10 text-sm text-zinc-400 hover:text-white">
            <Clock size={18} className="text-violet-300"/>
            <span><strong className="text-zinc-100 font-medium tabular-nums">{Math.floor(creditsRemaining)} of {MONTHLY_CREDIT_LIMIT} min</strong> left · Team</span>
            <CaretRight size={14}/>
          </Link>}
        </header>
        {loadError && <p role="alert">Couldn’t load your plan or projects. <button className="underline" onClick={()=>location.reload()}>Try again</button></p>}
        {!creditsRemaining && <p role="status">You’ve used this month’s minutes. You can still edit your existing clips.</p>}

        {/* Plan gate */}
        {planOk === false && (
          <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 px-5 py-4">
            <p className="text-sm text-amber-300">
              AI Clips is available on the <strong>Team plan</strong> only.{" "}
              <Link href="/settings?tab=subscription" className="underline">Upgrade →</Link>
            </p>
          </div>
        )}

        {/* A job that just failed */}
        {activeJob?.status === "failed" && (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-5 py-4">
            <p role="alert" className="text-sm text-red-400">{activeJob.error || "Generation failed. Please try again."}</p>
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
          <div className="sheet shadow-2xl p-4 sm:p-6 space-y-5">

            {uploadInsteadFor && (
              <div className="rounded-2xl border border-violet-400/30 bg-violet-400/10 px-4 py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-violet-200">{UPLOAD_INSTEAD.banner}</p>
                  <p className="text-xs text-white/60 mt-0.5 truncate">{uploadInsteadFor}</p>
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
                  <button onClick={() => setUploadInsteadFor(null)} className="text-xs text-white/60 hover:text-white/90" aria-label="Dismiss">
                    ✕
                  </button>
                </div>
              </div>
            )}

            <input ref={fileInputRef} type="file" id="clip-source" accept="video/*,.mkv,.mov" disabled={submitting}
              className="hidden" onChange={e=>{
                const f=e.target.files?.[0];
                if(f) void handleFileSelected(f);
                e.target.value="";
              }}/>
            {file ? <div className="flex gap-3 items-center p-4 rounded-xl bg-violet-400/5 border border-violet-400/25">
              <FilmStrip size={30} className="text-violet-300 shrink-0"/>
              <div className="min-w-0 grow">
                <p className="truncate font-medium">{file.name}</p>
                <p className="text-zinc-400 text-sm mt-1" role="status">
                  {fileDurationMinutes ? formatMinutes(fileDurationMinutes) : "Reading video…"} · {Math.max(0.1,file.size/1048576).toFixed(1)} MB
                </p>
              </div>
              <button className="tool" aria-label="Remove file" disabled={submitting} onClick={()=>{
                ++selection.current; setFile(null); setFileDurationMinutes(0); setSubmitError(null);
                setLargePathRefusal(null);setLargePathCaps(null);
              }}><X size={18}/></button>
            </div> : <>
              <button type="button" className="drop rounded-2xl flex w-full flex-col items-center justify-center text-center px-3 py-4 sm:py-6"
                disabled={submitting} data-active={dragging} onClick={()=>fileInputRef.current?.click()}>
                <SourceMark/>
                <span className="mt-3 text-lg font-semibold tracking-tight">{dragging?"Drop to add your video":"Drop a video here"}</span>
                <span className="mt-1 text-[13px] text-zinc-400">MP4, MOV or MKV</span>
                <span className="quiet mt-4">Browse files</span>
              </button>
              <div className="flex items-center gap-4 text-[13px] text-zinc-400"><div className="flex-1 h-px bg-white/10"/>or paste a Twitch link<div className="flex-1 h-px bg-white/10"/></div>
              <div>
                <div className="relative">
                  <TwitchLogo size={21} weight="fill" className="absolute left-4 top-1/2 -translate-y-1/2 text-violet-400 pointer-events-none"/>
                  <input id="vod-url" aria-label="Twitch VOD link" type="text" inputMode="url" autoCapitalize="none" spellCheck={false} disabled={submitting} placeholder="https://www.twitch.tv/videos/…"
                    value={urlInput} onChange={e=>{handleUrlChange(e.target.value);setSubmitError(null);setLargePathRefusal(null);}}
                    onKeyDown={e=>{if(e.key==="Enter" && !blocked) void handleGenerateFromUrl();}}
                    className="w-full bg-black/25 border border-white/15 rounded-xl pl-12 pr-3 py-3.5 text-sm placeholder-zinc-500 focus:border-violet-400 transition-colors"/>
                </div>
                {urlError && <p role="alert" className="mt-2 text-sm text-red-300">{urlError}</p>}
              </div>
            </>}
            {wouldExceedLimit && <p role="alert" className="text-amber-200 text-sm">This video exceeds the {formatMinutes(creditsRemaining)} you have left this month.</p>}
            {largePathRefusal && <p role="alert" className="text-amber-200 text-sm">{largePathRefusal}</p>}
            {file && largePathCaps && <p className="text-sm text-violet-200">Keep this tab open. We’ll send the audio and cut the clips on this device.</p>}
            <details className="group border-t border-white/10 pt-3">
              <summary className="flex gap-2 items-center min-h-11 text-sm hover:text-white text-zinc-200">
                <SlidersHorizontal size={20} className="text-violet-300"/> Clip options
                <span className="ml-auto text-zinc-400 text-[13px] sm:text-sm">{clipCount} clips · {clipLength === "auto" ? "Auto length" : clipLength}</span>
                <CaretDown size={15} className="group-open:rotate-180"/>
              </summary>
                <div className="space-y-4 py-4">
                  {/* Settings row */}
                  <div className="flex items-center gap-x-5 gap-y-3 flex-wrap text-sm">
                    <div className="flex items-center gap-2">
                      <span className="text-white/60 text-xs">Genre</span>
                      <select
                        aria-label="Genre"
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                        className="bg-[#1a1a1a] border border-white/10 rounded-lg px-2 py-2.5 text-sm text-white"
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
                      <span className="text-white/60 text-xs">Clip Length</span>
                      <select
                        aria-label="Clip length"
                        value={clipLength}
                        onChange={(e) => setClipLength(e.target.value)}
                        className="bg-[#1a1a1a] border border-white/10 rounded-lg px-2 py-2.5 text-sm text-white"
                      >
                        <option value="auto" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Auto (30s–2m)</option>
                        <option value="short" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Short (15–45s)</option>
                        <option value="medium" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Medium (45s–1.5m)</option>
                        <option value="long" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Long (1.5–3m)</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-white/60 text-xs">Clips</span>
                      <select
                        aria-label="Number of clips"
                        value={String(clipCount)}
                        onChange={(e) => setClipCount(Number(e.target.value))}
                        className="bg-[#1a1a1a] border border-white/10 rounded-lg px-2 py-2.5 text-sm text-white"
                      >
                        {[3,4,5,6,7,8,9,10].map(n => (
                          <option key={n} value={n} style={{ backgroundColor: "#1a1a1a", color: "white" }}>{n}</option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      <span className="text-white/60 text-xs">Auto hook</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={autoHook}
                        aria-label="Auto hook"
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
                    <p className="text-xs text-white/60 mb-1.5">Include specific moments</p>
                    <input
                      type="text"
                      placeholder="Example: find moments when we talked about the best plays"
                      aria-label="Include specific moments"
                      value={momentPrompt}
                      onChange={(e) => setMomentPrompt(e.target.value)}
                      className="w-full bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder-white/50 focus:outline-none focus:border-violet-400/40 transition-colors"
                    />
                  </div>

                  {/* Subtitle style */}
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                    <button
                      onClick={() => setShowSubtitleConfig((v) => !v)}
                      className="flex items-center gap-2 text-sm text-white/60 hover:text-white/90 transition-colors w-full"
                    >
                      <span>Caption style</span>
                      <span className="ml-1 text-xs text-white/60">
                        ({subtitleStyle.animation === "none" ? "Off" : subtitleStyle.animation === "word_highlight" ? "Word Highlight" : "Line by Line"})
                      </span>
                      <span className="ml-auto text-white/60">{showSubtitleConfig ? "▲" : "▼"}</span>
                    </button>
                    {showSubtitleConfig && (
                      <div className="mt-4">
                        <SubtitleStylePicker style={subtitleStyle} onChange={(style) => { setSubtitleStyle(style); saveCaptionStyle(style); }} sourceFile={file} />
                      </div>
                    )}
                  </div>
                </div>
            </details>

            <button className="action w-full !min-h-12" disabled={blocked} onClick={file?handleGenerateFromFile:handleGenerateFromUrl}>
              {submitting ? "Starting…" : <><Sparkle weight="fill" size={19}/>Generate clips</>}
            </button>
            {submitError && <p role="alert" className="text-sm text-red-400">{submitError}</p>}
          </div>
        )}

        {hasActiveJob && activeJob && (
          <Link className="block rounded-2xl bg-violet-500/10 border border-violet-400/30 p-5 text-violet-200" href={"/ai-clips/"+activeJob.id}>
            Video in progress · Open project →
          </Link>
        )}
        {!file && !hasActiveJob && <p className="text-center text-[13px] text-zinc-400">
          {LARGE_ENABLED ? "For videos over 30 minutes or 1 GB, use MP4 or MOV with H.264 video and AAC audio." : "Upload a video up to 30 minutes and 1 GB."}
        </p>}
        {/* Projects */}
        {pastJobs.length > 0 && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="text-base font-semibold text-white">Projects</h2>
              {(pastJobs.length>3 || pageCursor) && <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                <label className="relative flex-1 min-w-36">
                  <MagnifyingGlass className="absolute left-3 top-3 text-zinc-400" size={17}/>
                  <input type="search" aria-label="Search loaded projects" placeholder="Title or date" value={search}
                    onChange={e=>setSearch(e.target.value)} className="text-sm w-full bg-white/5 border border-white/10 rounded-xl h-11 pl-9 pr-2"/>
                </label>
                <select className="bg-zinc-900 text-sm px-3 rounded-xl border border-white/10 h-11" aria-label="Filter projects"
                  value={filter} onChange={e=>setFilter(e.target.value)}>
                  <option value="all">All projects</option>
                  <option value="ready">Ready</option>
                  <option value="finish">To finish</option>
                  <option value="failed">Stopped</option>
                </select>
              </div>}
            </div>
            {(query || filter!=="all") && <p role="status" className="mb-4 text-sm text-zinc-400">
              {projects.length ? projects.length+" of "+pastJobs.length+" loaded projects" : "No matching projects"+(pageCursor?" on this page.":".")}
              <button className="text-violet-300 ml-2 hover:underline" onClick={()=>{setSearch("");setFilter("all");}}>Clear filters</button>
            </p>}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
              {projects.map((job) => (
                <ProjectCard key={job.id} job={job} token={authToken} />
              ))}
            </div>
            {pageCursor && <div className="mt-6 text-center">
              {moreError && <p role="alert" className="text-sm mb-2 text-amber-200">Couldn’t load older projects. Please try again.</p>}
              <button type="button" disabled={moreBusy} onClick={loadOlder} className="text-sm rounded-xl border border-white/15 px-4 min-h-11 hover:bg-white/5 disabled:opacity-50">
                {moreBusy?"Loading…":"Load older projects"}
              </button>
            </div>}
          </div>
        )}

      </div>
    </main>
  );
}
