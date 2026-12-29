"use client";

import {planDeliveries,postCopy,readReceipts,type Receipt} from "@/lib/aiClips/studio";
import { X, CalendarCheck, ArrowUp, ArrowDown, CheckCircle } from "@phosphor-icons/react/dist/ssr";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { ConvertMode, SubtitleStyle } from "@/app/ai-clips/types";
import { postSlots } from "@/lib/aiClips/postSlots";

type Account = {id:string; provider:string; profile_name?:string; label?:string; needs_reconnect:boolean};
type Item = {index:number; title:string; style:SubtitleStyle; mode:ConvertMode; id:string};

export function BatchSchedule({token, jobId, items, onBusy, close, sent, groups, storageKey}: {
  close:()=>void; storageKey:string; sent:Map<string,Receipt>; groups:Map<string,string>; token:string; jobId:string; items:Item[]; onBusy:(busy:boolean)=>void;
}) {
  const [accounts,setAccounts] = useState<Account[]>([]);
  const [chosen,setChosen] = useState<string[]>([]);
  const [start,setStart] = useState("");
  const [gap,setGap] = useState(60);
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const confirmation=useRef<HTMLDivElement>(null);
  const [complete,setComplete]=useState(0);
  const [restoreFailed,setRestoreFailed]=useState(false);
  // The queue contains a snapshot of each clip's edits while this panel is open.
  // A provider retry reuses its prepared upload even if a different account failed.
  const prepared=useRef(new Map<string,string>());
  useEffect(()=>{
    try {
      for(const receipt of readReceipts(sessionStorage.getItem(storageKey))){
        if(!sent.has(receipt.target)) sent.set(receipt.target,receipt);
        groups.set(receipt.target.split("/")[0],receipt.group);
      }
    } catch {setRestoreFailed(true);}
  },[storageKey,sent,groups]);
  useEffect(()=>{if(complete) confirmation.current?.scrollIntoView({block:"nearest"});},[complete]);
  const [queue,setQueue]=useState(items);
  const [descriptions,setDescriptions]=useState<Record<string,string>>({});
  function move(index:number,by:number){
    const next=queue.slice();
    [next[index],next[index+by]]=[next[index+by],next[index]];
    setQueue(next);
  }
  const [loading,setLoading]=useState(true);
  const [privacy,setPrivacy] = useState("");
  useEffect(()=>{
    fetch("/api/platform-accounts",{headers:{Authorization:"Bearer "+token}}).then(r=>r.json())
      .then(j=>{if(j.ok) setAccounts(j.data); else setMessage("Could not load accounts.");})
      .catch(()=>setMessage("Could not load accounts.")).finally(()=>setLoading(false));
  },[token]);
  const selected = accounts.filter(a=>chosen.includes(a.id));
  const slots = postSlots(start,gap,items.length);
  const youtube = selected.some(a=>a.provider==="youtube");
  const {pending,previous}=planDeliveries(queue.map(i=>i.id),selected.map(a=>a.id),sent);
  const firstPending=queue.findIndex(item=>selected.some(a=>!sent.has(item.id+"/"+a.id)));
  const allSent=selected.length>0 && !pending.length;
  const blocked = busy || !pending.length || !slots.length || !selected.length || (youtube && !privacy);
  async function schedule(){
    if (blocked) return;
    if (new Date(slots[firstPending]).getTime() <= Date.now()) {setMessage("Choose a future start time.");return;}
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
      for(const [i,item] of queue.entries()){
        const targets=selected.filter(a=>!sent.has(item.id+"/"+a.id));
        if (!targets.length) continue;
        setMessage("Preparing clip "+(i+1)+" of "+items.length+"…");
        const group=groups.get(item.id) ?? crypto.randomUUID();
        groups.set(item.id,group);
        let upload_id=prepared.current.get(item.id);
        if(!upload_id) try {
          const render = await post("/api/ai-clips/"+jobId+"/burn-clip",{
            clip_index:item.index, subtitle_style:item.style, mode:item.mode,
          });
          upload_id=render.uploadId;
          if(!upload_id) throw new Error("Cannot prepare this clip.");
          prepared.current.set(item.id,upload_id);
        } catch(e:any){errors.push(item.title+" — "+e.message); continue;}
        for(const a of targets){
          try {
            const result=await post("/api/scheduled-posts/create",{
              upload_id, provider:a.provider, platform_account_id:a.id, group_id:group,
              ...postCopy(item.title,descriptions[item.id]??""),scheduled_for:slots[i],
              privacy_status:a.provider==="youtube"?privacy:undefined,
            });
            if (!result.scheduledPost?.id) throw new Error("Check Scheduled before retrying.");
            const target=item.id+"/"+a.id;
            sent.set(target,{target,group,time:slots[i]});
            try {sessionStorage.setItem(storageKey,JSON.stringify([...sent.values()]));}
            catch {setRestoreFailed(true);}
            total++;
          } catch(e:any){errors.push(item.title+" ("+a.provider+") — "+e.message);}
        }
      }
      if(!errors.length && total) setComplete(previous.length+total);
      setMessage(total+(total===1?" post scheduled. ":" posts scheduled. ")+errors.join(" ")+(errors.length?" Check Scheduled before retrying.":""));
    } finally {setBusy(false);onBusy(false);}
  }
  return <section className="space-y-5 p-4 sm:p-6">
    <div className="flex justify-between gap-2 items-center">
      <h2 id="batch-title" className="font-semibold text-xl">Schedule {items.length} {items.length===1?"clip":"clips"}</h2>
      <button aria-label="Close scheduling" className="tool" disabled={busy} onClick={close}><X size={18}/></button>
    </div>
    {!!complete && <div ref={confirmation} role="status" className="rounded-xl p-4 border border-emerald-400/25 bg-emerald-400/5">
      <strong className="flex items-center gap-2 text-emerald-300"><CheckCircle weight="fill" size={22}/>
        {complete} {complete===1?"post":"posts"} scheduled
      </strong>
      <p className="text-sm text-zinc-300 mt-1">{queue.length} {queue.length===1?"clip":"clips"} across {selected.length} {selected.length===1?"account":"accounts"}</p>
      <Link className="inline-flex items-center text-sm mt-3 font-medium text-emerald-200 underline underline-offset-4" href="/scheduled">View scheduled posts →</Link>
    </div>}
    <fieldset disabled={busy || !!complete} className="grid gap-2 text-sm">
      <legend className="mb-2 text-zinc-300">Accounts</legend>
      {loading && <p role="status">Loading accounts…</p>}
      {accounts.map(a=>{
        const individual = ["pinterest","tiktok"].includes(a.provider);
        return <label key={a.id} className="flex items-center gap-3 break-words min-h-11 rounded-xl border border-white/10 bg-white/5 px-3 py-2 has-checked:border-violet-400 has-disabled:text-zinc-400 cursor-pointer">
          <input type="checkbox" className="size-4 accent-violet-500 shrink-0" disabled={individual||a.needs_reconnect||(a.provider==="x" && !chosen.includes(a.id) && selected.some(s=>s.provider==="x"))}
            checked={chosen.includes(a.id)} onChange={e=>setChosen(e.target.checked ? [...chosen,a.id] : chosen.filter(id=>id!==a.id))}/>
          <span className="capitalize">{a.provider}</span> <span className="min-w-0 break-all">{a.profile_name || a.label}</span> {a.needs_reconnect ? "(reconnect)" : individual ? "(use Post for platform options)" : ""}
        </label>
      })}
      {!loading && !accounts.length && <Link className="underline" href="/settings?tab=connected">Connect accounts</Link>}
    </fieldset>
    {restoreFailed && <p role="alert" className="text-amber-200 text-sm">This browser can’t save scheduling history. Check Scheduled after refreshing.</p>}
    {!complete && !!previous.length && <div className="text-sm p-3 rounded-xl bg-emerald-400/5 text-emerald-200" role="status">
      {previous.length} already scheduled in this tab. {allSent?"Use Post on a clip to schedule it again.":"Only remaining accounts will be scheduled."} <Link href="/scheduled" className="underline">View scheduled posts</Link>
    </div>}
    {!complete && <div className="flex gap-3 flex-wrap text-sm">
      <label>First post · local time<input className="block mt-1 bg-zinc-800 h-11 p-2 rounded-lg max-w-full" type="datetime-local" disabled={busy || !!complete} value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Minutes apart<input type="number" min="1" value={gap} disabled={busy} className="block w-28 mt-1 bg-zinc-800 h-11 p-2 rounded-lg max-w-full" onChange={e=>setGap(Number(e.target.value))}/></label>
      {youtube && <label>YouTube visibility<select className="block mt-1 p-2 bg-neutral-900 rounded-lg" value={privacy} disabled={busy || !!complete} onChange={e=>setPrivacy(e.target.value)}>
        <option value="">Choose visibility</option>{["private","unlisted","public"].map(p=><option key={p}>{p}</option>)}
      </select></label>}
    </div>}
    <ol className="text-sm space-y-2 text-white/80 border-y border-white/10 py-4">
      {queue.map((item,i)=><li key={item.id}>
        <div className="flex gap-2 items-center">
          <div className="min-w-0 flex-1">
            <strong className="block font-medium break-words">{i+1}. {item.title}</strong>
            {!complete && selected.some(a=>!sent.has(item.id+"/"+a.id)) && slots[i] && <time className="tabular-nums text-violet-200">{new Date(slots[i]).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}</time>}
            {selected.filter(a=>sent.has(item.id+"/"+a.id)).map(a=>{
              const time=sent.get(item.id+"/"+a.id)!.time;
              return <div className="text-[13px] text-emerald-300" key={a.id}>
                {a.profile_name || a.label || a.provider} · <time dateTime={time}>{new Date(time).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}</time>
              </div>;
            })}
          </div>
          {!complete && !allSent && items.length>1 && <>
            <button className="tool" disabled={busy || !i} aria-label={"Move clip "+(i+1)+" up"} onClick={()=>move(i,-1)}><ArrowUp/></button>
            <button className="tool" disabled={busy || i===items.length-1} aria-label={"Move clip "+(i+1)+" down"} onClick={()=>move(i,1)}><ArrowDown/></button>
          </>}
        </div>
        {!complete && !allSent && <details>
          <summary className="text-violet-300 text-[13px] py-2">{descriptions[item.id]?"Edit description":"+ Add description"}</summary>
          <textarea disabled={busy} aria-label={"Description for clip "+(i+1)} rows={2} className="rounded-xl bg-black/25 border border-white/15 p-3 w-full"
            value={descriptions[item.id]??""} onChange={e=>setDescriptions({...descriptions,[item.id]:e.target.value})}/>
        </details>}
      </li>)}
    </ol>
    {!complete && <>
      <p className="text-[13px] text-zinc-400">Posts use the clip title and any description you add. They wait for rendering to finish.</p>
      <button disabled={blocked} onClick={schedule} className="action w-full" aria-label="Schedule selected clips"><CalendarCheck size={19}/>
        {busy?"Scheduling…":pending.length?"Schedule "+pending.length+(pending.length===1?" post":" posts"):selected.length?"Already scheduled":"Choose an account"}</button>
      {message && <p className="text-sm text-violet-200 break-words" role="status">{message} <Link className="underline" href="/scheduled">Scheduled</Link></p>}
    </>}
  </section>
}
