"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/app/login/supabaseClient";
import { signOut } from "@/lib/signOut";

export default function Paused() {
  const [message,setMessage] = useState("");
  async function check() {
    const {data} = await supabase.auth.getSession();
    if (!data.session) { window.location.replace("/login"); return; }
    const res = await fetch("/api/team/me",{headers:{Authorization:"Bearer "+data.session.access_token},cache:"no-store"});
    if (res.ok) window.location.replace("/dashboard");
    else setMessage(res.status === 403 ? "Access is still paused." : "Couldn’t check the plan. Try again.");
  }
  useEffect(()=>{
    const retry = () => { if (!document.hidden) void check().catch(()=>setMessage("Couldn’t check access.")); };
    retry();
    const timer = setInterval(retry,60000);
    window.addEventListener("focus",retry);
    return () => { clearInterval(timer); window.removeEventListener("focus",retry); };
  },[]);
  return <main className="flex min-h-screen items-center justify-center bg-[#09090b] p-5 text-white">
    <section className="max-w-md rounded-3xl border border-white/10 bg-white/[0.04] p-7">
      <p className="text-sm font-medium text-violet-300">Clip Dash</p>
      <h1 className="mt-3 text-2xl font-semibold">Team access is paused</h1>
      <p className="mt-3 leading-relaxed text-white/75">Your workspace no longer has the Team plan. Your role and scheduled posts are saved. You’ll have access again as soon as the owner restores Team.</p>
      <div className="mt-6 flex flex-wrap gap-4">
        <button className="rounded-xl bg-white px-4 py-3 font-medium text-black" onClick={()=>void check().catch(()=>setMessage("Couldn’t check access."))}>Check again</button>
        <button className="px-2 py-3 underline" onClick={()=>void signOut()}>Sign out</button>
      </div>
      <p role="status" className="mt-3 text-sm text-white/60">{message}</p>
    </section>
  </main>;
}
