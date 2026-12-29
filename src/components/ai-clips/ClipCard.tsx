// src/components/ai-clips/ClipCard.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SubtitleStyle, type ConvertMode } from "@/app/ai-clips/types";
import { LiveCaption, SubtitlePreview, TitlePreview } from "@/components/ai-clips/SubtitlePreview";
import { DragHandle } from "@/components/ai-clips/DragHandle";
import { captionY, clipTitle, prepareWords, titleLayout } from "@/lib/captionStyle";
import { BLUR_SHARE, coverCrop, needsBurn as clipNeedsBurn, previewFrame } from "@/lib/clipFrame";
import { renderLabel, renderBarPct, RENDER_WHY } from "@/app/ai-clips/waitCopy";
import { Play, Pause, Calendar, DownloadSimple, CaretDown, PencilSimple, ArrowClockwise } from "@phosphor-icons/react/dist/ssr";

// The clip playing now, so starting one stops the other instead of both sounding at once.
let playingVideo: HTMLVideoElement | null = null;

// ── Helpers ───────────────────────────────────────────────────────────────────

// Real stages reported by ai-clip-burn.yml (ai_clip_burn_jobs.progress_stage), in order.
const RENDER_STAGES = ["starting", "preparing", "rendering", "uploading"] as const;


// ── BlurredBars ───────────────────────────────────────────────────────────────

const BLUR_CANVAS = { width: 36, height: 64 };
/** Blurring fades the edges out, so the picture is this much larger than the frame, with something to fade in the rest. */
const BLUR_ZOOM = 1.2;

/**
 * The blurred copy behind a clip in the "Full video + blur" shape. A tiny picture of the frame showing
 * now, blurred by CSS: a second video element for each clip would be too heavy.
 */
