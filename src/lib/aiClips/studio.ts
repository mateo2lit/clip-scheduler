import type { ClipEdit } from "./postSlots";
import type { ConvertMode, SubtitleStyle } from "@/app/ai-clips/types";

export type Draft = { style?: SubtitleStyle; mode?: ConvertMode; edit?: ClipEdit };
export type History = { past: Draft[]; current: Draft; future: Draft[]; at: number; group?: string };

export function record(history: History | undefined, changes: Draft, at: number, group?: string): History {
  const {past=[],current={}} = history ?? {};
  const merge = group && history?.group === group && at - history.at < 450 && !history.future.length;
  return {past: merge ? past : [...past.slice(-29), current], current:{...current,...changes}, future:[], at, group};
}

export function step(history:History, redo:boolean):History {
  const {past,current,future}=history;
  if (redo) return future.length ? {past:[...past,current],current:future[0],future:future.slice(1),at:0} : history;
  return past.length ? {past:past.slice(0,-1),current:past[past.length-1],future:[current,...future],at:0} : history;
}

export type Order = "score" | "source" | "duration";
type PickInfo = {i:number; score?:number; start?:number; length?:number};

export function orderClips<T extends PickInfo>(clips:T[],order:Order,hidden:number[]) {
  return clips.filter(c=>!hidden.includes(c.i)).sort((a,b)=>{
    if (order==="score") return (b.score??-1)-(a.score??-1) || a.i-b.i;
    const key=order==="source"?"start":"length";
    return (a[key]??Infinity)-(b[key]??Infinity) || a.i-b.i;
  });
}

export function trim(edit:ClipEdit,key:"start"|"end",value:number,duration:number):ClipEdit {
  if(!Number.isFinite(value) || duration < .5) return edit;
  const min = key==="start" ? 0 : edit.start+.5;
  const max = key==="start" ? edit.end-.5 : duration;
  return {...edit,[key]:Math.min(max,Math.max(min,value))};
}

export function timecode(seconds:number) {
  const total=Math.max(0,Math.round(seconds));
  return Math.floor(total/60)+":"+String(total%60).padStart(2,"0");
}

// Most destinations join these fields into one caption. Never repeat the title.
export function postCopy(title:string,description:string) {
  const body=description.trim();
  return {title:title.trim(),description:body===title.trim()?"":body};
}

// A receipt lives only in this tab. Never cache a signed URL, token or video.
export type Receipt = { target:string; group:string; time:string; status?:string };
export type Attempt = {target:string; group:string; upload:string; request:string};

export function readAttempts(value:string|null):Attempt[] {
  try {
    const rows=JSON.parse(value||"[]");
    return Array.isArray(rows)?rows.filter(a=>typeof a?.target==="string" &&
      typeof a.group==="string" && typeof a.upload==="string" && typeof a.request==="string"):[];
  } catch {return [];}
}

type Delivery = {id:string; platform_account_id:string; upload_id:string; group_id:string; scheduled_for:string; status:string};

export function recoverReceipts(pending:Attempt[], posts:Delivery[]) {
  const restored:Receipt[]=[];
  for (const a of pending) {
    const post=posts.find(p=>p.id===a.request);
    if (!post) continue;
    if (post.group_id!==a.group || post.upload_id!==a.upload ||
        post.platform_account_id!==a.target.split("/")[1] || !Number.isFinite(Date.parse(post.scheduled_for))) {
      throw new Error("This post changed. Check Scheduled before retrying.");
    }
    restored.push({target:a.target,group:a.group,time:post.scheduled_for,status:post.status});
  }
  return restored;
}
export function readReceipts(value:string|null):Receipt[] {
  try {
    const rows=JSON.parse(value||"[]");
    return Array.isArray(rows)?rows.filter(r=>typeof r?.target==="string" &&
      typeof r.group==="string" && typeof r.time==="string" && Number.isFinite(Date.parse(r.time))):[];
  } catch { return []; }
}

export function planDeliveries(ids:string[],accounts:string[],receipts:Map<string,Receipt>) {
  const pending:string[]=[];
  const previous:Receipt[]=[];
  for(const id of ids) for(const account of accounts){
    const key=id+"/"+account;
    const receipt=receipts.get(key);
    if(receipt) previous.push(receipt);
    else pending.push(key);
  }
  return {pending,previous};
}
