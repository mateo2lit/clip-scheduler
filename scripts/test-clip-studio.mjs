import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { orderClips, planDeliveries, readReceipts, readAttempts, recoverReceipts, refreshReceipts, readBatchDraft, postCopy, record, step, trim, timecode } from "../src/lib/aiClips/studio.ts";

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

test("a partial schedule skips only confirmed destinations after reopening or reloading",()=>{
  const sent={target:"clip1/one",group:"batch1",time:"2029-01-01T10:00:00Z"};
  const receipts=new Map(readReceipts(JSON.stringify([sent,{},null])).map(r=>[r.target,r]));
  const plan=planDeliveries(["clip1","clip2"],["one","two"],receipts);
  assert.deepEqual(plan.previous,[sent]);
  assert.deepEqual(plan.pending,["clip1/two","clip2/one","clip2/two"]);
  assert.deepEqual(planDeliveries(["clip1"],["one"],receipts).pending,[]);
  assert.deepEqual(readReceipts("bad"),[]);
});

test("only a matching delivery resolves a pending request after reopening",()=>{
  const attempt={target:"clip/one",request:"r",upload:"rendered",group:"g"};
  const row={id:"r",group_id:"g",platform_account_id:"one",upload_id:"rendered",scheduled_for:"2029-01-01T10:00:00Z",status:"posted"};
  const pending=readAttempts(JSON.stringify([null,{},attempt]));
  assert.deepEqual(pending,[attempt]);
  assert.deepEqual(readAttempts("broken"),[]);
  assert.deepEqual(recoverReceipts(pending,[]),[]);
  assert.deepEqual(recoverReceipts(pending,[row]),[{...attempt,time:row.scheduled_for,status:"posted"}]);
  for(const key of ["platform_account_id","group_id","upload_id","scheduled_for"]){
    assert.equal(recoverReceipts(pending,[{...row,[key]:"changed"}])[0].status,"changed");
  }
});

test("moved and removed deliveries are shown with their actual state, never reposted implicitly",()=>{
  const receipt={target:"clip/account",group:"g",time:"2029-04-01T01:00:00Z",request:"request",upload:"up"};
  const moved={id:"request",platform_account_id:"account",group_id:"g",upload_id:"up",status:"failed",scheduled_for:"2029-04-03T10:00:00Z"};
  assert.deepEqual(refreshReceipts([receipt],[moved]),[{...receipt,time:moved.scheduled_for,status:"failed"}]);
  assert.equal(refreshReceipts([receipt],[])[0].status,"missing");
  assert.equal(refreshReceipts([receipt],[{...moved,upload_id:"other"}])[0].status,"changed");
});

test("batch draft restores editable fields and omits unrelated data",()=>{
  const draft={order:["a","b"],chosen:["acct"],start:"2029-01-01T01:20",gap:90,titles:{b:"Title"},descriptions:{a:"Before"}};
  assert.deepEqual(readBatchDraft(JSON.stringify({...draft,privacy:"public",token:"example"})),draft);
  assert.deepEqual(readBatchDraft("broken"),{});
  assert.deepEqual(readBatchDraft('{"order":[null,"ok"],"gap":"foo"}').order,["ok"]);
});

test("short screens stretch only the editor panel, so the schedule form can still scroll to its last clip",()=>{
  const css=fs.readFileSync(new URL("../src/app/ai-clips/studio.css",import.meta.url),"utf8");
  const rules=[...css.matchAll(/([^{}]+)\{[^{}]*overflow-y:visible[^{}]*\}/g)].map(m=>m[1].replace(/\/\*[^]*?\*\//g,"").trim());
  assert.deepEqual(rules,[".studio .edit-body > div > .rail"]);
});
