"use client";

import {useEffect, useRef, useState} from "react";
import {boundedSplit, DEFAULT_SPLIT, type Split} from "@/lib/aiClips/postSlots";

type Layout={boxes:Split;on:boolean};
type State="idle"|"saving"|"saved"|"local"|"lost"|"unavailable";

/** Keep this browser's unsynced placement when the shared settings are unavailable. */
export function useTeamLayout(teamId:string|undefined,token:string|null,getToken:(fallback:string)=>Promise<string>){
  const [layout,setLayout]=useState<Layout>({boxes:DEFAULT_SPLIT,on:false});
  const [state,setState]=useState<State>("idle");
  const key="ai-split-"+teamId;
  const revision=useRef(0);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const writes=useRef(Promise.resolve());
  const auth=useRef(token);
  useEffect(()=>{auth.current=token;},[token]);
  const flushPending=useRef<(()=>void)|null>(null);
  const enabled=!!token && !!teamId;

  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    const version=revision.current;
    try{
      const previous=JSON.parse(localStorage.getItem(key)||"{}");
      setLayout({boxes:boundedSplit(previous.boxes),on:previous.on===true});
      if(previous.pending){setState("local");return;}
    }catch{}
    void (async()=>{
      try {
        const current=await getToken(auth.current!);
        const res=await fetch("/api/ai-clips/layout",{headers:{Authorization:"Bearer "+current},signal:controller.signal});
        const json=await res.json();
        if(controller.signal.aborted || version!==revision.current)return;
        if(!res.ok || json.ok===false)throw new Error();
        if(json.layout){
          const value={boxes:boundedSplit(json.layout.boxes),on:json.layout.on===true};
          setLayout(value);
          try{localStorage.setItem(key,JSON.stringify(value));}catch{}
        }
      }catch{if(!controller.signal.aborted && version===revision.current)setState("unavailable");}
    })();
    return ()=>controller.abort();
  },[enabled,key,getToken]);

  function saveSplit(boxes:Split,on:boolean) {
    const value={boxes,on};
    setLayout(value);
    const version=++revision.current;
    clearTimeout(timer.current);
    setState("saving");
    let local=false;
    const pending=JSON.stringify({...value,pending:true});
    try {localStorage.setItem(key,pending);local=true;} catch {}
    function flush(){
      window.removeEventListener("pagehide",flush);
      if(version!==revision.current)return;
      clearTimeout(timer.current);
      writes.current=writes.current.then(async()=>{
        if(version!==revision.current)return;
        try{
          const current=await getToken(auth.current!);
          const res=await fetch("/api/ai-clips/layout",{method:"POST",keepalive:true,
            signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+current,"Content-Type":"application/json"},
            body:JSON.stringify({...value,teamId})});
          if(!res.ok || !(await res.json()).ok)throw new Error();
          if(version!==revision.current)return;
          try {if(localStorage.getItem(key)===pending)localStorage.setItem(key,JSON.stringify(value));} catch {}
          setState("saved");
        }catch{if(version===revision.current)setState(local?"local":"lost");}
      });
    }
    if(flushPending.current)window.removeEventListener("pagehide",flushPending.current);
    flushPending.current=flush;
    window.addEventListener("pagehide",flush);
    timer.current=setTimeout(flush,450);
  }

  return {split:layout.boxes,splitOn:layout.on,saveSplit,state};
}
