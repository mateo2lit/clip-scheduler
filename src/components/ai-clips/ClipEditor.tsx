"use client";
import {boundedSplit, type Split, type ClipEdit} from "@/lib/aiClips/postSlots";

const input = "bg-black/50 border border-white/20 rounded-lg p-2 text-sm w-full";
export function ClipEditor({edit,duration,onChange}:{edit:ClipEdit;duration:number;onChange:(e:ClipEdit)=>void}) {
  return <div className="space-y-3 text-sm text-white/80">
    {(["start","end"] as const).map(key=><label key={key} className="block">
      {key==="start"?"Start":"End"} · {edit[key].toFixed(1)}s
      <input className="block w-full accent-violet-400" type="range" step="0.1"
        min={key==="start"?0:edit.start+0.5} max={key==="end"?duration:edit.end-0.5}
        value={edit[key]} onChange={e=>onChange({...edit,[key]:Number(e.target.value)})}/>
    </label>)}
    <p className="text-xs text-white/65">Duration {(edit.end-edit.start).toFixed(1)}s · Move either end to include more of the saved video.</p>
    {!!edit.words.length && <details>
      <summary className="cursor-pointer">Fix caption words</summary>
      <div className="mt-2 grid grid-cols-2 gap-1 max-h-60 overflow-auto">
        {edit.words.map((word,i)=>word.start<edit.end && word.end>edit.start && <input key={i}
          aria-label={"Word "+(i+1)} className={input} maxLength={100} value={word.word}
          onChange={e=>onChange({...edit,words:edit.words.map((w,k)=>k===i?{...w,word:e.target.value}:w)})}/>)}
      </div>
    </details>}
  </div>
}

export function FacecamControls({split,change}:{split:Split;change:(value:Split)=>void}){
  return <div className="rounded-xl p-4 border border-white/10 space-y-3 text-sm">
    <label>Facecam height · {split.share}%<input className="block w-full accent-violet-400" type="range" min={15} max={65} value={split.share}
      onChange={e=>change({...split,share:Number(e.target.value)})}/></label>
    <div className="grid gap-4 sm:grid-cols-2">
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
