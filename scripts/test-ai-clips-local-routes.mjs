// Route-level transfer recovery. No credentials, jobs or storage calls leave the test process.
import assert from "node:assert/strict";
import test from "node:test";
import { loadTs, callRoute, nextServer, teamAuthAs, fakeDb } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const now = Date.parse("2026-12-27T10:00:00Z");
const original = { id:"j", processing_path:"large", status:"uploading", source_duration_minutes:31,
  user_id:"u", team_id:"t", created_at:new Date(now-700000).toISOString(), updated_at:new Date(now-30000).toISOString() };
const team = { id:"t", plan:"team", plan_status:"active" };
const audio = [0,1].map(i => ({job_id:"j",chunk_index:i,start_sec:i*30,end_sec:i*30+30,status:"uploaded"}));
function store({job={},chunks=audio,plan={},uploads=[]}={}) {
  return fakeSupabase({ai_clip_jobs:[{...original,...job}],ai_clip_audio_chunks:chunks,teams:[{...team,...plan}],uploads});
}
const resume = "large/[id]/resume";
const start = "large/[id]/start";
async function run(path, client, {body={},userId="u",teamId="t",signChunkUploadToken=()=>"test-token"}={}) {
  const route = loadTs("src/app/api/ai-clips/"+path+"/route.ts", {
    now, mocks: {
      "next/server": nextServer, "@/lib/supabaseAdmin":{supabaseAdmin:client},
      "@/lib/teamAuth":teamAuthAs({userId,teamId,role:"owner"}),
      "@/lib/aiClipJobs":{reapStaleAiClipJobs:async()=>0},
      "@/lib/aiClipsTokens":{signChunkUploadToken},
    },
  });
  return callRoute(route.POST,{method:"POST",params:{id:"j"},body});
}

test("resume only returns the original owner's continuous uploaded audio, without creating another project", async()=>{
  const fake=store({chunks:[audio[1],audio[0],{...audio[0],job_id:"other"}]});
  const result=await run(resume,fake.client);
  assert.equal(result.status,200);
  assert.deepEqual(result.body.checkpoint,{count:2,endSec:60});
  assert.equal(result.body.chunkUploadToken,"test-token");
  assert.equal(result.body.minutes,31);
  assert.equal(result.headers.get("cache-control"),"no-store");
  assert.equal(fake.tables.ai_clip_jobs.length,1);
  assert.equal(fake.tables.ai_clip_jobs[0].updated_at,new Date(now).toISOString());
  assert.equal(fake.tables.ai_clip_jobs[0].source_duration_minutes,31);
});

test("pending uploads with no saved audio and a missed status update both recover",async()=>{
  for(const chunks of [[],audio]){
    const fake=store({job:{status:"pending"},chunks});
    const result=await run(resume,fake.client);
    assert.equal(result.status,200);
    assert.equal(result.body.checkpoint.count,chunks.length);
    assert.equal(fake.tables.ai_clip_jobs[0].status,chunks.length?"uploading":"pending");
  }
});

test("never reissues an upload token to another user or team, or for stale, cancelled or processing jobs",async()=>{
  for (const [seed,auth,status] of [
    [{},{userId:"other"},404], [{},{teamId:"other"},404], [{plan:{plan:"creator"}},{},403],
    [{plan:{plan_status:"past_due"}},{},403], [{job:{status:"failed"}},{},409],
    [{job:{status:"transcribing"}},{},409], [{job:{processing_path:"small"}},{},409],
    [{job:{updated_at:new Date(now-610000).toISOString()}},{},409],
    [{chunks:[{...audio[0],status:"done"}]},{},409],
  ]) {
    let signed=false;
    const result=await run(resume,store(seed).client,{...auth,signChunkUploadToken:()=>{signed=true;}});
    assert.equal(result.status,status,JSON.stringify(seed));
    assert.equal(signed,false);
  }
});

test("neither resume nor start accepts missing, negative, overlapping or gapped audio",async()=>{
  for(const chunks of [[audio[1]],[audio[0],{...audio[1],start_sec:31}],[audio[0],{...audio[1],start_sec:29}],
      [{...audio[0],start_sec:-1}],[{...audio[0],end_sec:0}],[{...audio[0],start_sec:null}]]){
    for(const path of [resume,start]){
      const fake=store({chunks});
      assert.equal((await run(path,fake.client)).status,409);
      assert.equal(fake.tables.ai_clip_jobs[0].status,"uploading");
    }
  }
  assert.equal((await run(start,store().client,{body:{chunksTotal:3}})).status,409,"missing tail");
});

