"use client";

import {planDeliveries,postCopy,readReceipts,readAttempts,recoverReceipts,type Receipt,type Attempt} from "@/lib/aiClips/studio";
import { X, CalendarCheck, ArrowUp, ArrowDown, CheckCircle } from "@phosphor-icons/react/dist/ssr";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { ConvertMode, SubtitleStyle } from "@/app/ai-clips/types";
import { joinCaption, youtubeTextProblem, platformName } from "@/lib/postingRules";
import { blueskyTextProblem } from "@/lib/blueskyCaption";
import { localStart, postSlots } from "@/lib/aiClips/postSlots";

type Account = {id:string; provider:string; profile_name?:string; label?:string; needs_reconnect:boolean};
type Item = {index:number; title:string; style:SubtitleStyle; mode:ConvertMode; id:string};

export type BatchDraft = {
  start?:string; gap?:number; order?:string[];
  titles?:Record<string,string>; descriptions?:Record<string,string>;
};

export function BatchSchedule({token,getToken,attempts,draft, jobId, items, onBusy, close, sent, groups, storageKey}: {
  getToken:(fallback:string)=>Promise<string>; attempts:Map<string,Attempt>; draft:BatchDraft;
  close:()=>void; storageKey:string; sent:Map<string,Receipt>; groups:Map<string,string>; token:string; jobId:string; items:Item[]; onBusy:(busy:boolean)=>void;
}) {
  const [accounts,setAccounts] = useState<Account[]>([]);
  const [chosen,setChosen] = useState<string[]>([]);
  const [start,setStart] = useState(draft.start??"");
  const [gap,setGap] = useState(draft.gap??60);
  const [accountRetry,setAccountRetry]=useState(0);
  const [accountError,setAccountError]=useState(false);
  const submitting=useRef(false);
  const [checkFailed,setCheckFailed]=useState(false);
  const [checking,setChecking]=useState(true);
  const [checkRetry,setCheckRetry]=useState(0);
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const confirmation=useRef<HTMLDivElement>(null);
  const [complete,setComplete]=useState(0);
  const [restoreFailed,setRestoreFailed]=useState(false);
  // The queue contains a snapshot of each clip's edits while this panel is open.
  // A provider retry reuses its prepared upload even if a different account failed.
  const prepared=useRef(new Map<string,string>());
  function persist(){
    try {
      sessionStorage.setItem(storageKey,JSON.stringify([...sent.values()]));
      sessionStorage.setItem(storageKey+".pending",JSON.stringify([...attempts.values()]));
    } catch {setRestoreFailed(true);}
  }
  async function post(url:string,data:unknown) {
    const res = await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+await getToken(token),"Content-Type":"application/json"},body:JSON.stringify(data)});
    const json = await res.json().catch(()=>null);
    if(!res.ok || !json || json.ok===false) throw new Error(json?.error || "No reply. Please retry.");
    return json;
  }
  async function reconcile(stopped=()=>false){
    const list=[...attempts.values()];
    for(let i=0;i<list.length;i+=100) {
      const batch=list.slice(i,i+100);
      const result=await post("/api/ai-clips/deliveries",{ids:batch.map(a=>a.request)});
      if(stopped()) return;
      for(const receipt of recoverReceipts(batch,result.posts)){
        sent.set(receipt.target,receipt);
        attempts.delete(receipt.target);
      }
      persist();
    }
  }
  useEffect(()=>{
    let stopped=false;
    setChecking(true);
    setCheckFailed(false);
    try {
      for(const receipt of readReceipts(sessionStorage.getItem(storageKey))){
        if(!sent.has(receipt.target)) sent.set(receipt.target,receipt);
        groups.set(receipt.target.split("/")[0],receipt.group);
      }
      for(const attempt of readAttempts(sessionStorage.getItem(storageKey+".pending"))){
        if(!sent.has(attempt.target)) attempts.set(attempt.target,attempt);
        groups.set(attempt.target.split("/")[0],attempt.group);
      }
    } catch {setRestoreFailed(true);}
    reconcile(()=>stopped).catch(()=>{if(!stopped)setCheckFailed(true);})
      .finally(()=>{if(!stopped)setChecking(false);});
    return ()=>{stopped=true;};
  },[storageKey,sent,groups,attempts,checkRetry]);
  useEffect(()=>{if(complete) confirmation.current?.scrollIntoView({block:"nearest"});},[complete]);
  const [queue,setQueue]=useState(()=>{
    const order=draft.order??[];
    const rank=(item:Item)=>order.includes(item.id)?order.indexOf(item.id):Infinity;
    return items.slice().sort((a,b)=>rank(a)-rank(b));
  });
  const [titles,setTitles]=useState<Record<string,string>>(draft.titles??{});
  const [descriptions,setDescriptions]=useState<Record<string,string>>(draft.descriptions??{});
  useEffect(()=>{
    Object.assign(draft,{start,gap,titles,descriptions,order:queue.map(item=>item.id)});
  },[draft,start,gap,titles,descriptions,queue]);
  function move(index:number,by:number){
    const next=queue.slice();
    [next[index],next[index+by]]=[next[index+by],next[index]];
    setQueue(next);
  }
  const [loading,setLoading]=useState(true);
  const [privacy,setPrivacy] = useState("");
  useEffect(()=>{
    let stopped=false;
    setLoading(true);
    setAccountError(false);
    getToken(token).then(t=>fetch("/api/platform-accounts",{headers:{Authorization:"Bearer "+t}})).then(r=>r.json())
      .then(j=>{if(!j.ok || !Array.isArray(j.data))throw new Error(); if(!stopped)setAccounts(j.data);})
      .catch(()=>{if(!stopped)setAccountError(true);}).finally(()=>{if(!stopped)setLoading(false);});
    return ()=>{stopped=true;};
  },[token,getToken,accountRetry]);
  const selected = accounts.filter(a=>chosen.includes(a.id));
  const slots = postSlots(start,gap,items.length);
  const remaining=(item:Item)=>selected.filter(a=>!sent.has(item.id+"/"+a.id));
  const youtube = queue.some(item=>remaining(item).some(a=>a.provider==="youtube"));
  const {pending,previous}=planDeliveries(queue.map(i=>i.id),selected.map(a=>a.id),sent);
  const firstPending=queue.findIndex(item=>remaining(item).length>0);
  const allSent=selected.length>0 && !pending.length;
  const copy=(item:Item)=>postCopy(titles[item.id]??item.title,descriptions[item.id]??"");
  const problems=queue.map(item=>{
    const {title,description}=copy(item);
    for(const a of remaining(item)){
      if(a.provider==="youtube"){
        const issue=!title?"Add a title for YouTube.":youtubeTextProblem(title,description);
        if(issue) return issue;
      }
      if(a.provider==="bluesky"){
        const issue=blueskyTextProblem(joinCaption(title,description));
        if(issue) return issue;
      }
    }
    return null;
  });
  const blocked = busy || loading || checking || checkFailed || accountError || !pending.length || !slots.length || !selected.length || (youtube && !privacy) || problems.some(Boolean);
  async function schedule(){
    if (blocked || submitting.current) return;
    if (new Date(slots[firstPending]).getTime() <= Date.now()) {setMessage("Choose a future start time.");return;}
    submitting.current=true;
    setBusy(true);onBusy(true);
    const errors:string[]=[];
    let total=0;
    try {
      if(attempts.size){
        setMessage("Checking Scheduled…");
        try {await reconcile();}
        catch {setCheckFailed(true);setMessage("");return;}
        if(queue.every(item=>!remaining(item).length)){
          setMessage("We found your earlier posts in Scheduled.");
          return;
        }
      }
      for(const [i,item] of queue.entries()){
        const targets=remaining(item);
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
            const target=item.id+"/"+a.id;
            const request=attempts.get(target)?.request??crypto.randomUUID();
            attempts.set(target,{target,request,group,upload:upload_id});
            persist();
            const result=await post("/api/scheduled-posts/create",{
              clip_request_id:request,
              upload_id, provider:a.provider, platform_account_id:a.id, group_id:group,
              ...copy(item),scheduled_for:slots[i],
              privacy_status:a.provider==="youtube"?privacy:undefined,
            });
            if (!result.scheduledPost?.id) throw new Error("Check Scheduled before retrying.");
            sent.set(target,{target,group,time:slots[i]});
            attempts.delete(target);
            persist();
            total++;
          } catch(e:any){errors.push(item.title+" ("+a.provider+") — "+e.message);}
        }
      }
      if(!errors.length && total) setComplete(queue.length*selected.length);
      setMessage(total+(total===1?" post scheduled. ":" posts scheduled. ")+errors.join(" ")+(errors.length?" Check Scheduled before retrying.":""));
    } finally {submitting.current=false;setBusy(false);onBusy(false);}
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
          <span className="font-medium">{platformName(a.provider)}</span> <span className="min-w-0 break-all">{a.profile_name || a.label}</span> {a.needs_reconnect ? "(reconnect)" : individual ? "(use Post for platform options)" : ""}
        </label>
      })}
      {accountError && <p role="alert">Couldn’t load accounts. <button className="underline" onClick={()=>setAccountRetry(n=>n+1)}>Try again</button></p>}
      {!loading && !accountError && !accounts.length && <Link className="underline" href="/settings?tab=connected">Connect accounts</Link>}
    </fieldset>
    {checking && <p role="status" className="text-sm text-zinc-300">Checking Scheduled…</p>}
    {checkFailed && <p role="alert" className="text-amber-200 text-sm">We couldn’t confirm your previous posts. <button className="underline" onClick={()=>setCheckRetry(n=>n+1)}>Check again</button></p>}
    {restoreFailed && <p role="alert" className="text-amber-200 text-sm">This browser can’t save scheduling history. Check Scheduled after refreshing.</p>}
    {!complete && !!previous.length && <div className="text-sm p-3 rounded-xl bg-emerald-400/5 text-emerald-200" role="status">
      {previous.length} already scheduled in this tab. {allSent?"Use Post on a clip to schedule it again.":"Only remaining accounts will be scheduled."} <Link href="/scheduled" className="underline">View scheduled posts</Link>
    </div>}
    {!complete && <div className="flex gap-3 flex-wrap text-sm">
      <label>First post · local time<input className="block mt-1 bg-zinc-800 h-11 p-2 rounded-lg max-w-full" type="datetime-local" disabled={busy || !!complete} value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Minutes apart<input type="number" min="1" value={gap||""} disabled={busy} className="block w-28 mt-1 bg-zinc-800 h-11 p-2 rounded-lg max-w-full" onChange={e=>setGap(Number(e.target.value))}/></label>
      {youtube && <label>YouTube visibility<select className="block mt-1 p-2 bg-neutral-900 rounded-lg" value={privacy} disabled={busy || !!complete} onChange={e=>setPrivacy(e.target.value)}>
        <option value="">Choose visibility</option>{["private","unlisted","public"].map(p=><option key={p}>{p}</option>)}
      </select></label>}
    </div>}
    {!complete && !allSent && <div className="flex flex-wrap gap-3 items-center text-[13px] text-zinc-400">
      <span>{Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_"," ")}</span>
      <button disabled={busy} className="py-1 text-violet-300 hover:underline" onClick={()=>{
        const d=new Date(Date.now()+3600000);d.setMinutes(0,0,0);setStart(localStart(d));
      }}>Next hour</button>
      {start && !slots.length && <span className="text-amber-200" role="alert">Choose a valid local time and a whole number of minutes between 1 and 525,600.</span>}
    </div>}
    <ol className="text-sm space-y-2 text-white/80 border-y border-white/10 py-4">
      {queue.map((item,i)=><li key={item.id}>
        <div className="flex gap-2 items-center">
          <div className="min-w-0 flex-1">
            <strong className="block font-medium break-words">{i+1}. {titles[item.id]??item.title}</strong>
            {!complete && selected.some(a=>!sent.has(item.id+"/"+a.id)) && slots[i] && <time className="tabular-nums text-violet-200">{new Date(slots[i]).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}</time>}
            {selected.filter(a=>sent.has(item.id+"/"+a.id)).map(a=>{
              const {time,status}=sent.get(item.id+"/"+a.id)!;
              return <div className="text-[13px] text-emerald-300" key={a.id}>
                {a.profile_name || a.label || a.provider} · {status && status!=="scheduled" ? status.replaceAll("_"," ")+" · ":""}<time dateTime={time}>{new Date(time).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}</time>
              </div>;
            })}
          </div>
          {!complete && !allSent && items.length>1 && <>
            <button className="tool" disabled={busy || !i} aria-label={"Move clip "+(i+1)+" up"} onClick={()=>move(i,-1)}><ArrowUp/></button>
            <button className="tool" disabled={busy || i===items.length-1} aria-label={"Move clip "+(i+1)+" down"} onClick={()=>move(i,1)}><ArrowDown/></button>
          </>}
        </div>
        {!complete && (!selected.length || remaining(item).length>0) && <details>
          <summary className="text-violet-300 text-[13px] py-2">{descriptions[item.id]?"Edit description":"+ Add description"} <span className="text-zinc-400">· Edit title</span></summary>
          <input disabled={busy} aria-label={"Title for clip "+(i+1)} placeholder="Post title" className="rounded-xl bg-black/25 border border-white/15 p-3 w-full mb-2"
            value={titles[item.id]??item.title} onChange={e=>setTitles({...titles,[item.id]:e.target.value})}/>
          <textarea disabled={busy} placeholder="Description (optional)" aria-label={"Description for clip "+(i+1)} rows={2} className="rounded-xl bg-black/25 border border-white/15 p-3 w-full"
            value={descriptions[item.id]??""} onChange={e=>setDescriptions({...descriptions,[item.id]:e.target.value})}/>
        </details>}
        {problems[i] && <p role="alert" className="text-sm text-amber-200">{problems[i]}</p>}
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
