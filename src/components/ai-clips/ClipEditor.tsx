"use client";
import {boundedSplit, type Split, type ClipEdit} from "@/lib/aiClips/postSlots";

import { useEffect, useRef, useState } from "react";
import { Transcript } from "./Transcript";
import { trim } from "@/lib/aiClips/studio";

const input = "bg-black/30 border border-white/15 rounded-lg px-3 h-11 text-sm w-full";
export function ClipEditor({edit,duration,onChange,seek,wordsPerGroup,number,onTranscript}:{
  onTranscript?:(open:boolean)=>void;
  wordsPerGroup:number;number:number;
  edit:ClipEdit;duration:number;onChange:(e:ClipEdit,key:string)=>void;seek:(t:number)=>void;
}) {
  const [front,setFront]=useState("end");
  const [field,setField]=useState<{key:string;text:string}>();
  function adjust(key:"start"|"end",n:number){
    const next=trim(edit,key,n,duration);
    onChange(next,key);
    seek(key==="start"?next.start:next.end-.1);
  }
  const edges=["start","end"] as const;
  return <div className="space-y-3 text-sm text-zinc-200">
    <div className="flex justify-between items-center"><strong>Trim clip</strong>
      <span className="text-violet-300 tabular-nums">{(edit.end-edit.start).toFixed(1)} s</span>
    </div>
    <div className="relative h-11 rounded-lg bg-black/30">
      <div className="absolute inset-x-2 inset-y-1.5 rounded bg-white/5">
        <div className="absolute inset-y-0 bg-violet-500/35 border-y border-violet-400/60" style={{
          left: edit.start/duration*100+"%",right:(1-edit.end/duration)*100+"%",
          backgroundImage:"repeating-linear-gradient(90deg,transparent 0 7px,#ffffff26 7px 8px)"
        }}/>
      </div>
      {edges.map(key=><input key={key} className="trim-handles" type="range" aria-label={"Trim "+key}
        style={{zIndex:front===key?2:1}} step="0.1" min={0} max={duration} value={edit[key]}
        onFocus={()=>setFront(key)} onChange={e=>adjust(key,e.target.valueAsNumber)}/>)}
    </div>
    <div className="grid grid-cols-2 gap-3">
      {edges.map(key=><label key={key} className="space-y-1 block text-zinc-400">{key==="start"?"Start":"End"} (s)
        <input type="number" className={input+" mt-1 text-white tabular-nums"} step=".1" min={0} max={duration}
          value={field?.key===key?field.text:edit[key].toFixed(1)}
          onChange={e=>setField({key,text:e.target.value})}
          onKeyDown={e=>{if(e.key==="Enter") e.currentTarget.blur();}}
          onBlur={e=>{if(field?.key===key && field.text) adjust(key,e.target.valueAsNumber);setField(undefined);}}/>
      </label>)}
    </div>
    <p className="text-[13px] leading-5 text-zinc-400">Drag either edge or type a time. The preview loops over your selection.</p>
    {!!edit.words.length && <Transcript onTranscript={onTranscript} edit={edit} change={onChange} adjust={adjust} seek={seek} wordsPerGroup={wordsPerGroup} number={number}/>}
  </div>
}

export function FacecamControls({split,change,source}:{split:Split;change:(value:Split)=>void;source?:HTMLVideoElement|null}){
  const [part,setPart]=useState<"camera"|"gameplay">("camera");
  const frame=useRef<HTMLCanvasElement>(null);
  const origin=useRef<{x:number;y:number;box:Split["camera"];resize:boolean}|undefined>(undefined);
  const box=split[part];
  useEffect(()=>{
    const canvas=frame.current;
    if(!canvas || !source)return;
    const draw=()=>{
      if(source.readyState<2)return;
      canvas.width=640;
      canvas.height=Math.round(640*source.videoHeight/source.videoWidth);
      canvas.getContext("2d")?.drawImage(source,0,0,canvas.width,canvas.height);
    };
    draw();
    source.addEventListener("loadeddata",draw);source.addEventListener("seeked",draw);source.addEventListener("pause",draw);
    return ()=>{source.removeEventListener("loadeddata",draw);source.removeEventListener("seeked",draw);source.removeEventListener("pause",draw);};
  },[source]);
  return <div className="rounded-xl p-4 border border-white/10 space-y-3 text-sm">
    {source && <>
      <div className="flex gap-2">
        {(["camera","gameplay"] as const).map(k=><button className="quiet flex-1 !px-2" key={k} aria-pressed={part===k} onClick={()=>setPart(k)}>
          {k==="camera"?"Facecam":"Gameplay"}</button>)}
      </div>
      <div className="relative rounded-lg overflow-hidden">
        <canvas className="w-full" ref={frame}/>
        <div role="group" aria-label="Move crop" className="absolute border-2 border-violet-300 touch-none cursor-grab shadow-[0_0_0_600px_#0007]"
          style={{left:box.x+"%",top:box.y+"%",width:box.width+"%",height:box.height+"%"}}
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);origin.current={x:e.clientX,y:e.clientY,box,resize:!!(e.target as HTMLElement).closest("[data-resize]")};}}
          onLostPointerCapture={()=>{origin.current=undefined;}}
          onPointerMove={e=>{
            if(!origin.current || !frame.current) return;
            const r=frame.current.getBoundingClientRect();
            if(!r.width || !r.height)return;
            const base=origin.current.box;
            const x=Math.round((e.clientX-origin.current.x)*100/r.width);
            const y=Math.round((e.clientY-origin.current.y)*100/r.height);
            const next=origin.current.resize
              ? {...base,width:Math.min(100-base.x,base.width+x),height:Math.min(100-base.y,base.height+y)}
              : {...base,x:base.x+x,y:base.y+y};
            change(boundedSplit({...split,[part]:next}));
          }}>
          <span data-resize="" aria-hidden="true" className="absolute bottom-0 right-0 cursor-nwse-resize w-8 h-8 grid items-end justify-end">
            <span className="block rounded-tl-lg bg-violet-300 border border-violet-950 w-4 h-4"/>
          </span>
        </div>
      </div>
      <p className="text-xs text-zinc-400">Drag the box to move it or drag the lower corner to resize.</p>
    </>}
    <label>Facecam height · {split.share}%<input className="block w-full accent-violet-400" type="range" min={15} max={65} value={split.share}
      onChange={e=>change({...split,share:Number(e.target.value)})}/></label>
    <div className="grid gap-4 lg:grid-cols-2">
      {(["camera","gameplay"] as const).map(part=><fieldset key={part} className="min-w-0 grid grid-cols-2 gap-3">
        <legend className="mb-2">{part==="camera"?"Facecam · top":"Gameplay · bottom"}</legend>
        {(["width","height","x","y"] as const).map(k=>{
          const size=k==="width"||k==="height";
          return <label className="text-xs text-white/70" key={k}>
            {k==="x"?"Left":k==="y"?"Top":k} · {split[part][k]}%
            <input type="range" className="block w-full accent-violet-400" min={size?5:0}
              max={size?100:100-split[part][k==="x"?"width":"height"]} value={split[part][k]}
              onChange={e=>change(boundedSplit({...split,[part]:{...split[part],[k]:Number(e.target.value)}}))}/>
          </label>;
        })}
      </fieldset>)}
    </div>
  </div>
}
