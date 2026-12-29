import test from "node:test";
import assert from "node:assert/strict";
import {postSlots,boundedSplit,visibleWords} from "../src/lib/aiClips/postSlots.ts";

test("clip times follow the trim and keep partial words",()=>{
  const words=[{start:1,end:2,word:"test"},{start:2,end:3,word:" corrected "},{start:3,end:4,word:""}];
  assert.deepEqual(visibleWords({start:1.5,end:2.5,words}),[
    {start:0,end:.5,word:"test"},{start:.5,end:1,word:"corrected"}]);
});
test("camera and gameplay stay inside the source",()=>{
  const split=boundedSplit({camera:{x:94,y:-5,width:50,height:110},share:250});
  assert.deepEqual(split.camera,{x:50,y:0,width:50,height:100});
  assert.equal(split.share,65);
});
test("spacing crosses midnight and rejects zero or invalid dates",()=>{
  assert.deepEqual(postSlots("2026-06-10T23:55:00Z",10,2),["2026-06-10T23:55:00.000Z","2026-06-11T00:05:00.000Z"]);
  assert.deepEqual(postSlots("bad",5,3),[]);
  assert.deepEqual(postSlots("2026-01-01",0,2),[]);
});

import {mkvDuration} from "../src/lib/aiClips/mkvDuration.ts";
test("Matroska headers give duration without HEVC decoding",()=>{
 const bytes=Uint8Array.from([26,69,223,163,128,24,83,128,103,255,21,73,169,102,135,68,137,132,0,0,0,0]);
 new DataView(bytes.buffer).setFloat32(18,12500);
 assert.equal(mkvDuration(bytes),12.5);
 assert.equal(mkvDuration(bytes.subarray(0,20)),0);
});

test("skip impossible local times and dates instead of silently changing them",()=>{
  const zone=process.env.TZ;
  try {
    process.env.TZ="America/New_York";
    assert.deepEqual(postSlots("2026-03-08T02:30",60,2),[]);
    assert.deepEqual(postSlots("2026-02-30T11:30",60,2),[]);
    assert.deepEqual(postSlots("2026-03-08T01:30",60,2),["2026-03-08T06:30:00.000Z","2026-03-08T07:30:00.000Z"]);
    assert.deepEqual(postSlots("2026-04-10T09:00",.5,2),[]);
    assert.deepEqual(postSlots("2026-04-10T09:00",60,1e10),[]);
  } finally {if(zone===undefined)delete process.env.TZ;else process.env.TZ=zone;}
});
