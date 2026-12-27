export type Word = {start:number; end:number; word:string};
export type ClipEdit = {start:number; end:number; words:Word[]};
export type Box = { x:number; y:number; width:number; height:number };
export type Split = {camera:Box; gameplay:Box; share:number};
export const DEFAULT_SPLIT:Split = {
  camera:{x:0,y:0,width:30,height:30},
  gameplay:{x:0,y:0,width:100,height:100},
  share:30,
};

export function boundedSplit(input?:Partial<Split>):Split {
  const limit=(value:number|undefined, low:number, high:number, fallback:number)=>
    Number.isFinite(value) ? Math.min(high,Math.max(low,Number(value))) : fallback;
  function box(raw:Box|undefined, base:Box) {
    const width=limit(raw?.width,5,100,base.width), height=limit(raw?.height,5,100,base.height);
    return {width,height,x:limit(raw?.x,0,100-width,base.x),y:limit(raw?.y,0,100-height,base.y)};
  }
  return {camera:box(input?.camera,DEFAULT_SPLIT.camera),gameplay:box(input?.gameplay,DEFAULT_SPLIT.gameplay),
    share:limit(input?.share,15,65,30)};
}

export function visibleWords(edit:ClipEdit) {
  return edit.words.filter(w=>w.word.trim() && w.end>edit.start && w.start<edit.end)
    .map(w=>({word:w.word.trim().slice(0,100),start:Math.max(w.start-edit.start,0),
      end:Math.min(edit.end,w.end)-edit.start}));
}

export function postSlots(start:string, minutes:number, count:number) {
  const date = Date.parse(start);
  if (!Number.isFinite(date) || !Number.isInteger(minutes) || minutes < 1 || minutes>525600) return [];
  return Array.from({length:count},(_,i)=>new Date(date + i * minutes * 60000).toISOString());
}
