// Browser transfer tests with real MP4 table parsing/remux, synthetic sample
// bytes, in-memory browser storage and no external network or media files.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as mp4box from "mp4box";
import * as mux from "mp4-muxer";

const storage = () => {
  const entries = new Map();
  return { entries, getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key) };
};
const compiled = new Map();
function browser(over = {}) {
  const mocks = {
    "mp4box": mp4box, "mp4-muxer": mux,
    "@/app/login/supabaseClient": {supabase: {auth: {getSession: async () => ({data: {session: null}})}}},
  };
  const globals = {
    AbortController, Blob, File, FormData, crypto, Error, ArrayBuffer, Uint8Array, DataView,
    setTimeout: (fn, ms) => setTimeout(fn, ms <= 3000 ? 0 : ms), clearTimeout, setInterval, clearInterval,
    localStorage: storage(), sessionStorage: storage(),
    fetch: () => { throw new Error("Unmocked network call"); }, ...over,
  };
  const load = name => {
    const id = "@/lib/aiClips/" + name;
    if (mocks[id]) return mocks[id];
    if (!compiled.has(name)) {
      const src = fs.readFileSync(new URL("../src/lib/aiClips/" + name + ".ts", import.meta.url), "utf8");
      compiled.set(name, new vm.Script(ts.transpileModule(src, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText, {filename:name}));
    }
    const exports = mocks[id] = {};
    compiled.get(name).runInNewContext({ ...globals, exports, require: spec => {
      if (mocks[spec]) return mocks[spec];
      if (spec.startsWith("@/lib/aiClips/")) return load(spec.split("/").pop());
      throw new Error("Unmocked module " + spec);
    }});
    return exports;
  };
  return {load, ...globals};
}

// A real MP4 container with synthetic sample payloads. The transfer code
// remuxes them without invoking a browser decoder or a native video tool.
function recording(fastStart = false, reorder = false, rotation = 0) {
  const target = new mux.ArrayBufferTarget();
  const m = new mux.Muxer({target, fastStart: fastStart ? "in-memory" : false,
    video: { codec:"avc", width:320, height:240, rotation },
    audio: { codec:"aac", numberOfChannels:2, sampleRate:48000 },
  });
  for (let i=0; i<12; i++) {
    // I P B B in decode order, with a one-frame composition delay in the source.
    const offset = reorder ? [1,3,0,0][i%4] * 250000 : 0;
    m.addVideoChunkRaw(Uint8Array.of(i,0,1,2,3), i%4 ? "delta":"key", i*250000+offset, 250000, i ? undefined :
      { decoderConfig: { codec:"avc1.42001e", description: Uint8Array.of(1,66,0,30,255,225,0,4,103,66,0,30,1,0,1,104) }}, offset);
    m.addAudioChunkRaw(Uint8Array.of(i,5,6), "key", i*250000, 250000, i ? undefined :
      { decoderConfig: { codec:"mp4a.40.2", description: Uint8Array.of(0x11,0x90) }});
  }
  m.finalize();
  return new File([target.buffer], "recording.mp4", {type:"video/mp4"});
}

test("reordered H.264 frames retain presentation order and both remuxed tracks start at zero", async () => {
  const {load} = browser();
  const file = recording(false,true);
  for (const startSec of [0.25,1.25]) {
    const source = await load("clipEncoder").openClipSource(file);
    const clip = await source.encode({startSec, endSec:startSec+1});
    assert.equal(clip.startSec,startSec);
    assert.equal(clip.endSec,startSec+1);
    const mp4 = mp4box.createFile();
    const info = await load("audioExtractor").primeMp4WithMoov(clip.blob,mp4);
    for (const track of info.tracks) {
      const samples = mp4.getTrackById(track.id).samples;
      const times = samples.map(s=>s.cts/s.timescale);
      assert.deepEqual(times, track.type==="video" ? [0,0.75,0.25,0.5] : [0,0.25,0.5,0.75]);
    }
  }
});

test("a clip from an upright phone recording keeps the turn, so it doesn't play sideways", async () => {
  const {load} = browser();
  const matrix = async blob => {
    const mp4 = mp4box.createFile();
    const info = await load("audioExtractor").primeMp4WithMoov(blob, mp4);
    return Array.from(mp4.getTrackById(info.tracks.find(t => t.type === "video").id).tkhd.matrix);
  };
  for (const rotation of [0, 90, 180, 270]) {
    const file = recording(false, false, rotation);
    const source = await load("clipEncoder").openClipSource(file);
    const {blob} = await source.encode({startSec:1, endSec:2});
    assert.deepEqual(await matrix(blob), await matrix(file), rotation + " degrees");
  }
});

test("both front and rear indexes support a resumed audio read and a second cut without another parse", async () => {
  for (const front of [false, true]) {
    const {load} = browser();
    const {probeMp4, extractAudioChunks} = load("audioExtractor");
    const file = recording(front);
    const info = await probeMp4(file);
    assert.equal(info.durationSec, 3);
    assert.equal(info.hasAudio, true);
    const all = await Array.fromAsync(extractAudioChunks(file, {chunkSeconds:1}));
    const resumed = await Array.fromAsync(extractAudioChunks(file, {chunkSeconds:1, checkpoint:{count:1,endSec:1}}));
    assert.deepEqual(resumed.map(c=>c.index), [1,2]);
    assert.deepEqual(await resumed[0].blob.arrayBuffer(), await all[1].blob.arrayBuffer());
    const done = await Array.fromAsync(extractAudioChunks(file, {chunkSeconds:1, checkpoint:{count:3,endSec:3}}));
    assert.equal(done.length,0);
    await assert.rejects(Array.fromAsync(extractAudioChunks(file, {checkpoint:{count:1,endSec:1.1}})), /doesn't match/);
    let probes=0;
    const source = await load("clipEncoder").openClipSource({size:file.size, slice(start,end) {
      if (start===0) probes++;
      return file.slice(start,end);
    }});
    const readCount = probes;
    for (const startSec of [0,1]) {
      const clip = await source.encode({startSec, endSec:startSec+1});
      assert.equal(clip.startSec, startSec);
      assert.equal(clip.endSec, startSec+1);
      assert.equal((await probeMp4(clip.blob)).hasAudio, true);
    }
    assert.equal(probes, readCount);
    await assert.rejects(source.encode({startSec:4, endSec:5}), /outside/);
  }
});

test("a 64-bit media box is skipped without reading gigabytes and malformed indexes fail immediately", async () => {
  const {probeMp4} = browser().load("audioExtractor");
  const bytes = Buffer.from(await recording().arrayBuffer());
  const moov = bytes.subarray(bytes.indexOf("moov") - 4);
  const brand = bytes.subarray(0,bytes.readUInt32BE(0));
  const length = 5 * 1024 ** 3;
  const extended = Buffer.alloc(16);
  extended.writeUInt32BE(1,0); extended.write("mdat",4); extended.writeBigUInt64BE(BigInt(length),8);
  const file = {
    size:brand.length+length+moov.length,
    slice(start,end) {
      if (start===0) return new Blob([brand.subarray(0,end)]);
      if (start===brand.length) { assert.equal(end-start,16); return new Blob([extended]); }
      assert.equal(start,brand.length+length);
      return new Blob([moov.subarray(0,end-start)]);
    },
  };
  assert.equal((await probeMp4(file)).durationSec,3);
  await assert.rejects(probeMp4(new Blob([brand,extended])), /index/);
  await assert.rejects(probeMp4(new Blob([Uint8Array.of(0,0,0,2,1,2,3,4)])), /index/);
});

test("the local guard recognises a renamed video and refuses different bytes or duration", async () => {
  const {load,localStorage} = browser();
  const {rememberSource,checkSource,forgetSource} = load("sourceIdentity");
  const file = recording();
  await rememberSource("j", file);
  assert.equal(localStorage.entries.size,1);
  assert.match([...localStorage.entries.values()][0], /^[0-9a-f]{64}$/);
  await checkSource("j",new File([file], "renamed.mp4"),3,0.1);
  await assert.rejects(checkSource("j",new Blob([file.slice(0,-1),"a"]),3,0.1), /different recording/);
  await assert.rejects(checkSource("j",file,18,0.1), /different recording/);
  forgetSource("j");
  assert.equal(localStorage.entries.size,0);
});

test("user cancellation stops further clip reads and releases the pending transfer", async () => {
  const {load} = browser();
  const c = new AbortController();
  const source = await load("clipEncoder").openClipSource(recording(), c.signal);
  c.abort();
  await assert.rejects(source.encode({startSec:0,endSec:2}),{name:"AbortError"});
  await assert.rejects(load("transferHttp").putFile("unused",new Blob(),c.signal,()=>{}),{name:"AbortError"});
});

const ok = (extra={}) => Response.json({ok:true,...extra});
test("a refreshed tab skips saved audio and dispatches exactly once after checking the original recording", async () => {
  const calls = [];
  const localStorage = storage();
  const file = recording();
  const previous = browser({localStorage});
  await previous.load("sourceIdentity").rememberSource("j", file);
  const {load} = browser({ localStorage, fetch: async (url,opts) => {
    calls.push(url);
    if (url.endsWith("/resume")) return ok({minutes:0.1,chunkUploadToken:"token",checkpoint:{count:1,endSec:1}});
    if (url.endsWith("/audio-chunk")) {
      assert.equal(opts.body.get("index"),"1");
      assert.equal(opts.body.get("startSec"),"1");
      assert.equal(opts.body.get("endSec"),"3");
      assert.equal(opts.body.get("token"),"token");
      return ok();
    }
    assert.equal(JSON.parse(opts.body).chunksTotal,2);
    return ok();
  }});
  const {canResumeFile,resumeFile,transferFor,releaseFile} = load("sourceTransfer");
  assert.equal(canResumeFile("j"),true);
  await assert.rejects(resumeFile("j",new Blob(["wrong"]),"auth"),/different recording/);
  assert.deepEqual(calls,[]);
  await resumeFile("j",file,"auth");
  for(let i=0;i<100 && !transferFor("j")?.sent && !transferFor("j")?.error;i++) await new Promise(r=>setTimeout(r,10));
  assert.equal(transferFor("j").error,undefined);
  assert.equal(transferFor("j").progress,100);
  assert.deepEqual(calls,["/api/ai-clips/large/j/resume","/api/ai-clips/audio-chunk","/api/ai-clips/large/j/start"]);
  assert.equal(canResumeFile("j"),false);
  releaseFile("j");
  assert.equal(localStorage.entries.size,0);
});

test("an interrupted upload remains resumable without reporting the unacknowledged chunk as sent",async()=>{
  const calls = [];
  const {load} = browser({fetch:async(url)=>{
    calls.push(url);
    return new Response("server detail", {status:503});
  }});
  const {stageFile,sendFile,transferFor,canResumeFile,releaseFile}=load("sourceTransfer");
  stageFile("j",{file:recording(),chunkUploadToken:"token",minutes:0.1});
  await sendFile("j","auth");
  assert.deepEqual(calls, Array(3).fill("/api/ai-clips/audio-chunk"));
  assert.doesNotMatch(transferFor("j").error,/server detail/);
  assert.equal(transferFor("j").progress,0);
  assert.equal(canResumeFile("j"),true);
  releaseFile("j");
});

function xhrMock(send) {
  return class {
    upload={}; status=200;
    open(method,url){assert.equal(method,"PUT");assert.equal(url,"signed");}
    setRequestHeader(){}
    send(blob){send(this,blob);}
    abort(){this.onabort();}
  };
}
const project={id:"j",source_duration_minutes:0.1,result_moments_json:[{start_sec:0,end_sec:1,upload_id:"saved"},{start_sec:1,end_sec:3}]};

test("lost registration and checkpoint responses recover without a second PUT or duplicate upload row",async()=>{
  let puts=0,signs=0,creates=0,checks=0,saves=0,refreshes=0;
  const phases=[];
  const {load,sessionStorage}=browser({
    XMLHttpRequest:xhrMock(xhr=>{puts++;xhr.onload();}),
    fetch:async(url,opts)=>{
      const b=JSON.parse(opts.body);
      if(url.endsWith("/clip-upload-url")){
        assert.equal(b.index,1);
        if(b.uploadedPath){checks++;return ok({existingId:"new"});}
        signs++;return ok({path:"path",uploadUrl:"signed"});
      }
      if(url.endsWith("/uploads/create")){creates++;throw new TypeError("response lost");}
      assert.equal(b.clip.upload_id,"new");
      assert.equal(b.clip.index,1);
      if(++saves===1) return new Response(null,{status:502});
      return ok();
    },
  });
  await load("finishLargeJob").finishLargeJob(recording(),project,async()=>"auth",p=>phases.push(p.phase),
    async()=>{refreshes++;throw new TypeError("display refresh interrupted");},new AbortController().signal);
  assert.deepEqual({puts,signs,creates,checks,saves,refreshes},{puts:1,signs:1,creates:1,checks:1,saves:2,refreshes:1});
  assert.deepEqual(phases,["cutting","uploading","saving"]);
  assert.equal(sessionStorage.entries.size,0);
});

test("a page reload after storage succeeds only replays the missing project checkpoint",async()=>{
  let puts=0,saves=0;
  const sessionStorage=storage();
  const file=recording();
  const attempt=()=>browser({sessionStorage,XMLHttpRequest:xhrMock(xhr=>{puts++;xhr.onload();}),
    fetch:async url=>{
      if(url.endsWith("/clip-upload-url"))return ok({path:"path",uploadUrl:"signed"});
      if(url.endsWith("/uploads/create"))return ok({id:"new"});
      if(++saves<=3)return new Response(null,{status:503});
      return ok();
    },
  }).load("finishLargeJob").finishLargeJob(file,project,async()=>"auth",()=>{},async()=>{},new AbortController().signal);
  await assert.rejects(attempt(),/connection/);
  assert.equal(sessionStorage.entries.size,1);
  assert.doesNotMatch([...sessionStorage.entries.values()][0],/signed|auth|recording/);
  await attempt();
  assert.equal(puts,1);
  assert.equal(saves,4);
  assert.equal(sessionStorage.entries.size,0);
});

test("cancelling an in-flight PUT makes no follow-up requests",async()=>{
  const c = new AbortController();
  let calls=0;
  const {load}=browser({XMLHttpRequest:xhrMock(()=>c.abort()),fetch:async()=>{
    calls++;return ok({path:"path",uploadUrl:"signed"});
  }});
  await assert.rejects(load("finishLargeJob").finishLargeJob(recording(),project,async()=>"auth",()=>{},async()=>{},c.signal),
    {name:"AbortError"});
  assert.equal(calls,1);
});

test("a bad moment does not stop later clips, and retry skips everything already saved",async()=>{
  const signed=[], saved=[];
  const {load}=browser({
    XMLHttpRequest:xhrMock(xhr=>xhr.onload()),
    fetch:async(url,opts)=>{
      const body=JSON.parse(opts.body);
      if(url.endsWith("/clip-upload-url")){
        signed.push(body.index);
        return ok({path:"path",uploadUrl:"signed"});
      }
      if(url.endsWith("/uploads/create")) return ok({id:"upload"+signed.at(-1)});
      saved.push(body.clip.index);
      return ok();
    }
  });
  const job={id:"partial",source_duration_minutes:.1,result_moments_json:[
    {start_sec:0,end_sec:1,upload_id:"existing"},{start_sec:20,end_sec:21},{start_sec:2,end_sec:3}
  ]};
  const attempt=()=>load("finishLargeJob").finishLargeJob(recording(),job,async()=>"auth",()=>{},async()=>{},new AbortController().signal);
  await assert.rejects(attempt(),/moment 2.*Saved clips will be skipped/);
  assert.deepEqual(saved,[2]);
  job.result_moments_json[2].upload_id="upload2";
  job.result_moments_json[1]={start_sec:1,end_sec:2};
  await attempt();
  assert.deepEqual(signed,[2,1]);
  assert.deepEqual(saved,[2,1]);
});
