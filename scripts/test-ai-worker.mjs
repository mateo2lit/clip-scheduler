import assert from "node:assert/strict";
import test from "node:test";
import worker from "../worker/run.cjs";
import {existsSync} from "node:fs";
import {spawnSync} from "node:child_process";

test("the worker can load every video path and parse step outputs",()=>{
  assert.deepEqual(worker.readOutputs("A=1\nB<<boundary\nword\nboundary\n"),{A:"1",B:"word"});
  for (const [name,job] of [["ai-clips","generate"],["ai-clip-burn","burn"],["ai-clips-merge","merge"],
    ["ai-clips-transcribe-chunk","build-matrix"],["ai-clips-transcribe-chunk","transcribe"]]) {
    const steps=worker.steps(name,job);
    assert.ok(steps.length>0);
    for(const step of steps){
      const script=worker.command(step);
      assert.doesNotMatch(script,/^\s*(sudo|pip install)/m);
      assert.equal(script.includes("$"+"{{"),false,step.name);
      const shell=process.platform==="win32"?"C:/Program Files/Git/bin/bash.exe":"bash";
      if(process.platform!=="win32" || existsSync(shell)) {
        const res = spawnSync(shell,["-n"],{input:script,encoding:"utf8"});
        assert.equal(res.status,0,step.name+" "+res.stderr);
      }
    }
  }
});

function largeFixture() {
  const calls=[];
  const execute=(workflow,job,env)=>{
    if(job==="build-matrix"){
      env.batches=JSON.stringify([{first:0,last:9},{first:10,last:13}]);
      env.language="es";
    } else if(job==="transcribe"){
      calls.push([env.BATCH_FIRST,env.BATCH_LAST,env.AUDIO_LANGUAGE]);
      if(env.BATCH_FIRST==="0") throw new worker.StepFailure("One missing chunk");
    } else calls.push(job);
  };
  return {calls,execute};
}

test("a missing chunk still lets later batches run before the coverage check", async()=>{
  const {calls,execute}=largeFixture();
  await worker.runLarge("project",{},async()=>({status:"transcribing"}),execute);
  assert.deepEqual(calls,[["0","9","es"],["10","13","es"],"merge"]);
});

test("closing a project between batches skips remaining audio and merge", async()=>{
  const {calls,execute}=largeFixture();
  const row=async()=>calls.length ? null : {status:"transcribing"};
  await worker.runLarge("project",{},row,execute);
  assert.deepEqual(calls,[["0","9","es"]]);
});
