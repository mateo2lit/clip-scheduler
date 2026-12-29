"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/app/login/supabaseClient";
import { signOut } from "@/lib/signOut";

export default function Paused() {
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const current = useRef<AbortController|null>(null);
  const check=useCallback(async () => {
    if(current.current) return;
    const controller=new AbortController();
    current.current=controller;
    setBusy(true);
    const timer=setTimeout(()=>controller.abort(),15000);
    try {
      const {data} = await supabase.auth.getSession();
      if(current.current!==controller) return;
      if (!data.session) { window.location.replace("/login"); return; }
      const res = await fetch("/api/team/me",{
        headers:{Authorization:"Bearer "+data.session.access_token},cache:"no-store",signal:controller.signal,
      });
      if(current.current!==controller) return;
      if (res.ok) { window.location.replace("/dashboard"); return; }
      if (res.status===401) {window.location.replace("/login?redirect=/dashboard");return;}
      setMessage(res.status===403 ? "Access is still paused." : "Couldn’t check the plan. Try again.");
    } catch {
      if(current.current===controller)setMessage("Couldn’t check the plan. Try again.");
    } finally {
      clearTimeout(timer);
      if(current.current===controller){current.current=null;setBusy(false);}
    }
  },[]);
  useEffect(()=>{
    const retry = () => { if (!document.hidden) void check(); };
    retry();
    const timer = setInterval(retry,60000);
    window.addEventListener("focus",retry);
    document.addEventListener("visibilitychange",retry);
    return () => {
      clearInterval(timer);
      current.current?.abort();
      current.current=null;
      window.removeEventListener("focus",retry);
      document.removeEventListener("visibilitychange",retry);
    };
  },[check]);
  return <main className="flex min-h-screen items-center justify-center bg-[#09090b] p-5 text-white">
    <section className="max-w-md rounded-3xl border border-white/10 bg-white/[0.04] p-7">
      <p className="text-sm font-medium text-violet-300">Clip Dash</p>
      <h1 className="mt-3 text-2xl font-semibold">Team access is paused</h1>
      <p className="mt-3 leading-relaxed text-white/75">Your workspace no longer has the Team plan. Your role and scheduled posts are saved. You’ll have access again as soon as the owner restores Team.</p>
      <div className="mt-6 flex flex-wrap gap-4">
        <button className="rounded-xl bg-white px-4 py-3 font-medium text-black" disabled={busy} onClick={()=>void check()}>{busy?"Checking…":"Check again"}</button>
        <button className="px-2 py-3 underline" onClick={()=>void signOut()}>Sign out</button>
      </div>
      <p className="mt-5 border-t border-white/10 pt-4 text-sm leading-relaxed text-white/70">
        To return to your own workspace, you can leave this team under{" "}
        <a className="text-violet-300 underline underline-offset-4" href="/invites">Team invites</a>.
        You’ll need a new invite to rejoin if you leave.
      </p>
      <p role="status" className="mt-3 text-sm text-white/60">{message}</p>
    </section>
  </main>;
}
