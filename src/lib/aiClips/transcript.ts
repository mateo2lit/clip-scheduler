import { captionGroups, prepareWords } from "@/lib/captionStyle";
import { visibleWords, type ClipEdit } from "./postSlots";

function timestamp(seconds:number) {
  const ms=Math.max(0,Math.round(seconds*1000));
  const pad=(n:number)=>String(n).padStart(2,"0");
  return pad(Math.floor(ms/3600000))+":"+pad(Math.floor(ms/60000)%60)+":"+pad(Math.floor(ms/1000)%60)+","+String(ms%1000).padStart(3,"0");
}

/** Reuse the preview's word groups. Times in the sidecar start at the trimmed in point. */
export function captionFile(edit:ClipEdit, perGroup:number) {
  const groups=captionGroups(prepareWords(visibleWords(edit)),perGroup,edit.end-edit.start);
  return groups.filter(g=>Math.round(g.end*1000)>Math.round(g.start*1000)).map((g,i)=>{
    const text=g.words.map(w=>w.word).join(" ").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    return [i+1,timestamp(g.start)+" --> "+timestamp(g.end),text,""].join("\r\n");
  }).join("\r\n");
}

export function transcriptText(edit:ClipEdit) {
  return visibleWords(edit).map(w=>w.word).join(" ").replace(/\s+/g," ");
}
