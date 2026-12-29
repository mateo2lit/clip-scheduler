import assert from "node:assert/strict";
import test from "node:test";
import { orderClips, postCopy, record, step, trim, timecode } from "../src/lib/aiClips/studio.ts";

test("sorting keeps each upload with its edit index, skips hidden clips and puts missing data last",()=>{
  const list=[{i:0},{i:1,start:33,score:65,length:17},{i:2,start:8,score:93,length:27},{i:3,start:0,score:99,length:8}];
  const indices=order=>orderClips(list,order,[3]).map(c=>c.i);
  assert.deepEqual(indices("score"),[2,1,0]);
  assert.deepEqual(indices("duration"),[1,2,0]);
  assert.deepEqual(indices("source"),[2,1,0]);
  assert.deepEqual(list.map(c=>c.i),[0,1,2,3]);
});

test("undo a whole trim gesture, redo, reset and fork a new edit",()=>{
  const edit={start:2,end:7,words:[]};
  let h=record(undefined,{mode:"square"},100);
  h=record(h,{edit},200,"start");
  h=record(h,{edit:{...edit,start:3}},300,"start");
  assert.equal(h.past.length,2);
  const back=step(h,false);
  assert.deepEqual(back.current,{mode:"square"});
  assert.deepEqual(step(back,true).current,h.current);
  const reset=record(h,{mode:undefined,edit:undefined},400);
  assert.deepEqual(step(reset,false).current,h.current);
  assert.equal(record(back,{mode:"landscape"},400).future.length,0);
  for(let i=0;i<100;i++)h=record(h,{mode:"square"},i*500);
  assert.equal(h.past.length,30);
});

test("trim handles preserve half a second and never exceed available media",()=>{
  const edit={start:4,end:12,words:[]};
  assert.equal(trim(edit,"start",-1,16).start,0);
  assert.equal(trim(edit,"end",17,16).end,16);
  assert.equal(trim(edit,"start",13,16).start,11.5);
  assert.equal(trim(edit,"end",0,16).end,4.5);
  assert.equal(trim(edit,"end",NaN,16),edit);
  assert.equal(timecode(59.8),"1:00");
  assert.equal(timecode(125),"2:05");
});

test("posting joins the title and optional body only once",()=>{
  assert.deepEqual(postCopy("That save"," That save "),{title:"That save",description:""});
  assert.deepEqual(postCopy(" That save "," Watch the replay! "),{title:"That save",description:"Watch the replay!"});
});
