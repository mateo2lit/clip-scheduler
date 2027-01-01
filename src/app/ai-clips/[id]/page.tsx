"use client";

import { wordsPerCaption } from "@/lib/captionStyle";
import { orderClips, timecode, type Order, type Receipt, type Attempt, type BatchDraft, readBatchDraft } from "@/lib/aiClips/studio";
import { useClipDrafts } from "@/components/ai-clips/useClipDrafts";
import { ArrowCounterClockwise, ArrowClockwise, SlidersHorizontal, EyeSlash, CaretDown, SpeakerHigh, SquaresFour, ArrowsInSimple, Scissors, TextAa, ArrowsOutSimple, Info } from "@phosphor-icons/react/dist/ssr";
import { BatchSchedule } from "@/components/ai-clips/BatchSchedule";
import { ClipEditor, FacecamControls } from "@/components/ai-clips/ClipEditor";
import { useTeamLayout } from "@/components/ai-clips/useTeamLayout";
import { visibleWords, type ClipEdit } from "@/lib/aiClips/postSlots";
import { CONVERT_MODE_OPTIONS } from "@/app/ai-clips/types";
import { useEffect, useRef, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ClipSession, type ClipAccess } from "@/components/ai-clips/ClipSession";
import { canResumeFile, releaseFile, resumeFile, sendFile, transferFor } from "@/lib/aiClips/sourceTransfer";
import { formatAbout, generationEstimateSec, RENDER_WHY, UPLOAD_INSTEAD, isDownloadFailure } from "@/app/ai-clips/waitCopy";
import { SubtitleStyle, DEFAULT_SUBTITLE_STYLE, DEFAULT_CONVERT_MODE, type ConvertMode } from "@/app/ai-clips/types";

import { SubtitleStylePicker } from "@/components/ai-clips/SubtitleStylePicker";
import { ClipStyleBox } from "@/components/ai-clips/ClipStyleBox";
import { AppNav } from "@/components/AppNav";
import { Modal } from "@/components/Modal";
import { ClipCard, type DownloadInfo } from "@/components/ai-clips/ClipCard";
import { CaretLeft, CaretRight, X as XIcon } from "@phosphor-icons/react/dist/ssr";
import type { FinishProgress } from "@/lib/aiClips/finishLargeJob";
import { pollJob } from "@/lib/aiClips/pollJob";
import { leaveWhenPaused } from "@/lib/teamMe";
import { VolumeControl } from "@/components/ai-clips/VolumeControl";
import { DEFAULT_PREVIEW_VOLUME, loadPreviewVolume, playerVolume, savePreviewVolume, type PreviewVolume } from "@/app/ai-clips/previewVolume";
import { loadCaptionStyle, saveCaptionStyle } from "@/app/ai-clips/captionStylePref";
import { CANCEL_KEEPS_CLIPS } from "@/lib/aiClips/cancelCopy";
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

// ── Main Page ────────────────────────────────────────────────────────────────

export default function AiClipProjectPage() {
  return <ClipSession>{access=><Project {...access}/>}</ClipSession>;
}

