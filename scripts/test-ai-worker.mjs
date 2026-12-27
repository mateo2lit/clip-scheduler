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