function BlurredBars({ videoRef, playing, frameWidth }: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  playing: boolean;
  frameWidth: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    const ctx = canvasRef.current?.getContext("2d");
    if (!video || !ctx) return;
    ctx.imageSmoothingQuality = "high";
    const draw = () => {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const from = coverCrop({ width: video.videoWidth, height: video.videoHeight }, BLUR_CANVAS);
      const { width, height } = BLUR_CANVAS;
      for (const zoom of [1, BLUR_ZOOM]) {
        ctx.drawImage(video, from.x, from.y, from.width, from.height,
          (width - width / zoom) / 2, (height - height / zoom) / 2, width / zoom, height / zoom);
      }
    };
    draw();
    video.addEventListener("loadeddata", draw);
    video.addEventListener("seeked", draw);
    const timer = playing ? setInterval(draw, 200) : undefined;
    return () => {
      video.removeEventListener("loadeddata", draw);
      video.removeEventListener("seeked", draw);
      clearInterval(timer);
    };
  }, [videoRef, playing]);
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      {...BLUR_CANVAS}
      className="pointer-events-none absolute inset-0 h-full w-full"
      style={{ filter: `blur(${frameWidth * BLUR_SHARE}px)`, transform: `scale(${BLUR_ZOOM})` }}
    />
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
      className={`absolute bottom-2 right-2 z-20 flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold tabular-nums shadow-lg ${tier.classes}`}
      title={reason ? `${tier.label} · ${score}/100 — ${reason}` : `${tier.label} · ${score}/100`}
    >
      {score}
      <span className="text-[10px] font-semibold opacity-75">/100</span>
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
  composerRequest,
  onScheduled,
  onStyleChange,
  dragHint = false,
  onDragged,
  cardWidth: initialWidth = 240,
  tools, editor = false, safeZone = false, compare = false, seek, duration, onSource,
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
  composerRequest: { current: AbortController | null };
  onScheduled: (uploadId: string, title: string, render?: { burnJobId: string; sourceUploadId: string }) => void;
  onStyleChange?: (updates: Partial<SubtitleStyle>) => void;
  /** Say on the captions that they can be dragged */
  dragHint?: boolean;
  /** The captions were moved by hand */
  onDragged?: () => void;
  cardWidth?: number;
  tools?: React.ReactNode;
  editor?: boolean;
  safeZone?: boolean;
  compare?: boolean;
  seek?: {time:number};
  duration?:string;
  onSource?:(v:HTMLVideoElement|null)=>void;
  onExpand?: () => void;
  onDownloadChange?: (info: DownloadInfo) => void;
  /** 0-1, for listening only */
  volume: number;
  /** false while its dialog is closed: the card stays mounted, but must not keep playing */
  visible?: boolean;
}) {
  const [cardWidth,setCardWidth]=useState(initialWidth);
  const root=useRef<HTMLDivElement>(null);
  const [near,setNear]=useState(editor);
  const [attempt,retry]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!root.current) return;
    const size=new ResizeObserver(([entry])=>{
      if(entry.contentRect.width) setCardWidth(entry.contentRect.width);
    });
    size.observe(root.current);
    const observer=new IntersectionObserver(([entry])=>{
      if(entry.isIntersecting){setNear(true);observer.disconnect();}
    },{rootMargin:"0px"});
    observer.observe(root.current);
    return ()=>{size.disconnect();observer.disconnect();};
  },[]);
  const cardHeight = (cardWidth * 16) / 9;

  const [burning, setBurning] = useState(false);
  const opening=useRef<AbortController|null>(null);
  // The editor stays mounted while closed. Abandon the handoff if it closes,
  // another clip takes its place, or the user starts a batch.
  useEffect(()=>{
    if(!visible) return;
    return ()=>{ opening.current?.abort(); };
  },[visible,jobId,uploadId]);
  const activeToken=useRef(token);
  useEffect(()=>{ activeToken.current=token; },[token]);
  // A retry after a lost file response can reuse the completed render.
  const render=useRef<{request:string; id:string; started:number; upload?:string} | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [dlProgress, setDlProgress] = useState(0);
  const [dlStageIdx, setDlStageIdx] = useState(0);
  const [dlLabel, setDlLabel] = useState(() => renderLabel({ stage: null, pct: null, elapsedSec: 0 }).headline);
  const dlRealRef = useRef<{ stage: string | null; pct: number | null }>({ stage: null, pct: null });
  const [burnError, setBurnError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [mediaDuration,setMediaDuration]=useState(0);
  const [postMenu,setPostMenu]=useState(false);
  const [scrubbed,setScrubbed]=useState(false);
  const from = subtitleStyle.edit?.start ?? 0;
  const until = subtitleStyle.edit?.end ?? Infinity;
  const playableLength=Math.max(0,Math.min(until,mediaDuration||until)-from);
  const canvas = useRef<HTMLCanvasElement>(null);
  const split = compare ? undefined : subtitleStyle.split;
  useEffect(()=>{
    const video = videoRef.current;
    if (!video) return;
    setScrubbed(false);
    if (video.readyState >= 1) {
      video.pause();
      const t = seek && seek.time>=from && seek.time<until ? seek.time : from;
      video.currentTime=t;
      setCurrentTime(t-from);
    }
  },[from,until,videoUrl,seek]);
  useEffect(()=>{
    onSource?.(videoRef.current);
    return ()=>onSource?.(null);
  },[videoUrl,onSource]);
  useEffect(()=>{
    const v=videoRef.current, c=canvas.current, ctx=c?.getContext("2d");
    if(!split || !v || !ctx || !c) return;
    const {camera,gameplay,share}=split;
    function draw(){
      if(!ctx || !v || v.readyState<2) return;
      const height=Math.round(960*share/100);
      for(const [b,y,h] of [[camera,0,height],[gameplay,height,960-height]] as const) {
        const w0=b.width*v.videoWidth/100,h0=b.height*v.videoHeight/100;
        const ratio=Math.min(w0/540,h0/h);
        ctx.drawImage(v,b.x*v.videoWidth/100+(w0-540*ratio)/2,b.y*v.videoHeight/100+(h0-h*ratio)/2,
          540*ratio,h*ratio,0,y,540,h);
      }
    }
    draw();
    v.addEventListener("loadeddata",draw);
    v.addEventListener("seeked",draw);
    let frame=0;
    const next=()=>{
      draw();
      frame=v.requestVideoFrameCallback(next);
    };
    const supportsFrames=typeof v.requestVideoFrameCallback==="function";
    if(playing && supportsFrames) frame=v.requestVideoFrameCallback(next);
    const timer=playing && !supportsFrames?setInterval(draw,33):undefined;
    return ()=>{
      if(frame)v.cancelVideoFrameCallback(frame);
      clearInterval(timer);
      v.removeEventListener("loadeddata",draw);
      v.removeEventListener("seeked",draw);
    };
  },[split,playing,videoUrl]);
  const [currentTime, setCurrentTime] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [clipSize, setClipSize] = useState<{ width: number; height: number } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if(!near || !visible || videoUrl || failed) return;
    const ctrl=new AbortController();
    fetch(`/api/uploads/${uploadId}`, {signal:ctrl.signal,headers:{Authorization:"Bearer "+token}})
      .then(r=>r.json()).then(j=>{
        if(ctrl.signal.aborted) return;
        if(j.signedUrl) setVideoUrl(j.signedUrl); else setFailed(true);
      }).catch(()=>{if(!ctrl.signal.aborted)setFailed(true);});
    return ()=>ctrl.abort();
  },[near,visible,uploadId,token,attempt,videoUrl,failed]);

  useEffect(()=>{
    alive.current=true;
    const video=videoRef.current;
    return ()=>{alive.current=false;if(playingVideo===video)playingVideo=null;};
  },[videoUrl]);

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
    let last=0;
    const tick = (now:number) => {
      const video=videoRef.current;
      if (video) {
        if (video.currentTime>=until) {if(!editor)video.pause();video.currentTime=from;}
        if(now-last>32){last=now;setCurrentTime(Math.max(0,video.currentTime-from));}
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; } };
  }, [playing,from,until,editor]);

  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.volume = volume;
    // iPhones ignore volume but do honour muted
    videoRef.current.muted = volume === 0;
  }, [volume, videoUrl]);

  useEffect(() => {
    if (!visible) {videoRef.current?.pause();setPostMenu(false);}
  }, [visible]);

  function togglePlay() {
    if (!videoRef.current) return;
    if(videoRef.current.currentTime<from || videoRef.current.currentTime>=until) videoRef.current.currentTime=from;
    if (playing) videoRef.current.pause();
    else videoRef.current.play().catch((e:Error) => {
      if(e.name!=="AbortError")setFailed(true);
    });
  }

  const hasRealWords = useMemo(()=>prepareWords(subtitleWords).length > 0,[subtitleWords]);
  const hasSubtitles = subtitleStyle.animation !== "none" && hasRealWords;
  const needsBurn = clipNeedsBurn(subtitleStyle, hasRealWords, convertMode);

  // The finished frame, in the middle of the card. Title and captions are laid out in it, as in the burn.
  const frame = previewFrame(compare?"landscape":convertMode, clipSize, { width: cardWidth, height: cardHeight });
  const framePlace = {
    width: `${(frame.width / cardWidth) * 100}%`, height: `${(frame.height / cardHeight) * 100}%`,
    left: `${(1 - frame.width / cardWidth) * 50}%`, top: `${(1 - frame.height / cardHeight) * 50}%`,
  };
  const overlayTitle = clipTitle(subtitleStyle, title);
  const titleY = overlayTitle ? (titleLayout(overlayTitle, frame.width, frame.height)?.y ?? 0) / frame.height : 0;
  const canDrag = !!onStyleChange && !playing && !compare;
  // Away from the play button in the middle, unless it would fall off the card there
  const gripBelow = (y: number) => {
    const onCard = (cardHeight - frame.height) / 2 + y * frame.height;
    return y > 0.5 ? onCard < cardHeight - 48 : onCard < 48;
  };

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    dlRealRef.current = { stage: null, pct: null };
    setBurnError(null);

    const auth=()=>({Authorization:"Bearer "+activeToken.current});
    const pollRender=async (id:string)=>{
      const poll=await fetch("/api/ai-clips/burn/"+id,{headers:auth(), signal:AbortSignal.timeout(20000)}).catch(()=>null);
      if(!poll || poll.status>=500) return null;
      const result=await poll.json();
      if(!result.ok || !result.job) {
        if(poll.status===404) render.current=null;
        throw new Error("Couldn’t check the render. Please retry.");
      }
      const job=result.job;
      dlRealRef.current={stage:job.progress_stage??null,pct:job.progress_pct??null};
      if(job.status==="failed"){
        render.current=null;
        throw new Error("Couldn’t finish the video. Please try again.");
      }
      return job.status==="done" ? job.result_upload_id : null;
    };

    try {
      let fileId=uploadId;
      if(needsBurn){
        const request=JSON.stringify({clip_index:index,source_upload_id:uploadId, subtitle_style:subtitleStyle,mode:convertMode});
        if(render.current?.request!==request || Date.now()-render.current.started>20*60000){
          const res=await fetch("/api/ai-clips/"+jobId+"/burn-clip",{
            method:"POST", headers:{...auth(),"Content-Type":"application/json"},body:request,signal:AbortSignal.timeout(45000),
          });
          const json=await res.json();
          if(!res.ok || !json.ok || !json.burnJobId) throw new Error(json.error || "Couldn’t start the render.");
          render.current={request,id:json.burnJobId,started:Date.now()};
        }
        const ticket=render.current;
        while(!ticket.upload){
          await new Promise(resolve=>setTimeout(resolve,2000));
          if(!alive.current) return;
          if(Date.now()-ticket.started>20*60000) throw new Error("Making the video took too long. Please try again.");
          ticket.upload=await pollRender(ticket.id);
        }
        fileId=ticket.upload;
      }
      if(!alive.current) return;
      const file=await fetch("/api/uploads/"+fileId,{headers:auth(),signal:AbortSignal.timeout(20000)});
      if(file.status===404 || file.status===410)render.current=null;
      const {signedUrl}=await file.json();
      if(!file.ok || !signedUrl) throw new Error("The download link is unavailable. Please retry.");
      const response=await fetch(signedUrl,{signal:AbortSignal.timeout(5*60000)});
      if(!response.ok) throw new Error("Couldn’t download the finished file. Please retry.");
      const blob=await response.blob();
      if(!blob.size)throw new Error("The download was empty. Please retry.");
      if(!alive.current) return;
      const link=document.createElement("a");
      link.href=URL.createObjectURL(blob);
      link.download=(title.replace(/[^\p{L}\p{M}\p{N} -]/gu,"").trim().slice(0,100) || "clip-"+(index+1))+".mp4";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    } catch (e: any) {
      setBurnError(e instanceof TypeError || e?.name==="TimeoutError" ? "Download interrupted. Please retry." : e?.message || "Download failed.");
    } finally {
      setDownloading(false);
    }
  }

  async function handleSchedule(withCaptions: boolean) {
    if(!visible) return;
    composerRequest.current?.abort();
    setBurnError(null);
    const style: SubtitleStyle = withCaptions ? subtitleStyle : { ...subtitleStyle, animation: "none" };

    if (!clipNeedsBurn(style, hasRealWords, convertMode)) {
      onScheduled(uploadId,title);
      return;
    }

    const request = new AbortController();
    composerRequest.current = opening.current = request;
    const timeout = setTimeout(() => request.abort("timeout"), 45_000);
    setBurning(true);
    try {
      const res = await fetch(`/api/ai-clips/${jobId}/burn-clip`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ clip_index: index, source_upload_id:uploadId, subtitle_style: style, mode: convertMode }),
        signal:request.signal,
      });
      const json = await res.json();
      if (request.signal.aborted) return;
      if (!res.ok || !json.ok || !json.burnJobId || !json.uploadId) {
        setBurnError(json.error || "Couldn’t prepare the clip. Please try again.");
        return;
      }

      // The scheduling screen takes over while captions render.
      onScheduled(json.uploadId, title, { burnJobId: json.burnJobId, sourceUploadId: uploadId });
    } catch {
      if (!request.signal.aborted || request.signal.reason==="timeout") {
        setBurnError("Couldn’t open the scheduler. Check your connection and try again.");
      }
    } finally {
      clearTimeout(timeout);
      if (composerRequest.current===request) composerRequest.current=null;
      if (opening.current===request) {
        opening.current=null;
        setBurning(false);
      }
    }
  }

  const captionHandle = canDrag && (
    <DragHandle
      label="Caption position"
      y={captionY(subtitleStyle)}
      gripBelow={gripBelow(captionY(subtitleStyle))}
      frameRef={frameRef}
      hint={dragHint}
      onMove={(y) => onStyleChange({ customCaptionY: y })}
      onMoved={onDragged}
      onClick={togglePlay}
    />
  );
  return (
    <div ref={root} className="w-full min-w-0">
      {/* 9:16 card, the size of the tallest shape */}
      <div
        className="group/clip relative rounded-2xl overflow-hidden bg-[#15151c] border border-white/10"
        style={{ aspectRatio: "9 / 16" }}
      >
        {/* Video, in the frame of the chosen shape */}
        {failed ? <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-zinc-900">
          <span className="text-sm text-zinc-300">Preview unavailable</span>
          <button className="quiet" onClick={()=>{setFailed(false);setVideoUrl(null);retry(x=>x+1);}}><ArrowClockwise/>Retry</button>
        </div> : videoUrl ? (
          <div className="absolute overflow-hidden bg-black" style={framePlace}>
            {frame.blurredBars && !split && <BlurredBars videoRef={videoRef} playing={playing} frameWidth={frame.width} />}
            <video
              ref={videoRef}
              src={videoUrl}
              className={`absolute inset-0 w-full h-full cursor-pointer ${frame.fit === "contain" ? "object-contain" : "object-cover"}`}
              playsInline preload={editor?"auto":"metadata"} loop={editor && !Number.isFinite(until)}
              onError={()=>setFailed(true)}
              onLoadedMetadata={(e) => {
                setMediaDuration(e.currentTarget.duration);
                setClipSize({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight });
                const at=seek && seek.time>=from && seek.time<until ? seek.time : from;
                if(at) e.currentTarget.currentTime=at;
              }}
              onPlay={(e) => {
                if (playingVideo !== e.currentTarget) playingVideo?.pause();
                playingVideo = e.currentTarget;
                setPlaying(true);
              }}
              onPause={() => {setPlaying(false);setScrubbed(true);}}
              onEnded={e=>{
                setPlaying(false);
                if(editor && visible){e.currentTarget.currentTime=from;void e.currentTarget.play().catch(()=>{});}
              }}
              onSeeked={e=>setCurrentTime(Math.max(0,e.currentTarget.currentTime-from))}
              onClick={togglePlay}
            />
            {split && <canvas className="absolute inset-0 w-full h-full pointer-events-none" ref={canvas} width={540} height={960}/>}
          </div>
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-violet-900/40 via-blue-900/30 to-purple-900/40 flex items-center justify-center">
            <div className="h-6 w-6 rounded-full border-2 border-violet-400/30 border-t-violet-400 animate-spin" />
          </div>
        )}

        {/* Virality score */}
        {!editor && typeof score === "number" && <ViralityBadge score={score} reason={reason} />}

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

        {/* Title and captions. Not clipped to the frame, so a handle near its edge stays whole. */}
        <div ref={frameRef} className="pointer-events-none absolute" style={framePlace}>
          {!compare && overlayTitle && (
            <TitlePreview title={overlayTitle} width={frame.width} height={frame.height} className="z-20">
              {canDrag && (
                <DragHandle
                  label="Title position"
                  y={titleY}
                  gripBelow={gripBelow(titleY)}
                  frameRef={frameRef}
                  onMove={(y) => onStyleChange({ titleCustomY: y })}
                  onClick={togglePlay}
                />
              )}
            </TitlePreview>
          )}
          {!compare && hasSubtitles && (playing || (editor && (seek || scrubbed)) ? (
            <LiveCaption words={subtitleWords} currentTime={currentTime} paused={!playing} style={subtitleStyle} width={frame.width} height={frame.height}>
              {captionHandle}
            </LiveCaption>
          ) : (
            <SubtitlePreview style={subtitleStyle} words={subtitleWords} width={frame.width} height={frame.height}>
              {captionHandle}
            </SubtitlePreview>
          ))}
        </div>
        {editor && safeZone && !compare && <div className="pointer-events-none absolute z-20 overflow-hidden" style={framePlace}>
          <div className="absolute left-[6%] right-[16%] top-[10%] bottom-[22%] border border-dashed border-white/85 rounded-sm shadow-[0_0_0_500px_#14121c70]"/>
        </div>}
        {!compare && subtitleStyle.animation !== "none" && !hasRealWords && (
          <div className="absolute bottom-8 left-0 right-0 flex justify-center pointer-events-none">
            <span className="text-[9px] text-white/60 bg-black/50 rounded px-1.5 py-0.5">No speech detected</span>
          </div>
        )}

        {!editor && <div className="absolute bottom-2 left-2 rounded-md bg-black/65 px-2 py-1 text-xs text-white font-medium tabular-nums pointer-events-none">
          {duration || "Clip "+(index+1)}
        </div>}
        {playing && Number.isFinite(until) && <div className="absolute bottom-0 left-0 h-1 bg-violet-400" style={{width:Math.min(100,currentTime/(until-from)*100)+"%"}}/>}

        {/* Download loading overlay */}
        <DownloadOverlay active={downloading} progress={dlProgress} stageIdx={dlStageIdx} label={dlLabel} />
      </div>

      {editor && Number.isFinite(playableLength) && playableLength>0 && <div className="scrub">
        <span>{currentTime.toFixed(1)}s</span>
        <input aria-label="Preview position" type="range" min={0} max={playableLength} step={0.05}
          value={Math.min(currentTime,playableLength)} disabled={!videoUrl}
          onChange={e=>{
            const v=videoRef.current;
            if(!v)return;
            v.pause();
            const t=Math.min(Math.max(0,playableLength-.02),e.currentTarget.valueAsNumber);
            v.currentTime=from+t; setCurrentTime(t); setScrubbed(true);
          }}/>
        <span>{playableLength.toFixed(1)}s</span>
      </div>}
      <div className="player-actions flex items-center justify-center gap-1.5 mt-3">
        {onExpand && <button className="action edit-action flex-1 !px-2" onClick={onExpand} aria-label={"Edit clip "+(index+1)}>
          <PencilSimple size={16}/>Edit
        </button>}
        {editor && hasSubtitles ?
          <div className="relative" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setPostMenu(false);}}>
            <button className="quiet !px-2" aria-expanded={postMenu} onClick={()=>setPostMenu(!postMenu)} disabled={burning}>
              {burning?"Opening…":"Post"} <CaretDown size={14}/>
            </button>
            {postMenu && <div className="post-menu">
              <button onClick={()=>{setPostMenu(false);void handleSchedule(true);}}>Post with captions</button>
              <button onClick={()=>{setPostMenu(false);void handleSchedule(false);}}>Post without captions</button>
            </div>}
          </div> :
          <button className="quiet flex-1 !px-2" onClick={()=>handleSchedule(true)} disabled={burning} title="Open scheduler">
            <Calendar size={16}/>{burning?"Opening…":"Post"}
          </button>}
        <button className="tool" onClick={handleDownload} disabled={(!videoUrl && !needsBurn)||downloading}
          aria-label={"Download clip "+(index+1)} title={needsBurn?"Download with effects":"Download clip"}>
          <DownloadSimple size={19}/>
        </button>
        {tools}
      </div>
      {burnError && <p role="alert" className="text-xs text-red-300 text-center mt-1 px-1">{burnError}</p>}
    </div>
  );
}