function Project({authToken,initialToken,freshToken,user}:ClipAccess) {
  const params = useParams();
  const jobId = params.id as string;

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
  const {histories,change,undo,saved}=useClipDrafts(jobId,user);
  const [order,setOrder]=useState<Order>("score");
  const [panel,setPanel]=useState<"trim"|"style"|"layout">("trim");
  const [safeZone,setSafeZone]=useState(false);
  const [compare,setCompare]=useState(false);
  const [seek,setSeek]=useState<{time:number}>();
  const [source,setSource]=useState<HTMLVideoElement|null>(null);
  const [options,setOptions]=useState(false);
  const [batchOpen,setBatchOpen]=useState(false);
  const [transcriptOpen,setTranscriptOpen]=useState(false);
  const [compactOverride,setCompact]=useState<boolean | null>(null);
  const compact=compactOverride ?? (panel==="layout" || (panel==="trim" && transcriptOpen));
  const [seenEditor,setSeenEditor]=useState(false);
  const [offline,setOffline]=useState(false);
  const draft=(i:number)=>histories[job?.result_upload_ids?.[i] ?? ""]?.current;
  const [hidden,setHidden] = useState<number[]>([]);
  const [selection,setSelection] = useState<number[]>([]);
  const scheduled=useRef(new Map<string,Receipt>());
  const attempts=useRef(new Map<string,Attempt>());
  const batchDraft=useRef<BatchDraft>({});
  const restoredSelection=useRef("");
  const batchKey="clipdash.scheduled."+user+"."+jobId;
  useEffect(()=>{
    if(!user || !job?.result_upload_ids?.length || restoredSelection.current===batchKey) return;
    restoredSelection.current=batchKey;
    try {
      const draft=readBatchDraft(sessionStorage.getItem(batchKey+".draft"));
      const hidden=JSON.parse(localStorage.getItem("ai-hidden-"+jobId) || "[]");
      batchDraft.current=draft;
      const selected=(draft.order??[]).map(id=>job.result_upload_ids!.indexOf(id)).filter(i=>i>=0 && !hidden.includes(i));
      if(selected.length)setSelection([...new Set(selected)]);
    } catch {}
  },[user,job?.result_upload_ids,batchKey,jobId]);
  const [batchBusy,setBatchBusy] = useState(false);
  const {split,splitOn,saveSplit,state:layoutState}=useTeamLayout(job?.team_id,authToken,freshToken);
  const layoutFeedback=layoutState==="idle"?null:(
    <p role="status" className={"text-[13px] "+(layoutState==="saving" || layoutState==="saved"?"text-zinc-400":"text-amber-200")}>
      {layoutState==="saved"?"Layout saved for your team.":layoutState==="saving"?"Saving layout…":
        layoutState==="unavailable"?"Shared layout unavailable. Showing this browser’s settings.":
        layoutState==="local"?"Layout saved in this browser only.":"Layout not saved. Keep this page open."}
      {(layoutState==="local" || layoutState==="lost") &&
        <button className="ml-2 underline" onClick={()=>saveSplit(split,splitOn)}>Retry sync</button>}
    </p>
  );
  useEffect(()=>{
    try {
      const stored=JSON.parse(localStorage.getItem("ai-hidden-"+jobId) || "[]");
      if(Array.isArray(stored))setHidden(stored.filter(Number.isInteger));
    } catch {}
  },[jobId]);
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
    return draft(i)?.edit ?? (momentFor(i)?.media_start != null ? original(i) : undefined);
  }
  function wordsFor(i:number) {
    const edit=editFor(i);
    return edit ? visibleWords(edit) : job?.result_subtitles?.[i] ?? [];
  }
  const modeFor=(i:number)=>draft(i)?.mode ?? convertMode;
  const clipStyle=(i:number):SubtitleStyle=>({
    ...(draft(i)?.style ?? subtitleStyle),
    edit:editFor(i),split:splitOn && modeFor(i)==="portrait_blur"?split:undefined,
  });
  const changeClipStyle=(i:number,next:SubtitleStyle)=>{
    const {edit,split,...clean}=next;
    change(job!.result_upload_ids![i],{style:clean},"style");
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
  const composerRequest=useRef<AbortController|null>(null);
  const [gridDownloads,setGridDownloads]=useState<string[]>([]);
  const downloading=!!downloadInfo || gridDownloads.length>0;
  function trackDownload(id:string,active:boolean){
    setGridDownloads(all=>active===all.includes(id)?all:active?[...all,id]:all.filter(k=>k!==id));
  }

  // Large path: the video never left the user's computer, so its clips are cut in
  // this tab once they pick the file (normally the AI Clips page does it right away).
  const [finishing, setFinishing] = useState<FinishProgress | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stopPollingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;

    function startPolling(token: string) {
      stopPollingRef.current?.();
      stopPollingRef.current = pollJob<AiClipJob>(
        async () => {
          const res = await fetch(`/api/ai-clips/${jobId}`, { headers: { Authorization: `Bearer ${await freshToken(token)}` } })
            .catch(()=>null);
          if(!res?.ok){setOffline(true);return null;}
          setOffline(false);
          const json = await res.json();
          return json.ok && json.job ? json.job : null;
        },
        setJob,
      );
    }

    async function boot() {
      const token = initialToken;

      try {
        const res = await leaveWhenPaused(await fetch(`/api/ai-clips/${jobId}`, {
          headers: { Authorization: `Bearer ${token}` },
        }));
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
  }, [jobId,initialToken,freshToken]);

  useEffect(() => {
    if(previewClipIndex!==null){setModalIndex(previewClipIndex);setSeenEditor(true);}
    if(previewClipIndex!==null && previewClipIndex!==modalIndex) setTranscriptOpen(false);
    setSeek(undefined);setCompare(false);
  }, [previewClipIndex,modalIndex]);

  const cutController = useRef<AbortController | null>(null);
  useEffect(()=>()=>cutController.current?.abort(),[jobId]);
  const finishWithFile=useCallback(async (file: File)=>{
    if (!job || !authToken || finishing || cutController.current) return;
    setFinishError(null);
    setFinishing({ phase: "cutting", clip: 1, total: job.result_moments_json?.length || 1 });
    const controller = new AbortController();
    cutController.current = controller;
    try {
      const { finishLargeJob } = await import("@/lib/aiClips/finishLargeJob");
      controller.signal.throwIfAborted();
      await finishLargeJob(file, job, () => freshToken(authToken), setFinishing, async () => {
        const res = await fetch("/api/ai-clips/"+jobId, { headers: { Authorization:"Bearer "+await freshToken(authToken) } });
        const json = await res.json();
        if (json.ok) setJob(json.job);
      },controller.signal);
      const res = await fetch("/api/ai-clips/"+jobId, { headers: { Authorization: "Bearer "+await freshToken(authToken) } });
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
      cutController.current=null;
      setFinishing(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  },[job,authToken,finishing,jobId,freshToken]);

  const [resuming,setResuming]=useState(false);
  const [resumeError,setResumeError]=useState("");
  const resumeInput=useRef<HTMLInputElement>(null);
  async function resumeAudio(file:File){
    if(!authToken || resuming) return;
    setResuming(true);
    setResumeError("");
    try {
      await resumeFile(jobId,file,await freshToken(authToken));
    } catch(e) {
      setResumeError(e instanceof Error ? e.message : "Couldn't reopen this video. Please try again.");
    } finally {
      setResuming(false);
      setNow(Date.now());
    }
  }
  const [now, setNow] = useState(0);
  const [cancelError, setCancelError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const transfer = transferFor(jobId);
  const autoCut = useRef("");
  const localWork = resuming || !!finishing || (!!transfer && !transfer.error && job?.status !== "failed" && job?.status !== "done");
  const confirmLeave=()=>batchBusy ? confirm("Some posts are still being scheduled. Leave anyway?") :
    downloading ? confirm("Leaving stops your download. Leave the project?") :
    !localWork || confirm("This video still needs your file. Leave the project?");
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
  }, [job, authToken, jobId, transfer, finishWithFile]);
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
      const headers = {Authorization: "Bearer "+await freshToken(authToken)};
      const res = await fetch("/api/ai-clips/"+jobId+"/cancel", { method:"POST", headers });
      if (!res.ok) throw new Error();
      const out = await res.json();
      releaseFile(jobId);
      // The last clip may have been saved after this page last looked. If it can't be read now,
      // the page keeps following the project and gets it that way.
      const latest = out.status === "done"
        ? await fetch("/api/ai-clips/"+jobId, { headers }).then(r => r.json()).catch(() => null) : null;
      if (out.status !== "done" || latest?.job) stopPollingRef.current?.();
      setJob(prev => latest?.job ?? (prev && {...prev, status:out.status, error:out.error}));
    } catch { setCancelError("Could not cancel. Refresh to check the project and try again."); }
    finally { setCancelling(false); }
  }

  useEffect(() => {
    if (!localWork && !batchBusy && !downloading) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [localWork,batchBusy,downloading]);

  function handleScheduled(uploadId: string, title: string, render?: { burnJobId: string; sourceUploadId: string }) {
    // Full navigation is guarded once by beforeunload.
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
    return moments.find(m=>m?.upload_id && m.upload_id === job?.result_upload_ids?.[i]) ?? moments.find((m) => m?.index === i);
  }

  const ordered=orderClips((job?.result_upload_ids??[]).map((uploadId,i)=>{
    const m=momentFor(i),edit=editFor(i);
    return {uploadId,i,score:m?.score,start:m?.start_sec,length:edit?edit.end-edit.start:m?m.end_sec-m.start_sec:undefined};
  }),order,hidden);
  const titleFor=(i:number)=>clipStyle(i).titleText?.trim() || job?.result_titles?.[i] || "Clip "+(i+1);
  function move(delta:number){
    const pos=ordered.findIndex(c=>c.i===previewClipIndex);
    if(ordered.length && !downloadInfo)setPreviewClipIndex(ordered[(pos+ordered.length+delta)%ordered.length].i);
  }
  useEffect(()=>{
    if(previewClipIndex===null)return;
    const id=job?.result_upload_ids?.[previewClipIndex];
    function keyboard(e:KeyboardEvent){
      if(!id || (e.target as HTMLElement)?.closest("input,select,textarea,[contenteditable=true]"))return;
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){
        e.preventDefault();undo(id,e.shiftKey);
      }
    }
    window.addEventListener("keydown",keyboard);
    return ()=>window.removeEventListener("keydown",keyboard);
  },[job,previewClipIndex,undo]);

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
  const resumable = sending && large && job.canCancel && canResumeFile(jobId);
  const stage = sending ? "pending" : job.status;
  const steps = large ? ["pending","transcribing","detecting","cutting"] : ["pending","uploading","transcribing","detecting","cutting"];
  const pct = transfer?.progress ?? 0;
  const estimate = resumable ? "" : sending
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
    <main className="studio min-h-screen text-white relative">
      <AppNav confirmLeave={confirmLeave} />
      <div className="relative z-10 mx-auto max-w-[1200px] px-4 sm:px-7 pt-2 pb-32 space-y-3"
        style={{maxWidth:ordered.length===3?960:undefined}}>
        <header>
          <Link href="/ai-clips" onClick={e=>{if(!confirmLeave())e.preventDefault();}}
            className="inline-flex min-h-10 items-center gap-1.5 text-sm text-zinc-400 hover:text-white">
            <CaretLeft size={15} weight="bold"/> All projects
          </Link>
          <div className="flex items-center justify-between gap-2 flex-wrap mt-1">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[23px] sm:text-3xl leading-tight font-semibold tracking-tight">
                  {awaitingCut ? (job.result_upload_ids?.length ?? 0)+" of "+job.result_moments_json?.length+" clips ready"
                    : job.status==="failed" ? (job.error?.startsWith("Cancelled")?"Project cancelled":"Couldn’t finish this project")
                    : isProcessing && !job.result_upload_ids?.length ? "Generating clips"
                    : (job.result_upload_ids?.length??0)+" clip"+(job.result_upload_ids?.length===1?"":"s")+" ready"}
                </h1>
              </div>
              <p className="text-sm text-zinc-400 mt-1">
                {job.source_duration_minutes>0 && formatMinutes(job.source_duration_minutes)+" source · "}
                {new Date(job.created_at).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"})}
              </p>
              {job.status==="done" && job.error?.startsWith("Cancelled") && <p role="status" className="text-sm text-zinc-300 mt-1">{job.error}</p>}
            </div>
            {!!job.result_upload_ids?.length && <button className="quiet project-style !px-3" aria-expanded={options} onClick={()=>setOptions(!options)}>
              <SlidersHorizontal size={18} className="text-violet-300"/>Clip style
              <span className="hidden sm:inline text-zinc-400">{convertMode==="portrait_blur" ? splitOn?"Facecam":"9:16 Blur" : CONVERT_MODE_OPTIONS.find(o=>o.value===convertMode)?.label}
                {" · "}{subtitleStyle.animation==="none"?"No captions":"Captions on"}</span>
              <CaretDown size={13} className={options?"rotate-180":""}/>
            </button>}
          </div>
        </header>
        {/* Processing progress */}
        {isProcessing && (
          <div className="sheet p-4 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <p role="status" className="font-semibold">{resumable ? "Upload paused" : sending && large ? "Reading audio" : statusCfg?.label}
                {job.status === "cutting" && " · "+(job.result_upload_ids?.length ?? 0)+" saved"}
                {sending && transfer && " · "+pct+"%"}
              </p>
              {job.canCancel && <button disabled={cancelling || resuming} onClick={cancel} aria-describedby={job.result_upload_ids?.length ? "cancel-cost" : undefined} className="border border-white/20 rounded-xl px-4 py-2 text-sm hover:bg-white/10">{cancelling ? "Cancelling…" : "Cancel"}</button>}
            </div>
            {job.canCancel && !!job.result_upload_ids?.length && <p id="cancel-cost" className="mt-2 text-sm text-zinc-400 sm:text-right">{CANCEL_KEEPS_CLIPS}</p>}
            {sending && transfer && <progress aria-label="File progress" value={pct} max={100} className="w-full accent-violet-400"/>}
            <ol className={"grid gap-2 mt-5 "+(large?"grid-cols-4":"grid-cols-5")}>
              {steps.map((key,i) => {
                const done = i < steps.indexOf(stage);
                return <li key={key} aria-current={key === stage ? "step" : undefined}
                  className={"border-t-2 pt-2 text-xs "+(done ? "border-emerald-500 text-emerald-300" : key === stage ? "border-violet-400 text-white" : "border-white/10 text-white/60")}>
                  {({pending:large?"Audio":"Upload", uploading:"Prepare", transcribing:"Speech",detecting:"Pick",cutting:"Cut"} as Record<string,string>)[key]}
                </li>;
              })}
            </ol>
            {offline ? <p className="text-amber-200 text-sm mt-4" role="status">Can’t reach the project. Reconnecting…</p> :
              <p className="text-sm text-white/70 mt-4">{estimate}</p>}
            <p className="text-sm text-violet-200 mt-2">{resumable
              ? "If the original tab closed, choose the same recording. We’ll skip audio already sent. Inactive uploads expire after 10 minutes."
              : sending
              ? transfer ? "Keep this tab open while we send "+(large ? "the audio." : "your video.") : "Keep the original upload tab open. If it closed, cancel and restart the upload."
              : large ? "Keep this project open to cut clips automatically. If you leave, reopen it and pick the same file to finish."
              : "You can close this page. We’ll email you when the clips are ready."}</p>
            {resumable && <div className="mt-4">
              <input ref={resumeInput} type="file" aria-label="Original recording" accept="video/*,.mp4,.mov,.m4v" hidden
                onChange={e=>{
                  const file=e.target.files?.[0];
                  e.target.value="";
                  if(file) void resumeAudio(file);
                }}/>
              <button type="button" className="action" disabled={resuming || cancelling} onClick={()=>resumeInput.current?.click()}>
                {resuming ? "Checking recording…" : "Resume upload"}
              </button>
            </div>}
            {(cancelError || (resumable && resumeError) || (sending && transfer?.error)) &&
              <p className="mt-2 text-red-300" role="alert">{cancelError || (resumable && resumeError) || transfer?.error}</p>}
          </div>
        )}

        {/* Failed */}
        {job.status === "failed" && (
          <div className="sheet px-5 py-4">
            <p className="text-sm text-zinc-300">{job.error || "This job failed. Please try again from the AI Clips page."}</p>
            {isDownloadFailure(job.error) && (
              <Link
                href={`/ai-clips?from=${job.id}`}
                className="mt-3 inline-block rounded-xl bg-gradient-to-r from-violet-500 to-purple-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-90 transition-opacity"
              >
                {UPLOAD_INSTEAD.button}
              </Link>
            )}
            <Link href="/ai-clips" className="quiet mt-3">
              ← Back to AI Clips
            </Link>
          </div>
        )}

        {/* Large path, clips not cut yet: pick the video again and they're cut here */}
        {awaitingCut && job.result_moments_json && (() => {
          const moments = job.result_moments_json;
          const savedCount=job.result_upload_ids?.length??0;
          const remaining=Math.max(0,moments.length-savedCount);
          const pct = finishing
            ? Math.round(100 * (finishing.phase === "saving"
                ? finishing.clip / finishing.total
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
                        ? "Saving clip "+finishing.clip+" of "+finishing.total+"…"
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
                    <p className="text-sm font-semibold text-white">{savedCount?savedCount+" saved · ":""}Finish {remaining} {remaining===1?"clip":"clips"}</p>
                    <p className="text-xs text-white/60 mt-1">
                      Choose the original recording. We’ll cut the remaining moments in your browser and upload only the clips.
                      {savedCount>0 && " Saved clips are ready to use below."}
                    </p>
                  </div>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex-shrink-0 rounded-xl bg-gradient-to-r from-violet-500 to-purple-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-90 transition-opacity"
                  >
                    {savedCount?"Resume cutting":"Pick video file"}
                  </button>
                </div>
              )}
              {finishError && <p role="alert" className="text-xs text-red-400">{finishError}</p>}
              <details><summary className="text-sm text-violet-200 py-2">View all {moments.length} moments</summary><ol className="space-y-1.5">
                {moments.map((m) => (
                  <li key={m.index} className="flex items-center gap-3 text-xs text-white/60">
                    <span className="w-5 text-white/60 tabular-nums">{m.index + 1}.</span>
                    {m.upload_id && <span className="text-emerald-300">Saved</span>}
                    <span className="flex-1 truncate">{m.title ?? `Clip ${m.index + 1}`}</span>
                    <span className="text-white/60 tabular-nums">
                      {new Date(m.start_sec * 1000).toISOString().slice(11, 19).replace(/^00:/, "")} · {Math.round(m.end_sec - m.start_sec)}s
                    </span>
                  </li>
                ))}
              </ol></details>
            </div>
          );
        })()}

        {/* Small-path clips */}
        {(job.status === "done" || job.status === "cutting") && !!job.result_upload_ids?.length && authToken && (
          <>
            {options && <section className="border-y border-white/10 pt-3">
              <div className="space-y-3 pb-4">
                <p className="text-sm text-zinc-400">Project defaults apply to clips without their own style or shape.</p>
                <ClipStyleBox style={subtitleStyle} onChange={setSubtitleStyle} shape={convertMode} onShape={setConvertMode} />
                {convertMode==="portrait_blur" && <>
                  <label className="flex gap-2 text-sm items-center min-h-11"><input type="checkbox" className="size-4 accent-violet-500" checked={splitOn} onChange={e=>saveSplit(split,e.target.checked)}/>Facecam above gameplay</label>
                  {layoutFeedback}
                  {splitOn && <FacecamControls split={split} change={next=>saveSplit(next,true)}/>}
                </>}
              </div>
            </section>}
            <div className="studio-bar flex flex-wrap items-center justify-between gap-1 text-sm border-t border-white/10 pt-1 !mb-2">
              <div className="flex flex-wrap gap-x-3 items-center">
                <button className="min-h-11 text-violet-300 hover:text-violet-100 font-medium" disabled={!ordered.length || batchBusy}
                  onClick={()=>setSelection(selection.length ? [] : ordered.map(c=>c.i))}>
                  {selection.length?"Clear selection":"Select all"}</button>
                <select aria-label="Sort clips" className="bg-[#15151a] border border-white/10 rounded-lg px-2 h-10" value={order}
                  onChange={e=>setOrder(e.target.value as Order)}>
                  <option value="score">Best first</option><option value="source">Source order</option><option value="duration">Shortest first</option>
                </select>
                <details className="relative">
                  <summary className="text-zinc-400 hover:text-white flex items-center min-h-11 px-1" aria-label="About scores"><Info size={19}/></summary>
                  <p className="absolute z-30 top-full right-0 w-56 bg-zinc-800 p-3 rounded-xl shadow-xl text-sm text-zinc-200">Scores rank the story, action and sound. They don’t predict views.</p>
                </details>
                {!!hidden.length && <button className="text-violet-300 min-h-11" onClick={()=>hide([])}>Show {hidden.length} hidden</button>}
              </div>
              <VolumeControl volume={volume} onChange={setVolume} />
            </div>
            <div style={{maxWidth:ordered.length<=3 ? ordered.length*306 : undefined,marginInline:"auto"}} className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,238px),1fr))]">
              {ordered.map(({uploadId,i,length}) => (
                <article key={uploadId} className={"w-full max-w-[310px] lg:max-w-[280px] justify-self-center flex flex-col min-w-0 p-3 rounded-[22px] border transition-colors "+
                  (selection.includes(i)?"border-violet-400 bg-[#201934]":"border-white/10 bg-[#121216] hover:border-white/20")}>
                  <div className="flex items-center justify-between -mt-2 mb-1 text-sm">
                    <label className="flex gap-2 items-center cursor-pointer min-h-11 px-1 text-zinc-300">
                      <input type="checkbox" className="accent-violet-500 size-4 cursor-pointer" disabled={batchBusy} checked={selection.includes(i)}
                        onChange={e=>setSelection(e.target.checked?[...selection,i]:selection.filter(k=>k!==i))}/>
                      {selection.includes(i)?"Selected":"Select"}
                    </label>
                    <button className="flex items-center gap-1.5 min-h-11 text-zinc-400 hover:text-white px-1 disabled:opacity-40"
                      disabled={batchBusy || gridDownloads.includes(uploadId) || (!!downloadInfo && modalIndex===i)}
                      aria-label={"Hide clip "+(i+1)} onClick={()=>hide([...hidden,i])}><EyeSlash size={17}/>Hide</button>
                  </div>
                  <ClipCard composerRequest={composerRequest} visible={previewClipIndex===null && !batchOpen} index={i} uploadId={uploadId} title={titleFor(i)} duration={length?timecode(length):undefined}
                    score={momentFor(i)?.score} reason={momentFor(i)?.reason}
                    subtitleWords={wordsFor(i)} subtitleStyle={clipStyle(i)} jobId={job.id} token={authToken}
                    convertMode={modeFor(i)} onScheduled={handleScheduled}
                    onStyleChange={updates=>changeClipStyle(i,{...clipStyle(i),...updates})}
                    dragHint={false} onDragged={rememberDragged}
                    onDownloadChange={info=>trackDownload(uploadId,!!info)}
                    onExpand={()=>setPreviewClipIndex(downloadInfo?modalIndex:i)} volume={playerVolume(volume)}
                  />
                  <div className="px-1 pt-3 pb-1">
                    <h2 className="font-semibold text-base leading-5 break-words">{titleFor(i)}</h2>
                    <p className="text-[13px] leading-5 mt-1 text-zinc-400 break-words">{momentFor(i)?.reason}</p>
                  </div>
                </article>
              ))}
            </div>
            {!!selection.length && <div className="sticky bottom-4 mx-auto z-40 w-fit">
              <div className="tray flex items-center gap-3 sm:gap-6 border border-white/15 rounded-2xl bg-[#211f29] pl-4 pr-2 py-2">
                <strong className="text-sm font-medium tabular-nums">{selection.length} selected</strong>
                <button className="action" onClick={()=>setBatchOpen(true)}>Schedule<CaretRight size={15}/></button>
              </div>
            </div>}
            {/* Keep the native dialog in the document until it returns focus to Schedule. */}
            <Modal open={batchOpen} labelledBy="batch-title" className="sheet tray schedule-sheet max-w-[620px] overflow-hidden"
              onClose={()=>{if(!batchBusy)setBatchOpen(false);}}>
              {batchOpen && <BatchSchedule attempts={attempts.current} draft={batchDraft.current} getToken={freshToken} token={authToken} jobId={job.id} storageKey={batchKey} onBusy={setBatchBusy} sent={scheduled.current} close={()=>setBatchOpen(false)}
                items={selection.map(i=>({index:i,id:job.result_upload_ids![i],title:titleFor(i),mode:modeFor(i),style:clipStyle(i)}))}/>}
            </Modal>
          </>
        )}
      </div>

      {(seenEditor || previewClipIndex!==null) && !!job.result_upload_ids?.length && authToken && (() => {
        const mi=previewClipIndex??modalIndex;
        const uid=job.result_upload_ids[mi];
        if(!uid) return null;
        const history=histories[uid];
        const moment=momentFor(mi);
        const position=ordered.findIndex(c=>c.i===mi)+1;
        const current=draft(mi);
        const edit=current?.edit ?? original(mi);
        return <Modal labelledBy="clip-preview-title" open={previewClipIndex!==null}
          onClose={()=>setPreviewClipIndex(null)} className={"sheet tray editor max-w-[980px]"+(compact?" compact":"")}>
          <header className="flex items-center justify-between gap-2 px-2 sm:px-5 py-2 border-b border-white/10">
            <div className="clip-pager flex items-center gap-1">
              <button className="tool" onClick={()=>move(-1)} disabled={ordered.length<2 || !!downloadInfo} aria-label="Previous clip"><CaretLeft/></button>
              <span className="text-sm tabular-nums px-1">{position} / {ordered.length}</span>
              <button className="tool" onClick={()=>move(1)} disabled={ordered.length<2 || !!downloadInfo} aria-label="Next clip"><CaretRight/></button>
            </div>
            <h2 id="clip-preview-title" className="truncate font-medium text-sm max-md:sr-only">{titleFor(mi)}</h2>
            <div className="flex gap-1 items-center">
              <button className="tool md:!hidden" aria-label="Compact preview" aria-pressed={compact} onClick={()=>setCompact(!compact)}>
                {compact?<ArrowsOutSimple size={18}/>:<ArrowsInSimple size={18}/>}</button>
              <button className="tool" aria-label="Undo" disabled={!history?.past.length} onClick={()=>{setSeek(undefined);undo(uid);}}><ArrowCounterClockwise size={18}/></button>
              <button className="tool" aria-label="Redo" disabled={!history?.future.length} onClick={()=>{setSeek(undefined);undo(uid,true);}}><ArrowClockwise size={18}/></button>
              <button className="tool" aria-label="Close" onClick={()=>setPreviewClipIndex(null)}><XIcon size={19}/></button>
            </div>
          </header>
          <div className="edit-body">
            <div className="stage">
              <div className="stage-card">
                <ClipCard key={uid} composerRequest={composerRequest} editor index={mi} uploadId={uid} title={titleFor(mi)} subtitleWords={wordsFor(mi)}
                  subtitleStyle={clipStyle(mi)} jobId={job.id} token={authToken} convertMode={modeFor(mi)}
                  onScheduled={(uid,t,render)=>{handleScheduled(uid, t, render);setPreviewClipIndex(null);}}
                  onStyleChange={updates=>changeClipStyle(mi,{...clipStyle(mi),...updates})}
                  dragHint={!hasDragged} onDragged={rememberDragged} onDownloadChange={setDownloadInfo} visible={previewClipIndex!==null}
                  tools={<>
                    <details className="relative">
                      <summary className="tool" aria-label="Volume" title="Preview volume"><SpeakerHigh size={19}/></summary>
                      <div className="absolute z-30 left-1/2 -translate-x-1/2 bottom-12 bg-zinc-900 border border-white/15 shadow-xl rounded-xl p-2">
                        <VolumeControl volume={volume} onChange={setVolume}/>
                      </div>
                    </details>
                    <button className="tool" aria-pressed={safeZone} aria-label="Show safe area" title="Approximate safe area for vertical feeds" onClick={()=>setSafeZone(!safeZone)}><ArrowsOutSimple size={18}/></button>
                    <button className="tool" aria-pressed={compare} aria-label="Preview original frame" title="Preview original frame without effects" onClick={()=>setCompare(!compare)}><SquaresFour size={18}/></button>
                  </>}
                  volume={playerVolume(volume)} seek={seek} safeZone={safeZone} compare={compare} onSource={setSource}/>
              </div>
            </div>
            <div className="flex flex-col min-h-0 border-t md:border-t-0 md:border-l border-white/10">
              <div className="grid grid-cols-3 p-2 gap-1 border-b border-white/10">
                {([["trim","Trim",Scissors],["style","Style",TextAa],["layout","Layout",SquaresFour]] as const).map(([key,label,Icon])=>
                  <button key={key} className="quiet !px-1" aria-pressed={panel===key} onClick={()=>{if(panel!==key){setPanel(key);setTranscriptOpen(false);setCompact(null);}}}><Icon size={17}/>{label}</button>)}
              </div>
              <div key={panel+uid} className="rail min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
                <p className="text-sm font-medium md:hidden break-words">{titleFor(mi)}</p>
                {compare && <button onClick={()=>setCompare(false)} className="text-sm text-violet-300">Showing original frame · Return to edit</button>}
                {panel==="trim" && <>
                  {edit && duration(mi)>=.5 ? <ClipEditor onTranscript={setTranscriptOpen} number={mi+1} wordsPerGroup={wordsPerCaption(clipStyle(mi))} edit={edit} duration={duration(mi)} seek={time=>setSeek({time})}
                    onChange={(edit,key)=>change(uid,{edit},key)}/> : <p className="text-sm text-zinc-300">No trim information for this older clip.</p>}
                  {moment?.reason && <div className="border-t border-white/10 pt-4">
                    <strong className="text-sm">Why this clip</strong>
                    <p className="text-sm mt-1 leading-6 text-zinc-400">{moment.reason}</p>
                  </div>}
                  {moment?.hook_title && <div className="text-sm p-3 rounded-xl bg-white/5">
                    <p className="text-zinc-400 mb-2">Suggested hook</p><p>{moment.hook_title}</p>
                    <button className="quiet mt-3" onClick={()=>changeClipStyle(mi,{...clipStyle(mi),titleEnabled:true,titleText:moment.hook_title})}>Use as title</button>
                  </div>}
                </>}
                {panel==="style" && <SubtitleStylePicker style={current?.style ?? subtitleStyle} onChange={next=>changeClipStyle(mi,next)} />}
                {panel==="layout" && <>
                  <label className="block text-sm">Video shape
                    <select className="block w-full h-11 px-3 bg-zinc-800 rounded-xl mt-2" value={modeFor(mi)} onChange={e=>change(uid,{mode:e.target.value as ConvertMode})}>
                      {CONVERT_MODE_OPTIONS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </label>
                  {modeFor(mi)==="portrait_auto" && <p className="text-[13px] text-zinc-300">The preview shows a center crop. Face tracking is applied when you download or post.</p>}
                  {modeFor(mi)==="portrait_blur" && <>
                    <label className="flex items-center gap-2 min-h-11 text-sm"><input type="checkbox" className="accent-violet-500 size-4" checked={splitOn}
                      onChange={e=>saveSplit(split,e.target.checked)}/>Facecam above gameplay</label>
                    <p className="text-[13px] text-zinc-400">Facecam placement is shared by your team’s 9:16 Blur clips.</p>
                    {layoutFeedback}
                    {splitOn && <FacecamControls source={source} split={split} change={next=>saveSplit(next,true)}/>}
                  </>}
                  <p className="text-[13px] text-zinc-400">The dashed guide estimates where app controls may cover a vertical video. Guides never appear in exports.</p>
                </>}
                <div className="text-[13px] border-t border-white/10 pt-3 text-zinc-400">
                  {saved?"Edits stay in this tab, even after a refresh.":"Storage unavailable. Finish before refreshing."}
                  <button className="block text-violet-300 min-h-11" onClick={()=>{
                    setSeek(undefined);change(uid,{edit:undefined,mode:undefined,style:undefined});
                  }}>Reset this clip to project settings</button>
                </div>
              </div>
            </div>
          </div>
        </Modal>;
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
