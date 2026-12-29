"use client";

import {useCallback, useEffect, useState, useRef} from "react";
import {record,step,type Draft,type History} from "@/lib/aiClips/studio";

// Only keep this tab's latest edits. Undo history stays in memory.
// Key by upload, since progressive results need not arrive in score order.
export function useClipDrafts(project:string, user:string) {
  const key = "clipdash.edits."+user+"."+project;
  const [histories,setHistories] = useState<Record<string,History>>({});
  const [ready,setReady]=useState("");
  const [saved,setSaved]=useState(true);
  useEffect(()=>{
    if (!user) return;
    const initial:Record<string,History>={};
    try {
      const stored:Record<string,Draft> = JSON.parse(sessionStorage.getItem(key) || "{}");
      for(const [id,draft] of Object.entries(stored)){
        if(!draft || typeof draft!=="object") continue;
        if(draft.edit && (!Number.isFinite(draft.edit.start) || !Number.isFinite(draft.edit.end) ||
          !Array.isArray(draft.edit.words) || !draft.edit.words.every(w=>typeof w?.word==="string"))) continue;
        initial[id]={current:draft,past:[],future:[],at:0};
      }
    } catch {setSaved(false);}
    setHistories(initial); setReady(key);
  },[key,user]);

  const flush=useRef<(() => void) | undefined>(undefined);
  useEffect(()=>()=>flush.current?.(),[key]);
  useEffect(()=>{
    if(key!==ready) return;
    function save(){
      try {
        const drafts=Object.fromEntries(Object.entries(histories).map(([id,h])=>[id,h.current]));
        sessionStorage.setItem(key,JSON.stringify(drafts));
      }catch {setSaved(false);}
    }
    flush.current=save;
    const timer=setTimeout(save,250);
    window.addEventListener("pagehide",save);
    return ()=>{clearTimeout(timer);window.removeEventListener("pagehide",save);};
  },[histories,key,ready]);
  const change=useCallback((id:string,values:Draft,group?:string)=>{
    const at=Date.now();
    setHistories(all=>({...all,[id]:record(all[id],values,at,group)}));
  },[]);
  const undo=useCallback((id:string,redo=false)=>{
    setHistories(all=>all[id]?{...all,[id]:step(all[id],redo)}:all);
  },[]);
  return {histories,change,undo,saved};
}
