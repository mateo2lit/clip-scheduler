// Exercise the hosted dispatch command itself. Only simulated HTTP and time.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import yaml from "js-yaml";
const workflow = name => yaml.load(fs.readFileSync(new URL("../.github/workflows/" + name + ".yml", import.meta.url), "utf8"));
const trigger = workflow("ai-clips-transcribe-chunk").jobs["trigger-merge"];
const script = trigger.steps.find(s=>s.name==="Dispatch merge workflow").run.split("<<'JSEOF'\n")[1].split("\nJSEOF")[0];
const jobId = "01234567-abcd-4123-aabc-112233445566";

function fixture({responses=[], statuses=["transcribing"], patchRows=1, patchErrors=0}={}) {
  const calls = [];
  const waits = [];
  const fetch = async (url, init) => {
    const method = init.method ?? "GET";
    calls.push({url, ...init, method});
    if (method === "POST") {
      const code = responses.shift();
      if (code === "lost") throw new TypeError("connection lost");
      return new Response(null,{status: code ?? 503});
    }
    if (method === "PATCH") {
      if (patchErrors-- > 0) return new Response(null,{status:503});
      return Response.json(patchRows ? [{id:jobId}] : []);
    }
    const status = statuses.length>1 ? statuses.shift() : statuses[0];
    return Response.json(status==="transcribing" ? [{id:jobId}] : []);
  };
  const run=()=>vm.runInNewContext("(async()=>{\n"+script+"\n})()",{
    process:{env:{JOB_ID:jobId, SUPABASE_URL:"https://db.test", SUPABASE_SERVICE_ROLE_KEY:"db-key",
      GH_TOKEN:"dispatch-key", GITHUB_REPOSITORY:"org/repo"}},
    setTimeout:(resolve,ms)=>{waits.push(ms);resolve();},fetch,
    AbortSignal:{timeout:ms=>ms},
  });
  return {run,calls,waits};
}

test("a temporary dispatch failure retries only after a fresh project check",async()=>{
  const {run,calls,waits}=fixture({responses:[503,"lost",204]});
  await run();
  assert.deepEqual(calls.map(c=>c.method),["GET","POST","GET","POST","GET","POST"]);
  assert.deepEqual(waits,[3000,10000]);
  for(const call of calls){
    assert.equal(call.signal,12000);
    if(call.method==="POST") {
      assert.deepEqual(JSON.parse(call.body),{ref:"main",inputs:{job_id:jobId}});
      assert.equal(call.headers.Authorization,"Bearer dispatch-key");
      assert.equal(call.headers.apikey,undefined);
    } else {
      assert.match(call.url,/processing_path=eq.large&status=eq.transcribing/);
      assert.equal(call.headers.Authorization,"Bearer db-key");
    }
  }
});

test("a started, cancelled or completed merge is never dispatched again after a lost reply",async()=>{
  for(const status of ["detecting","failed","done"]){
    const {run,calls}=fixture({responses:["lost"],statuses:["transcribing",status]});
    await run();
    assert.deepEqual(calls.map(c=>c.method),["GET","POST","GET"]);
  }
  const lock=workflow("ai-clips-merge").jobs.merge.concurrency;
  assert.match(lock.group,/inputs\.job_id/);
  assert.equal(lock["cancel-in-progress"],false);
});

test("dispatch exhaustion releases only the matching large project, with a bounded write retry",async()=>{
  const {run,calls,waits}=fixture({patchErrors:1});
  await assert.rejects(run(),/Could not dispatch/);
  assert.equal(calls.filter(c=>c.method==="POST").length,3);
  const writes=calls.filter(c=>c.method==="PATCH");
  assert.equal(writes.length,2);
  assert.ok(waits.includes(30000));
  for(const w of writes) {
    assert.ok(w.url.includes("id=eq."+jobId+"&processing_path=eq.large&status=eq.transcribing"));
    assert.equal(JSON.parse(w.body).status,"failed");
    assert.equal(w.headers.Prefer,"return=representation");
  }
});

test("a project that moves forward during the grace period wins the status race",async()=>{
  const {run,calls}=fixture({patchRows:0});
  await run();
  assert.equal(calls.filter(c=>c.method==="PATCH").length,1);
});

test("temporary source cleanup runs after either terminal outcome in both the workflow and container",()=>{
  const steps=workflow("ai-clips").jobs.generate.steps;
  const cleanup=steps.find(s=>s.name==="Delete source video from Storage");
  assert.equal(cleanup.if,"always()");
  assert.equal(cleanup["continue-on-error"],true);
  assert.match(cleanup.run,/python3 -I scripts\/ai_clips_cleanup.py/);
  assert.ok(steps.findIndex(s=>s.name==="Mark job as done") < steps.indexOf(cleanup));
  assert.ok(steps.findIndex(s=>s.name==="Mark failed on error") < steps.indexOf(cleanup));
  assert.ok(steps.some(s=>s.with?.["sparse-checkout"]?.includes("scripts/ai_clips_cleanup.py")));
  assert.match(fs.readFileSync(new URL("../worker/Dockerfile",import.meta.url),"utf8"),/COPY scripts\/ai_clips_\*\.py/);
});
