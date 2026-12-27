"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { ConvertMode, SubtitleStyle } from "@/app/ai-clips/types";
import { postSlots } from "@/lib/aiClips/postSlots";

type Account = {id:string; provider:string; profile_name?:string; label?:string; needs_reconnect:boolean};
type Item = {index:number; title:string; style:SubtitleStyle; mode:ConvertMode; id:string};

export function BatchSchedule({token, jobId, items, onBusy}: {
  token:string; jobId:string; items:Item[]; onBusy:(busy:boolean)=>void;
}) {
  const [accounts,setAccounts] = useState<Account[]>([]);
  const [chosen,setChosen] = useState<string[]>([]);
  const [start,setStart] = useState("");
  const [gap,setGap] = useState(60);
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const sent = useRef(new Set<string>());
  const groups = useRef(new Map<string,string>());
  const [privacy,setPrivacy] = useState("");
  useEffect(()=>{
    fetch("/api/platform-accounts",{headers:{Authorization:"Bearer "+token}}).then(r=>r.json())
      .then(j=>{if(j.ok) setAccounts(j.data); else setMessage("Could not load accounts.");})
      .catch(()=>setMessage("Could not load accounts."));
  },[token]);
  const selected = accounts.filter(a=>chosen.includes(a.id));
  const slots = postSlots(start,gap,items.length);
  const youtube = selected.some(a=>a.provider==="youtube");
  const blocked = busy || !slots.length || !selected.length || (youtube && !privacy);
  async function schedule(){
    if (blocked) return;
    if (new Date(slots[0]).getTime() <= Date.now()) {setMessage("Choose a future start time.");return;}
    setBusy(true);onBusy(true);
    const errors:string[]=[];
    let total=0;
    const post = async (url:string,data:unknown) => {
      const res = await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(data)});
      const json = await res.json();
      if(!res.ok || json.ok===false) throw new Error(json.error || "Request failed");
      return json;
    };
    try {
      for(const [i,item] of items.entries()){
        const targets=selected.filter(a=>!sent.current.has(item.id+"/"+a.id));
        if (!targets.length) continue;
        setMessage("Preparing clip "+(i+1)+" of "+items.length+"…");
        const group=groups.current.get(item.id) ?? crypto.randomUUID();
        groups.current.set(item.id,group);
        let upload_id:string;
        try {
          const render = await post("/api/ai-clips/"+jobId+"/burn-clip",{
            clip_index:item.index, subtitle_style:item.style, mode:item.mode,
          });
          upload_id=render.uploadId;
          if(!upload_id) throw new Error("Cannot prepare this clip.");
        } catch(e:any){errors.push(item.title+" — "+e.message); continue;}
        for(const a of targets){
          try {
            const result=await post("/api/scheduled-posts/create",{
              upload_id, provider:a.provider, platform_account_id:a.id, group_id:group,
              title:item.title,description:item.title,scheduled_for:slots[i],
              privacy_status:a.provider==="youtube"?privacy:undefined,
            });
            if (!result.scheduledPost?.id) throw new Error("Check Scheduled before retrying.");
            sent.current.add(item.id+"/"+a.id);total++;
          } catch(e:any){errors.push(item.title+" ("+a.provider+") — "+e.message);}
        }
      }
      setMessage(total+" posts scheduled. "+errors.join(" ")+(errors.length?" Check Scheduled before retrying.":""));
    } finally {setBusy(false);onBusy(false);}
  }
  return <section className="space-y-4 rounded-2xl border border-violet-400/30 bg-violet-500/5 p-5">
    <h2 className="font-semibold">Schedule {items.length} selected clips</h2>
    <fieldset disabled={busy} className="flex flex-wrap gap-3 text-sm">
      <legend className="mb-2 text-white/70">Accounts</legend>
      {accounts.map(a=>{
        const individual = ["pinterest","tiktok"].includes(a.provider);
        return <label key={a.id} className="flex items-center gap-2 break-all">
          <input type="checkbox" className="accent-violet-400" disabled={individual||a.needs_reconnect||(a.provider==="x" && !chosen.includes(a.id) && selected.some(s=>s.provider==="x"))}
            checked={chosen.includes(a.id)} onChange={e=>setChosen(e.target.checked ? [...chosen,a.id] : chosen.filter(id=>id!==a.id))}/>
          {a.provider} · {a.profile_name || a.label} {a.needs_reconnect ? "(reconnect)" : individual ? "(use Post for platform options)" : ""}
        </label>
      })}
      {!accounts.length && <Link className="underline" href="/settings">Connect accounts</Link>}
    </fieldset>
    <div className="flex gap-4 flex-wrap text-sm">
      <label>First post · local time<input className="block mt-1 bg-neutral-900 p-2 rounded-lg" type="datetime-local" disabled={busy} value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Minutes apart<input type="number" min="1" value={gap} disabled={busy} className="block w-28 mt-1 bg-neutral-900 p-2 rounded-lg" onChange={e=>setGap(Number(e.target.value))}/></label>
      {youtube && <label>YouTube visibility<select className="block mt-1 p-2 bg-neutral-900 rounded-lg" value={privacy} disabled={busy} onChange={e=>setPrivacy(e.target.value)}>
        <option value="">Choose visibility</option>{["private","unlisted","public"].map(p=><option key={p}>{p}</option>)}
      </select></label>}
    </div>
    <ol className="text-xs space-y-1 text-white/75">
      {items.map((item,i)=><li key={item.id}>{i+1}. {item.title} {slots[i] && " · "+new Date(slots[i]).toLocaleString()}</li>)}
    </ol>
    <p className="text-xs text-white/65">Each post uses the clip title as its description. Posts wait for rendering to finish.</p>
    <button disabled={blocked} onClick={schedule} className="rounded-xl bg-violet-600 px-4 py-2 font-medium disabled:opacity-50">Schedule selected clips</button>
    <p className="text-sm text-violet-200" role="status">{message} {message && <Link className="underline" href="/scheduled">Scheduled</Link>}</p>
  </section>
}
