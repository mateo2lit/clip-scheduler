"use client";

import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/app/login/supabaseClient";
import { clipSession, readClipSession } from "@/lib/aiClips/session";

export type ClipAccess = {
  user:string;
  initialToken:string;
  authToken:string;
  freshToken:(previous:string)=>Promise<string>;
};

const read=async ()=>(await supabase.auth.getSession()).data.session;

export function ClipSession({children}:{children:(access:ClipAccess)=>ReactNode}) {
  const [access,setAccess]=useState<ClipAccess | null>(null);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    let stopped=false;
    let gate:ReturnType<typeof clipSession> | undefined;
    let latest:Awaited<ReturnType<typeof read>>|undefined;
    const change=()=>{
      if(stopped) return;
      setAccess(null);
      setNotice("Your sign-in changed. Reopen AI Clips to see projects for the current account.");
    };
    const {data}=supabase.auth.onAuthStateChange((event,session)=>{
      if(stopped || event==="INITIAL_SESSION")return;
      latest=session;
      if(gate?.accept(session) && session){
        setAccess(old=>old?{...old,authToken:session.access_token}:null);
      }
    });
    async function start(){
      const initial=await readClipSession(read);
      if(stopped)return;
      const session=latest===undefined ? initial : latest;
      if(!session){
        window.location.replace("/login?redirect="+encodeURIComponent(window.location.pathname));
        return;
      }
      const user=session.user.id;
      gate=clipSession(user,read,change);
      setAccess({user,initialToken:session.access_token,authToken:session.access_token,freshToken:gate.freshToken});
    }
    start().catch(()=>{if(!stopped) setNotice("Couldn’t check your sign-in. Check your connection and try again.");});
    return ()=>{stopped=true;gate?.close();data.subscription.unsubscribe();};
  },[]);
  if(access)return children(access);
  return <main className="mx-auto max-w-xl p-8 text-center text-zinc-200">
    <p role="status">{notice || "Opening AI Clips…"}</p>
    {notice && <button type="button" className="mt-4 min-h-11 rounded-xl bg-violet-600 px-5 font-semibold text-white"
      onClick={()=>window.location.reload()}>Reopen AI Clips</button>}
  </main>;
}
