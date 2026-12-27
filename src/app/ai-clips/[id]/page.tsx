"use client";

import { BatchSchedule } from "@/components/ai-clips/BatchSchedule";
import { ClipEditor, FacecamControls } from "@/components/ai-clips/ClipEditor";
import { boundedSplit, visibleWords, DEFAULT_SPLIT, type ClipEdit, type Split } from "@/lib/aiClips/postSlots";
import { CONVERT_MODE_OPTIONS } from "@/app/ai-clips/types";
import { useEffect, useRef, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { releaseFile, sendFile, transferFor } from "@/lib/aiClips/sourceTransfer";
import { formatAbout, generationEstimateSec, RENDER_WHY, UPLOAD_INSTEAD, isDownloadFailure } from "@/app/ai-clips/waitCopy";
import { SubtitleStyle, DEFAULT_SUBTITLE_STYLE, DEFAULT_CONVERT_MODE, type ConvertMode } from "@/app/ai-clips/types";

import { SubtitleStylePicker } from "@/components/ai-clips/SubtitleStylePicker";
import { ClipStyleBox } from "@/components/ai-clips/ClipStyleBox";
import { AppNav } from "@/components/AppNav";
import { Modal } from "@/components/Modal";
import { ClipCard, viralityTier, type DownloadInfo } from "@/components/ai-clips/ClipCard";
import { CaretLeft, CaretRight, X as XIcon } from "@phosphor-icons/react/dist/ssr";
import type { FinishProgress } from "@/lib/aiClips/finishLargeJob";
import { pollJob } from "@/lib/aiClips/pollJob";
import { VolumeControl } from "@/components/ai-clips/VolumeControl";
import { DEFAULT_PREVIEW_VOLUME, loadPreviewVolume, playerVolume, savePreviewVolume, type PreviewVolume } from "@/app/ai-clips/previewVolume";
import { loadCaptionStyle, saveCaptionStyle } from "@/app/ai-clips/captionStylePref";
import { loadHasDragged, loadVideoShape, saveHasDragged, saveVideoShape } from "@/app/ai-clips/clipPrefs";

type AiClipJobStatus =
  | "pending" | "uploading" | "transcribing" | "detecting" | "cutting" | "done" | "failed";

type MomentResult = {
  index: number;
  upload_id?: string;
  media_start?: number;
  media_end?: number;
  start_sec: number;
  end_sec: number;
  title?: string;
  hook_title?: string;
  score?: number;
  reason?: string;
};

type AiClipJob = {
  id: string;
  team_id?: string;
  canCancel?: boolean;
  clip_count: number;
  source_duration_minutes: number;
  status: AiClipJobStatus;
  processing_path?: "small" | "large";
  clips_generated: number | null;
  result_upload_ids: string[] | null;
  result_titles: string[] | null;
  result_subtitles: any[] | null;
  result_moments_json?: MomentResult[] | null;
  error: string | null;
  created_at: string;
};

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  pending:      { label: "Sending video",                color: "from-blue-500 to-purple-500" },
  uploading:    { label: "Preparing video…",    color: "from-blue-500 to-purple-500" },
  transcribing: { label: "Transcribing audio…",   color: "from-blue-500 to-purple-500" },
  detecting:    { label: "Finding best moments…", color: "from-violet-500 to-purple-500" },
  cutting:      { label: "Cutting clips…",        color: "from-blue-500 to-purple-500" },
  done:         { label: "Done",                  color: "from-emerald-400 to-teal-400" },
  failed:       { label: "Failed",                color: "from-red-500 to-rose-500" },
};

