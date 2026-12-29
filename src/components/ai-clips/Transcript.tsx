"use client";

import { useState, useRef } from "react";
import { Copy, Check, DownloadSimple, MagnifyingGlass, CaretDown, CaretRight, CaretLeft } from "@phosphor-icons/react/dist/ssr";
import { captionFile, transcriptText } from "@/lib/aiClips/transcript";
import type { ClipEdit } from "@/lib/aiClips/postSlots";

type Props = {
  edit:ClipEdit;
  change:(next:ClipEdit,key:string)=>void;
  seek:(time:number)=>void;
  adjust:(edge:"start"|"end",seconds:number)=>void;
  wordsPerGroup:number;
  number:number;
  onTranscript?:(open:boolean)=>void;
};

export function Transcript({edit,change,seek,adjust,wordsPerGroup,number,onTranscript}:Props) {
  const {words,start,end}=edit;
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState("");
  const [selected,select]=useState(()=>Math.max(0,words.findIndex(w=>w.start<end && w.end>start)));
  const [copied,setCopied]=useState("");
  const list=useRef<HTMLDivElement>(null);
  const index=Math.min(words.length-1,selected);
  const word=words[index];
  if(!word) return null;
  const included=word.start<end && word.end>start;
  const term=query.trim().toLowerCase();
  const matches=words.flatMap((w,i)=>w.word.toLowerCase().includes(term)?[i]:[]);
  const position=matches.indexOf(index);
  function jump(i:number){
    const next=words[i];
    if(!next)return;
    select(i);
    if(next.start<end && next.end>start) seek(Math.max(start,next.start));
    const button=list.current?.children[i] as HTMLElement | undefined;
    const box=list.current;
    if(button && box) {
      const delta=button.getBoundingClientRect().top-box.getBoundingClientRect().top;
      if(delta<0 || delta+button.clientHeight>box.clientHeight) box.scrollTop+=delta-box.clientHeight/2;
    }
  }
  function step(by:number){
    jump(matches[position<0 ? 0 : (position+by+matches.length)%matches.length]);
  }
  async function copy(){
    try {await navigator.clipboard.writeText(transcriptText(edit));setCopied("Copied");}
    catch {setCopied("Couldn’t copy. Allow clipboard access and try again.");}
    setTimeout(()=>setCopied(""),3000);
  }
  function download(){
    const text=captionFile(edit,wordsPerGroup);
    const link=document.createElement("a");
    const url=URL.createObjectURL(new Blob([text],{type:"application/x-subrip;charset=utf-8"}));
    link.download="clip-"+number+".srt";
    link.href=url;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  return <div className="border-y border-white/10">
    <button type="button" className="min-h-12 flex w-full items-center gap-2 font-medium" aria-expanded={open}
      onClick={()=>{setOpen(!open);onTranscript?.(!open);}}>
      <span>Fix caption words</span>
      <span className="ml-auto text-xs text-zinc-400">{words.length} words</span>
      <CaretDown className={open?"rotate-180":""}/>
    </button>
    {open && <div className="space-y-3 pb-4">
      <div className="flex items-center gap-1.5">
        <label className="relative min-w-0 flex-1">
          <MagnifyingGlass size={16} className="absolute left-3 top-3.5 text-zinc-400"/>
          <input className="pl-9 pr-2 h-11 rounded-xl w-full min-w-0 bg-white/5 border border-white/10" type="search"
            aria-label="Find a word" placeholder="Find a word" value={query}
            onChange={e=>{
              const value=e.currentTarget.value;
              setQuery(value);
              if(value.trim())jump(words.findIndex(w=>w.word.toLowerCase().includes(value.trim().toLowerCase())));
            }}
            onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();step(e.shiftKey?-1:1);}}}/>
        </label>
        <button className="tool" aria-label="Previous word" disabled={!matches.length} onClick={()=>step(-1)}><CaretLeft/></button>
        <button className="tool" aria-label="Next word" disabled={!matches.length} onClick={()=>step(1)}><CaretRight/></button>
      </div>
      {term && <p role="status" className="text-[13px] text-violet-300">
        {matches.length ? (position<0 ? matches.length+" matches" : (position+1)+" of "+matches.length) : "No matches"}
      </p>}
      <div className="rail flex flex-wrap gap-y-0.5 max-h-40 overflow-y-auto" ref={list}>
        {words.map((w,i)=>{
          const outside=w.start>=end || w.end<=start;
          return <button key={i} type="button" aria-pressed={i===index}
            className={"rounded-md px-1.5 py-1 min-h-8 break-all text-left max-w-full "+(i===index ? "bg-violet-500/35 text-violet-100 ring-inset ring-1 ring-violet-400" :
              term && matches.includes(i)?"text-violet-200 bg-violet-500/15":outside?"text-zinc-500 line-through hover:text-white":"hover:bg-white/10")}
            onClick={()=>jump(i)}>{w.word.trim()||"…"}</button>;
        })}
      </div>
      <div className="space-y-2">
        <label className="flex gap-2 items-center">
          <input value={word.word} maxLength={100} aria-label={"Word "+(index+1)} placeholder="Replace word"
            className="min-w-0 flex-1 bg-black/30 border border-white/20 rounded-xl px-3 h-11"
            onKeyDown={e=>{if(e.key==="Enter"){step(e.shiftKey?-1:1);e.currentTarget.select();}}}
            onChange={e=>change({...edit,words:words.map((w,i)=>i===index?{...w,word:e.target.value}:w)},"word"+index)}/>
          <span className="tabular-nums text-[13px] text-zinc-400">{included ? Math.max(0,word.start-start).toFixed(1)+" s":"Outside trim"}</span>
        </label>
        <div className="flex gap-2">
          <button className="quiet flex-1 !px-1" disabled={word.start>end-.5} onClick={()=>adjust("start",word.start)}>Start here</button>
          <button className="quiet flex-1 !px-1" disabled={word.end<start+.5} onClick={()=>adjust("end",word.end)}>End here</button>
        </div>
      </div>
      <p className="text-[13px] leading-5 text-zinc-400">Select a word to correct it or trim to its timestamp. Clearing a word removes its caption and keeps the audio.</p>
      <div className="flex gap-4 text-violet-300 text-[13px]">
        <button className="flex items-center gap-1.5 min-h-11 hover:underline disabled:opacity-50" disabled={!transcriptText(edit)} onClick={copy}>
          {copied==="Copied"?<Check size={16}/>:<Copy size={16}/>} {copied==="Copied"?"Copied":"Copy text"}
        </button>
        <button className="flex items-center gap-1.5 min-h-11 hover:underline disabled:opacity-50" disabled={!captionFile(edit,wordsPerGroup)} onClick={download}>
          <DownloadSimple size={16}/>Download SRT
        </button>
      </div>
      {copied && copied!=="Copied" && <p role="status" className="text-amber-200">{copied}</p>}
    </div>}
  </div>;
}
