// A bounded scan of the Matroska segment header. Do not decode the streams.
export function mkvDuration(bytes:Uint8Array):number {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<12 || view.getUint32(0)!==0x1a45dfa3) return 0;
  function vint(at:number,id=false) {
    if(!bytes[at]) return null;
    const n=Math.clz32(bytes[at])-23;
    if(n>8 || at+n>bytes.length) return null;
    let value=id?bytes[at]:bytes[at] & (255>>n);
    for(let j=1;j<n;j++) value=value*256+bytes[at+j];
    return {value,next:at+n};
  }
  let at=0,scale=1000000,ticks=0,limit=bytes.length;
  while(at<limit){
    const id=vint(at,true);
    const len=id && vint(id.next);
    if(!id||!len) break;
    at=len.next;
    if(id.value===0x18538067) continue;
    if(id.value===0x1549a966){ limit=Math.min(limit,at+len.value);continue; }
    if(at+len.value>limit)break;
    if(id.value===0x2ad7b1 && len.value<=8){
      scale=0;
      for(let i=0;i<len.value;i++) scale=scale*256+bytes[at+i];
    }
    if(id.value===0x4489) ticks=len.value===8?view.getFloat64(at):len.value===4?view.getFloat32(at):0;
    at+=len.value;
  }
  const seconds=scale*ticks/1e9;
  return Number.isFinite(seconds)&&seconds>0 ? seconds:0;
}