test("a failed allowance, active-project or plan lookup cannot reserve a project, and a token failure is harmless",async()=>{
  for(const failure of ["plan","active","minutes","token"]){
    const db=fakeDb({
      teams:()=>failure==="plan"?{error:{}}:{data:team},
      ai_clip_jobs:q=>{
        const active=q.ops.includes("limit");
        if((active && failure==="active")||(!active&&failure==="minutes"))return {data:null,error:{message:"private"}};
        return {data:[]};
      },
    });
    const result=await run("prepare-large",db,{body:{source_duration_minutes:35},signChunkUploadToken:()=>{throw new Error("private");}});
    assert.equal(result.status,failure==="token"?500:503);
    assert.doesNotMatch(JSON.stringify(result.body),/private/);
    assert.equal(db.queries.some(q=>q.ops.includes("insert")),false);
  }
});

test("a large project that loses a race for the team's one place is told so",async()=>{
  const db=fakeDb({teams:()=>({data:team}),
    ai_clip_jobs:q=>q.ops.includes("insert")?{error:{code:"23505"}}:{data:[]}});
  const result=await run("prepare-large",db,{body:{source_duration_minutes:35}});
  assert.equal(result.status,409);
  assert.match(result.body.error,/Another project just started/);
});

test("a recheck of a longer recording waits for the monthly usage query",async()=>{
  const db=fakeDb({
    ai_clip_jobs:q=>q.ops.includes("gte")?{data:null,error:{}}:{data:{...original,source_duration_minutes:1}},
    ai_clip_audio_chunks:()=>({data:[{...audio[0],end_sec:150}]}),
  });
  const result=await run(start,db);
  assert.equal(result.status,503);
  assert.equal(db.queries.some(q=>q.payload),false);
});

test("lost upload registration responses resolve against the same team, project and moment only",async()=>{
  const job={status:"done",result_moments_json:[{start_sec:0,end_sec:1},{start_sec:2,end_sec:3,upload_id:"done"}]};
  const path="t/ai_j_0_abc.mp4";
  const fake=store({job,uploads:[
    {id:"mine",team_id:"t",file_path:path,storage_deleted:false},
    {id:"gone",team_id:"t",file_path:path+"gone",storage_deleted:true},
    {id:"other",team_id:"q",file_path:path+"foreign",storage_deleted:false},
  ]});
  const check=(index,uploadedPath)=>run("[id]/clip-upload-url",fake.client,{body:{index,uploadedPath}});
  assert.equal((await check(0,path)).body.existingId,"mine");
  assert.equal((await check(0,path+"gone")).body.existingId,null);
  assert.equal((await check(0,path+"foreign")).body.existingId,null);
  assert.equal((await check(0,"t/ai_other_0_abc.mp4")).status,400);
  assert.equal((await check(1,path)).status,409);
  assert.equal((await check(3,path)).status,400);
});

test("a legacy all-at-once save can't duplicate a clip or replace a visible result",async()=>{
  const moments=[{start_sec:1,end_sec:5},{start_sec:6,end_sec:8}];
  const check=(ids,existing)=>run("[id]/clips",store({job:{status:"done",result_moments_json:moments,result_upload_ids:existing}}).client,
    {body:{clips:ids.map((upload_id,i)=>({upload_id,start_sec:moments[i].start_sec}))}});
  assert.equal((await check(["a","a"],[])).status,400);
  assert.equal((await check(["a","b"],["other"])).status,409);
  assert.equal((await check(["a","b"],["a","b"])).status,200);
});

test("layout storage is scoped by team and an unavailable shared layout reports an error",async()=>{
  const body={teamId:"t",on:true,boxes:{share:90}};
  const db=fakeDb({teams:()=>({data:team}),ai_clip_layouts:()=>({error:{message:"not available"}})});
  const fail=await run("layout",db,{body});
  assert.equal(fail.status,503);
  assert.equal(fail.body.ok,false);
  assert.equal((await run("layout",db,{body:{...body,teamId:"other"}})).status,403);
  const fake=fakeDb({teams:()=>({data:team}),ai_clip_layouts:()=>({error:null})});
  assert.equal((await run("layout",fake,{body})).body.ok,true);
  const row=fake.queries.find(q=>q.table==="ai_clip_layouts" && q.ops.includes("upsert")).payload;
  assert.equal(row.team_id,"t");
  assert.equal(row.layout.boxes.share,65);
});