function formatMinutes(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

/** The current sign-in token. Supabase renews it about hourly, so long jobs ask again each time. */
async function freshToken(fallback: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? fallback;
}

// ── Main Page ────────────────────────────────────────────────────────────────

export default function AiClipProjectPage() {
  const params = useParams();
  const jobId = params.id as string;

  const [authToken, setAuthToken] = useState<string | null>(null);
  const [job, setJob] = useState<AiClipJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subtitleStyle, setSubtitleStyleState] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  // Starts from the look picked on the AI Clips page, and remembers changes for the next project
  useEffect(() => { setSubtitleStyleState(loadCaptionStyle(DEFAULT_SUBTITLE_STYLE)); }, []);
  const setSubtitleStyle = useCallback((next: SubtitleStyle | ((s: SubtitleStyle) => SubtitleStyle)) => {
    setSubtitleStyleState((prev) => {
      const style = typeof next === "function" ? next(prev) : next;
      saveCaptionStyle(style);
      return style;
    });
  }, []);
  // Titles picked for one clip. The shared style's title text is for the clips that have none of their own.

  const [localStyles,setLocalStyles] = useState<Record<number,SubtitleStyle>>({});
  const [modes,setModes] = useState<Record<number,ConvertMode>>({});
  const [edits,setEdits] = useState<Record<number,ClipEdit>>({});
  const [hidden,setHidden] = useState<number[]>([]);
  const [selection,setSelection] = useState<number[]>([]);
  const [batchBusy,setBatchBusy] = useState(false);
  const [split,setSplit] = useState<Split>(DEFAULT_SPLIT);
  const [splitOn,setSplitOn] = useState(false);
  const splitRevision = useRef(0);
  const pendingSave = useRef<ReturnType<typeof setTimeout>>();
  const prefKey = "ai-split-"+job?.team_id;
  useEffect(()=>{
    if(!job?.team_id || !authToken) return;
    let current = true;
    const revision = splitRevision.current;
    fetch("/api/ai-clips/layout",{headers:{Authorization:"Bearer "+authToken}})
      .then(res=>res.json()).then(json=>{
        if (current && json.layout && revision===splitRevision.current){
          setSplit(boundedSplit(json.layout.boxes)); setSplitOn(json.layout.on===true);
        }
      }).catch(()=>{});
    try {
      const saved = JSON.parse(localStorage.getItem(prefKey) || "{}");
      setSplit(boundedSplit(saved.boxes)); setSplitOn(!!saved.on);
      setHidden(JSON.parse(localStorage.getItem("ai-hidden-"+jobId) || "[]"));
    } catch {}
    return ()=>{current=false;};
  },[prefKey,jobId,job?.team_id,authToken]);
  function saveSplit(boxes:Split,on:boolean) {
    setSplit(boxes); setSplitOn(on);
    splitRevision.current++;
    clearTimeout(pendingSave.current);
    pendingSave.current=setTimeout(()=>{
      void fetch("/api/ai-clips/layout",{method:"POST",headers:{Authorization:"Bearer "+authToken,"Content-Type":"application/json"},
        body:JSON.stringify({boxes,on,teamId:job?.team_id})}).catch(()=>{});
    },450);
    try {localStorage.setItem(prefKey,JSON.stringify({boxes,on}));} catch {}
  }
  function hide(next:number[]){
    setHidden(next);
    setSelection(prev=>prev.filter(i=>!next.includes(i)));
    try {localStorage.setItem("ai-hidden-"+jobId,JSON.stringify(next));} catch {}
  }
  function original(i:number):ClipEdit|undefined {
    const m=momentFor(i);
    if(!m) return;
    const base=m.media_start ?? m.start_sec;
    return {start:Math.max(0,m.start_sec-base),end:m.end_sec-base,words:job?.result_subtitles?.[i] ?? []};
  }
  function duration(i:number) {
    const m=momentFor(i);
    return m ? (m.media_end ?? m.end_sec)-(m.media_start ?? m.start_sec) : 0;
  }
  function editFor(i:number) {
    return edits[i] ?? (momentFor(i)?.media_start != null ? original(i) : undefined);
  }
  function wordsFor(i:number) {
    const edit=editFor(i);
    return edit ? visibleWords(edit) : job?.result_subtitles?.[i] ?? [];
  }
  const modeFor=(i:number)=>modes[i] ?? convertMode;
  const clipStyle=(i:number):SubtitleStyle=>({
    ...(localStyles[i] ?? subtitleStyle),
    edit:editFor(i),split:splitOn && modeFor(i)==="portrait_blur"?split:undefined,
  });
  const changeClipStyle=(i:number,next:SubtitleStyle)=>{
    const {edit,split,...clean}=next;
    setLocalStyles(prev=>({...prev,[i]:clean}));
  };
  const [volume, setVolumeState] = useState<PreviewVolume>(DEFAULT_PREVIEW_VOLUME);
  useEffect(() => { setVolumeState(loadPreviewVolume()); }, []);
  const setVolume = useCallback((next: PreviewVolume) => { setVolumeState(next); savePreviewVolume(next); }, []);
  const [convertMode, setConvertModeState] = useState<ConvertMode>(DEFAULT_CONVERT_MODE);
  useEffect(() => { setConvertModeState(loadVideoShape()); }, []);
  const setConvertMode = useCallback((next: ConvertMode) => { setConvertModeState(next); saveVideoShape(next); }, []);
  // Until the captions have been dragged once in this browser, the first clip says they can be
  const [hasDragged, setHasDragged] = useState(true);
  useEffect(() => { setHasDragged(loadHasDragged()); }, []);
  const rememberDragged = useCallback(() => { setHasDragged(true); saveHasDragged(); }, []);
  const [previewClipIndex, setPreviewClipIndex] = useState<number | null>(null);
  // Tracks last non-null previewClipIndex so modal ClipCard stays mounted during close (preserves download state)
  const [modalIndex, setModalIndex] = useState(0);
  const [downloadInfo, setDownloadInfo] = useState<DownloadInfo>(null);

  // Large path: the video never left the user's computer, so its clips are cut in
  // this tab once they pick the file (normally the AI Clips page does it right away).
  const [finishing, setFinishing] = useState<FinishProgress | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stopPollingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) { window.location.href = "/login?redirect="+encodeURIComponent("/ai-clips/"+jobId); return; }
      if (cancelled) return;

      const token = auth.session.access_token;
      setAuthToken(token);

      try {
        const res = await fetch(`/api/ai-clips/${jobId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (!json.ok) { setError(json.error || "Job not found."); setLoading(false); return; }
        if (cancelled) return;
        setJob(json.job);
        setLoading(false);

        const s = json.job?.status;
        if (s && s !== "done" && s !== "failed") startPolling(token);
      } catch {
        setError("Failed to load project.");
        setLoading(false);
      }
    }

    boot();
    return () => { cancelled = true; stopPollingRef.current?.(); };
  }, [jobId]);

  // Keep the token current while the page stays open; an old one is refused after about an hour.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) setAuthToken(session.access_token);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (previewClipIndex !== null) setModalIndex(previewClipIndex);
  }, [previewClipIndex]);

  function startPolling(token: string) {
    stopPollingRef.current?.();
    stopPollingRef.current = pollJob<AiClipJob>(
      async () => {
        const res = await fetch(`/api/ai-clips/${jobId}`, { headers: { Authorization: `Bearer ${await freshToken(token)}` } });
        const json = await res.json();
        return json.ok && json.job ? json.job : null;
      },
      setJob,
    );
  }

  const cutController = useRef<AbortController | null>(null);
  async function finishWithFile(file: File) {
    if (!job || !authToken || finishing) return;
    setFinishError(null);
    setFinishing({ phase: "cutting", clip: 1, total: job.result_moments_json?.length || 1 });
    try {
      const { finishLargeJob } = await import("@/lib/aiClips/finishLargeJob");
      const controller = new AbortController();
      cutController.current = controller;
      await finishLargeJob(file, job, () => freshToken(authToken), setFinishing, async () => {
        const res = await fetch("/api/ai-clips/"+jobId, { headers: { Authorization:"Bearer "+await freshToken(authToken) } });
        const json = await res.json();
        if (json.ok) setJob(json.job);
      },controller.signal);
      const res = await fetch(`/api/ai-clips/${jobId}`, { headers: { Authorization: `Bearer ${authToken}` } });
      const json = await res.json();
      if (json.ok && json.job) setJob(json.job);
    } catch (e: any) {
      if (cutController.current?.signal.aborted) { setFinishError("Paused. Pick your file again to resume."); return; }
      setFinishError(
        e?.name === "NotReadableError"
          ? "Your browser lost access to the video file. Make sure it's saved on this computer, then pick it again."
          : e?.message || "Cutting your clips failed. Please try again.",
      );
    } finally {
      setFinishing(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const [now, setNow] = useState(0);
  const [cancelError, setCancelError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const transfer = transferFor(jobId);
  const autoCut = useRef("");
  const localWork = !!finishing || (!!transfer && job?.status !== "failed" && job?.status !== "done");
  useEffect(() => {
    if (!job || !authToken) return;
    if (job.status === "failed") releaseFile(jobId);
    if (job.status === "pending" && transfer) void sendFile(jobId, authToken);
    if (job.status === "done") {
      if ((job.result_upload_ids?.length ?? 0) >= (job.result_moments_json?.length ?? 0)) releaseFile(jobId);
      else if (job.processing_path === "large" && transfer && autoCut.current !== jobId) {
        autoCut.current = jobId;
        void finishWithFile(transfer.file);
      }
    }
  }, [job, authToken, jobId]);
  useEffect(() => {
    if (!localWork) return;
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, [localWork]);
  async function cancel() {
    if (cancelling || !authToken) return;
    setCancelling(true);
    setCancelError("");
    try {
      const res = await fetch("/api/ai-clips/"+jobId+"/cancel", { method:"POST",
        headers: {Authorization: "Bearer "+await freshToken(authToken)} });
      if (!res.ok) throw new Error();
      releaseFile(jobId);
      stopPollingRef.current?.();
      setJob(prev => prev && {...prev, status:"failed", error:"Cancelled. No minutes used."});
    } catch { setCancelError("Could not cancel. Refresh to check the project and try again."); }
    finally { setCancelling(false); }
  }

  useEffect(() => {
    if (!localWork) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [localWork]);

  function handleScheduled(uploadId: string, title: string, render?: { burnJobId: string; sourceUploadId: string }) {
    const q = new URLSearchParams({ uploadId, title });
    // Captions still rendering: the scheduling screen previews the source clip and shows progress
    if (render) { q.set("renderJob", render.burnJobId); q.set("sourceUploadId", render.sourceUploadId); }
    window.location.href = `/uploads?${q.toString()}`;
  }

  /**
   * Moment metadata is keyed by `index` rather than array position — a job written
   * before scoring shipped has no moments at all, and the large path writes them in
   * its own order.
   */
  function momentFor(i: number): MomentResult | undefined {
    const moments = job?.result_moments_json;
    if (!Array.isArray(moments)) return undefined;
    return moments.find(m=>m.upload_id && m.upload_id === job?.result_upload_ids?.[i]) ?? moments.find((m) => m?.index === i);
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-[#050505] text-white flex items-center justify-center">
        <div className="h-6 w-6 rounded-full border-2 border-violet-400/30 border-t-violet-400 animate-spin" />
      </main>
    );
  }

  if (error || !job) {
    return (
      <main className="min-h-screen bg-[#050505] text-white flex flex-col items-center justify-center gap-4">
        <p className="text-red-400">{error || "Project not found."}</p>
        <Link href="/ai-clips" className="text-violet-400 hover:text-violet-300 text-sm">← Back to AI Clips</Link>
      </main>
    );
  }

  const large = job.processing_path === "large";
  const sending = job.status === "pending" || (large && job.status === "uploading");
  const stage = sending ? "pending" : job.status;
  const steps = large ? ["pending","transcribing","detecting","cutting"] : ["pending","uploading","transcribing","detecting","cutting"];
  const pct = transfer?.progress ?? 0;
  const estimate = sending
    ? transfer?.started && pct >= 3 && pct < 100 && now > transfer.started
      ? formatAbout((now-transfer.started)/1000 * (100-pct)/pct) + " left to send" : ""
    : stage === "uploading" ? "Usually 1–2 min to start. Long Twitch videos can take longer."
    : stage === "transcribing" || stage === "cutting" || stage === "detecting"
      ? "Typical time for this step · "+formatAbout(generationEstimateSec(stage, job.source_duration_minutes, job.clip_count)) : "";
  const statusCfg = STATUS_CONFIG[stage];
  const isProcessing = job.status !== "done" && job.status !== "failed";
  // Large job with moments but no clips yet: they get cut from the user's file in the browser.
  const awaitingCut = job.processing_path === "large" && job.status === "done" && (job.result_upload_ids?.length ?? 0) < (job.result_moments_json?.length ?? 0);

  return (
    <main className="min-h-screen bg-[#050505] text-white relative">
      <AppNav confirmLeave={() => !localWork || confirm("This video still needs your file. Leave the project?")} />

      <div className="relative z-10 mx-auto max-w-6xl px-6 pt-8 pb-16 space-y-6">
        <Link href="/ai-clips" className="inline-flex min-h-[40px] items-center gap-1.5 text-sm text-white/60 hover:text-white/90 transition-colors">
          <CaretLeft className="w-4 h-4" weight="bold" />
          All projects
        </Link>

        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="rounded-full border border-violet-400/30 bg-violet-400/10 px-3 py-1 text-xs font-medium text-violet-300">
                ✨ AI Clips
              </span>
              <span className={`rounded-full px-3 py-1 text-xs font-medium border ${
                job.status === "done"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : job.status === "failed"
                  ? "border-red-500/30 bg-red-500/10 text-red-400"
                  : "border-violet-400/30 bg-violet-400/10 text-violet-300 animate-pulse"
              }`}>
                {awaitingCut ? "Ready to cut" : statusCfg?.label || job.status}
              </span>
            </div>
            <h1 className="text-2xl font-semibold text-white">
              {awaitingCut
                ? (job.result_upload_ids?.length ?? 0)+" of "+job.result_moments_json?.length+" clips ready"
                : job.clips_generated
                ? `${job.clips_generated} clip${job.clips_generated !== 1 ? "s" : ""} ready`
                : isProcessing ? "Generating clips…" : "Project"}
            </h1>
            {job.source_duration_minutes > 0 && (
              <p className="text-sm text-white/60 mt-1">
                {formatMinutes(job.source_duration_minutes)} source ·{" "}
                {new Date(job.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
              </p>
            )}
          </div>
        </div>

        {/* Processing progress */}
        {isProcessing && (
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6">
            <div className="flex items-center justify-between gap-3">
              <p role="status" className="font-semibold">{sending && large ? "Reading audio" : statusCfg?.label}
                {job.status === "cutting" && " · "+(job.result_upload_ids?.length ?? 0)+" saved"}
                {sending && transfer && " · "+pct+"%"}
              </p>
              {job.canCancel && <button disabled={cancelling} onClick={cancel} className="border border-white/20 rounded-xl px-4 py-2 text-sm hover:bg-white/10">{cancelling ? "Cancelling…" : "Cancel"}</button>}
            </div>
            {sending && transfer && <progress aria-label="File progress" value={pct} max={100} className="w-full accent-violet-400"/>}
            <ol className="grid gap-2 mt-4 sm:grid-cols-5">
              {steps.map((key,i) => {
                const done = i < steps.indexOf(stage);
                return <li key={key} aria-current={key === stage ? "step" : undefined}
                  className={"border-t-2 pt-2 text-xs "+(done ? "border-emerald-500 text-emerald-300" : key === stage ? "border-violet-400 text-white" : "border-white/10 text-white/60")}>
                  {done && "✓ "}{key === "pending" && large ? "Send audio" : STATUS_CONFIG[key].label.replace("…","")}
                </li>;
              })}
            </ol>
            <p className="text-sm text-white/70 mt-4">{estimate}</p>
            <p className="text-sm text-violet-200 mt-2">{sending
              ? transfer ? "Keep this tab open while we send "+(large ? "the audio." : "your video.") : "Keep the original upload tab open. If it closed, cancel and restart the upload."
              : large ? "Keep this project open to cut clips automatically. If you leave, reopen it and pick the same file to finish."
              : "You can close this page. Open AI Clips to see your results."}</p>
            {(cancelError || transfer?.error) && <p className="mt-2 text-red-300" role="alert">{cancelError || transfer?.error}</p>}
          </div>
        )}

        {/* Failed */}
        {job.status === "failed" && (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-5 py-4">
            <p className="text-sm text-red-400">{job.error || "This job failed. Please try again from the AI Clips page."}</p>
            {isDownloadFailure(job.error) && (
              <Link
                href={`/ai-clips?from=${job.id}`}
                className="mt-3 inline-block rounded-xl bg-gradient-to-r from-violet-500 to-purple-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-90 transition-opacity"
              >
                {UPLOAD_INSTEAD.button}
              </Link>
            )}
            <Link href="/ai-clips" className="text-xs text-red-300 hover:text-red-200 transition-colors mt-2 block">
              ← Back to AI Clips
            </Link>
          </div>
        )}

        {/* Large path, clips not cut yet: pick the video again and they're cut here */}
        {awaitingCut && job.result_moments_json && (() => {
          const moments = job.result_moments_json;
          const pct = finishing
            ? Math.round(100 * (finishing.phase === "saving"
                ? 1
                : (finishing.clip - 1 + (finishing.phase === "uploading" ? finishing.fraction ?? 0 : 0)) / finishing.total))
            : 0;
          return (
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void finishWithFile(f);
                }}
              />
              {finishing ? (
                <>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-white">
                      {finishing.phase === "saving"
                        ? "Saving your clips…"
                        : finishing.phase === "cutting"
                          ? `Cutting clip ${finishing.clip} of ${finishing.total}…`
                          : `Uploading clip ${finishing.clip} of ${finishing.total}${finishing.fraction ? ` (${Math.round(finishing.fraction * 100)}%)` : ""}…`}
                    </p>
                    <span className="text-xs text-white/60 tabular-nums">{pct}%</span>
                  </div>
                  <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-violet-500 to-purple-500 transition-all duration-300" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-xs text-white/60 text-center">
                    <button className="underline mr-3" onClick={()=>cutController.current?.abort()}>Pause</button> Your video stays on your computer, so each clip is cut right here in your browser and then uploaded. Keep this tab open.
                  </p>
                </>
              ) : (
                <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-white">Finish your {moments.length} clips</p>
                    <p className="text-xs text-white/60 mt-1">
                      The moments are ready. Clips are cut from your video right here in your browser, so pick the same video file
                      and we&apos;ll cut them all. The video itself isn&apos;t uploaded, only the clips.
                    </p>
                  </div>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex-shrink-0 rounded-xl bg-gradient-to-r from-violet-500 to-purple-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-90 transition-opacity"
                  >
                    Pick video file
                  </button>
                </div>
              )}
              {finishError && <p role="alert" className="text-xs text-red-400">{finishError}</p>}
              <ol className="space-y-1.5">
                {moments.map((m) => (
                  <li key={m.index} className="flex items-center gap-3 text-xs text-white/60">
                    <span className="w-5 text-white/60 tabular-nums">{m.index + 1}.</span>
                    <span className="flex-1 truncate">{m.title ?? `Clip ${m.index + 1}`}</span>
                    <span className="text-white/60 tabular-nums">
                      {new Date(m.start_sec * 1000).toISOString().slice(11, 19).replace(/^00:/, "")} · {Math.round(m.end_sec - m.start_sec)}s
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          );
        })()}

        {/* Small-path clips */}
        {(job.status === "done" || job.status === "cutting") && !!job.result_upload_ids?.length && authToken && (
          <>
            <details className="group">
              <summary className="cursor-pointer py-3 px-4 border border-white/10 rounded-xl text-sm text-violet-200 mb-3 hover:bg-white/5">
                Clip style · {convertMode === "portrait_blur" ? "9:16 Blur" : "Custom layout"} · {subtitleStyle.animation === "none" ? "No captions" : "Captions on"}
              </summary>
              <ClipStyleBox style={subtitleStyle} onChange={setSubtitleStyle} shape={convertMode} onShape={setConvertMode} />
            </details>

            {convertMode==="portrait_blur" && <div className="space-y-3">
              <label className="flex gap-2 text-sm"><input type="checkbox" checked={splitOn} onChange={e=>saveSplit(split,e.target.checked)}/>Facecam above gameplay</label>
              {splitOn && <FacecamControls split={split} change={next=>saveSplit(next,true)}/>}
            </div>}
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <button disabled={batchBusy} onClick={()=>setSelection(selection.length ? [] :
                job.result_upload_ids!.map((_,i)=>i).filter(i=>!hidden.includes(i)).sort((a,b)=>(momentFor(b)?.score??0)-(momentFor(a)?.score??0)))}>
                {selection.length?"Clear selection":"Select all"}</button>
              {!!hidden.length && <button onClick={()=>hide([])}>Show {hidden.length} hidden</button>}
              <p className="text-xs text-white/60">Ranked by the moment, story and sound. Scores don’t predict views.</p>
            </div>
            {!!selection.length && <BatchSchedule token={authToken} jobId={job.id} onBusy={setBatchBusy} items={selection.map(i=>({
              index:i,id:job.result_upload_ids![i],title:clipStyle(i).titleText || job.result_titles?.[i] || "Clip "+(i+1),
              mode:modeFor(i),style:clipStyle(i)
            }))}/>}
            <div className="flex justify-end">
              <VolumeControl volume={volume} onChange={setVolume} />
            </div>

            {/* Clips grid */}
            <div className="grid justify-items-center gap-5 sm:justify-items-start" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(185px, 1fr))" }}>
              {job.result_upload_ids.map((uploadId,i)=>({uploadId,i})).sort((a,b)=>(momentFor(b.i)?.score ?? 0)-(momentFor(a.i)?.score ?? 0)).filter(({i})=>!hidden.includes(i)).map(({uploadId,i}) => (
                <article key={uploadId} className="space-y-2 w-[185px]">
                  <div className="flex justify-between text-xs">
                    <label className="flex gap-2 items-center"><input type="checkbox" disabled={batchBusy} checked={selection.includes(i)}
                      onChange={e=>setSelection(e.target.checked?[...selection,i]:selection.filter(k=>k!==i))}/>Select</label>
                    <button className="text-white/70" disabled={batchBusy} onClick={()=>hide([...hidden,i])}>Hide</button>
                  </div>
                <ClipCard
                  index={i}
                  uploadId={uploadId}
                  title={job.result_titles?.[i] ?? `Clip ${i + 1}`}
                  score={momentFor(i)?.score}
                  reason={momentFor(i)?.reason}
                  subtitleWords={wordsFor(i)}
                  subtitleStyle={clipStyle(i)}
                  jobId={job.id}
                  token={authToken}
                  convertMode={modeFor(i)}
                  onScheduled={handleScheduled}
                  onStyleChange={(updates) => changeClipStyle(i, {...clipStyle(i),...updates})}
                  dragHint={i === 0 && !hasDragged}
                  onDragged={rememberDragged}
                  onExpand={() => setPreviewClipIndex(i)}
                  volume={playerVolume(volume)}
                />
                  <p className="text-xs text-white/70 break-words">{momentFor(i)?.reason}</p>
                  <button className="rounded-lg w-full py-2 text-sm bg-violet-500/15 text-violet-200" onClick={()=>setPreviewClipIndex(i)}>Edit clip</button>
                </article>
              ))}
            </div>

            <p className="text-xs text-white/60 text-center">
              Click a clip to play · "Post" schedules to your connected accounts
            </p>
          </>
        )}
      </div>

      {/* Large preview modal — always mounted once job is done so ClipCard download state survives close */}
      {(job.status === "done" || job.status === "cutting") && !!job.result_upload_ids?.length && authToken && (() => {
        // Use previewClipIndex when open, fall back to modalIndex when closed so ClipCard stays mounted
        const mi = previewClipIndex ?? modalIndex;
        return (
          <Modal
            labelledBy="clip-preview-title"
            open={previewClipIndex !== null}
            onClose={() => setPreviewClipIndex(null)}
            className="max-w-[280px] md:max-w-[710px]"
          >
            <div className="mb-2 flex items-center justify-between">
              <h2 id="clip-preview-title" className="text-sm font-medium text-white/80">Clip {mi + 1}</h2>
              <button
                onClick={() => setPreviewClipIndex(null)}
                className="-mr-2 flex min-h-[40px] items-center gap-1 px-2 text-sm text-white/70 hover:text-white transition-colors"
              >
                <XIcon className="w-4 h-4" weight="bold" />
                Close
              </button>
            </div>
            <div className="flex flex-col gap-5 md:flex-row md:items-start">

              {/* Left: clip card + nav */}
              <div className="flex flex-col items-center gap-3 flex-shrink-0">
                <ClipCard
                  key={`modal-${mi}`}
                  index={mi}
                  uploadId={job.result_upload_ids[mi]}
                  title={job.result_titles?.[mi] ?? `Clip ${mi + 1}`}
                  score={momentFor(mi)?.score}
                  reason={momentFor(mi)?.reason}
                  subtitleWords={wordsFor(mi)}
                  subtitleStyle={clipStyle(mi)}
                  jobId={job.id}
                  token={authToken}
                  convertMode={modeFor(mi)}
                  onScheduled={(uid, t, render) => { handleScheduled(uid, t, render); setPreviewClipIndex(null); }}
                  onStyleChange={(updates) => changeClipStyle(mi, {...clipStyle(mi),...updates})}
                  onDragged={rememberDragged}
                  onDownloadChange={setDownloadInfo}
                  cardWidth={280}
                  visible={previewClipIndex !== null}
                  volume={playerVolume(volume)}
                />
                <VolumeControl volume={volume} onChange={setVolume} />

                {/* Why this clip scored what it did, plus the AI's suggested hook */}
                {(() => {
                  const moment = momentFor(mi);
                  if (!moment?.reason && !moment?.hook_title) return null;
                  const tier = typeof moment.score === "number" ? viralityTier(moment.score) : null;
                  return (
                    <div className="w-[280px] rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2.5">
                      {moment.reason && (
                        <div>
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="text-[9px] uppercase tracking-wider text-white/60">Why this clip</span>
                            {tier && (
                              <span className="text-[9px] font-semibold text-white/60">
                                {tier.label} · {moment.score}/100
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] leading-relaxed text-white/55">{moment.reason}</p>
                        </div>
                      )}
                      {moment.hook_title && (
                        <div className="flex items-start gap-2 border-t border-white/[0.06] pt-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="text-[9px] uppercase tracking-wider text-white/60 mb-0.5">Suggested hook</div>
                            <p className="text-[11px] font-medium text-white/75 break-words">{moment.hook_title}</p>
                          </div>
                          <button
                            onClick={() => changeClipStyle(mi, { ...clipStyle(mi), titleEnabled: true, titleText: moment.hook_title! })}
                            className="flex-shrink-0 rounded-md border border-violet-400/30 bg-violet-500/15 px-2 py-1 text-[10px] font-medium text-violet-200 hover:bg-violet-500/25 transition-colors"
                          >
                            Use as title
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Prev / next */}
                {job.result_upload_ids.length > 1 && (
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setPreviewClipIndex((i: number | null) => i === null || i === 0 ? (job.result_upload_ids!.length - 1) : i - 1)}
                      aria-label="Previous clip"
                      className="w-10 h-10 md:w-8 md:h-8 rounded-full bg-white/10 border border-white/20 flex items-center justify-center text-white/60 hover:text-white hover:bg-white/20 transition-colors"
                    >
                      <CaretLeft className="w-4 h-4" weight="bold" />
                    </button>
                    <span className="text-xs text-white/60 tabular-nums">
                      {mi + 1} / {job.result_upload_ids.length}
                    </span>
                    <button
                      onClick={() => setPreviewClipIndex((i: number | null) => i === null ? 0 : (i + 1) % job.result_upload_ids!.length)}
                      aria-label="Next clip"
                      className="w-10 h-10 md:w-8 md:h-8 rounded-full bg-white/10 border border-white/20 flex items-center justify-center text-white/60 hover:text-white hover:bg-white/20 transition-colors"
                    >
                      <CaretRight className="w-4 h-4" weight="bold" />
                    </button>
                  </div>
                )}
              </div>

              {/* Right: settings panel */}
              <div className="w-full md:w-80 md:max-h-[calc(100dvh-6rem)] flex-shrink-0 md:overflow-y-auto">
                <div className="space-y-4 mb-4">
                  <label className="block text-sm">Video shape
                    <select className="block p-2 bg-neutral-900 rounded-xl mt-1" value={modeFor(mi)} onChange={e=>setModes({...modes,[mi]:e.target.value as ConvertMode})}>
                      {CONVERT_MODE_OPTIONS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </label>
                  {original(mi) && <ClipEditor edit={edits[mi] ?? original(mi)!} duration={duration(mi)}
                    onChange={edit=>setEdits({...edits,[mi]:edit})}/>}
                  <button className="text-xs text-violet-200" onClick={()=>{
                    const a={...edits},b={...modes},c={...localStyles}; delete a[mi];delete b[mi];delete c[mi];
                    setEdits(a); setModes(b); setLocalStyles(c);
                  }}>Reset this clip to project settings</button>
                </div>
                <SubtitleStylePicker style={clipStyle(mi)} onChange={(next) => changeClipStyle(mi, next)} />
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* Floating download indicator — visible when modal is closed but download is still running */}
      {downloadInfo && previewClipIndex === null && (
        <div className="fixed bottom-6 right-6 z-50 w-72 rounded-2xl border border-violet-400/25 bg-[#0d0d0d]/95 backdrop-blur-md shadow-2xl overflow-hidden">
          {/* Top strip */}
          <div className="h-0.5 w-full bg-gradient-to-r from-violet-500 via-blue-500 to-violet-500 opacity-60" />
          <div className="p-4 space-y-3">
            {/* Header */}
            <div className="flex items-center gap-2">
              <span className="inline-flex h-3.5 w-3.5 flex-shrink-0 rounded-full border-2 border-violet-400/40 border-t-violet-400 animate-spin" />
              <p className="text-sm font-semibold text-white leading-tight">
                Downloading Clip {modalIndex + 1}
              </p>
              <button
                onClick={() => setPreviewClipIndex(modalIndex)}
                className="ml-auto text-[10px] text-violet-400 hover:text-violet-300 transition-colors whitespace-nowrap"
              >
                View →
              </button>
            </div>

            {/* Progress bar */}
            <div className="w-full bg-white/10 rounded-full h-1.5 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300 ease-out"
                style={{
                  width: `${downloadInfo.progress}%`,
                  background: "linear-gradient(90deg, #7c3aed, #2563eb)",
                }}
              />
            </div>

            {/* Stage text */}
            <p className="text-[11px] text-white/70">{downloadInfo.stage}</p>
            <p className="text-[10px] text-white/60 leading-snug">{RENDER_WHY}</p>

            {/* Step dots */}
            <div className="flex gap-1">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                    i <= downloadInfo.stageIdx ? "bg-violet-400" : "bg-white/10"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
