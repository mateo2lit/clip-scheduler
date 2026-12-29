// Run: node --test scripts/test-browser-upload.mjs
// The upload with a progress bar sends the same request as supabase-js, and reports progress and errors.
import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { uploadWithProgress, registerCompletedUpload, RegistrationRefused, waitForUploadSession } from "../src/lib/browserUpload.ts";

/** Stands in for the browser's XMLHttpRequest; `reply(xhr)` decides how the request ends. */
function fakeXhr(reply) {
  const seen = { headers: {} };
  globalThis.XMLHttpRequest = class {
    upload = {};
    responseText = "";
    open(method, url) { Object.assign(seen, { method, url }); }
    setRequestHeader(name, value) { seen.headers[name.toLowerCase()] = value; }
    send(body) { seen.body = body; queueMicrotask(() => reply(this)); }
  };
  return seen;
}
const options = (over) => ({
  supabaseUrl: "https://project.example", anonKey: "anon", accessToken: "user-token",
  bucket: "clips", path: "team/1-clip.mp4", file: new File(["video"], "clip.mp4", { type: "video/mp4" }),
  onProgress() {}, ...over,
});

test("the request matches the one supabase-js sends for the same upload", async () => {
  const seen = fakeXhr((xhr) => { xhr.status = 200; xhr.onload(); });
  const opts = options();
  await uploadWithProgress(opts);

  let theirs;
  const client = createClient(opts.supabaseUrl, opts.anonKey, {
    accessToken: async () => opts.accessToken,
    global: { fetch: async (url, init) => { theirs = { url: String(url), ...init }; return Response.json({ Id: "1", Key: "k" }); } },
  });
  const { error } = await client.storage.from(opts.bucket).upload(opts.path, opts.file, { cacheControl: "3600", upsert: false });
  assert.equal(error, null);

  assert.equal(seen.method, theirs.method);
  assert.equal(seen.url, theirs.url);
  const headers = new Headers(theirs.headers);
  for (const name of ["authorization", "apikey", "x-upsert"]) assert.equal(seen.headers[name], headers.get(name), name);
  assert.deepEqual([...seen.body.keys()], [...theirs.body.keys()]);
  assert.equal(seen.body.get("cacheControl"), theirs.body.get("cacheControl"));
  assert.equal(await seen.body.get("").text(), "video");
});

test("progress follows the bytes sent", async () => {
  fakeXhr((xhr) => {
    xhr.upload.onprogress({ lengthComputable: true, loaded: 25, total: 100 });
    xhr.upload.onprogress({ lengthComputable: false, loaded: 30, total: 0 });
    xhr.upload.onprogress({ lengthComputable: true, loaded: 100, total: 100 });
    xhr.status = 200;
    xhr.onload();
  });
  const progress = [];
  await uploadWithProgress(options({ onProgress: (f) => progress.push(f) }));
  assert.deepEqual(progress, [0.25, 1]);
});

test("a refused upload shows storage's reason, and a dropped connection says so", async () => {
  fakeXhr((xhr) => { xhr.status = 400; xhr.responseText = JSON.stringify({ message: "The object exceeded the maximum allowed size" }); xhr.onload(); });
  await assert.rejects(uploadWithProgress(options()), /exceeded the maximum allowed size/);
  fakeXhr((xhr) => { xhr.status = 502; xhr.responseText = "<html>"; xhr.onload(); });
  await assert.rejects(uploadWithProgress(options()), /Upload failed \(502\)/);
  fakeXhr((xhr) => xhr.onerror());
  await assert.rejects(uploadWithProgress(options()), /connection dropped/);
});

test("an upload can be cancelled", async () => {
  fakeXhr(() => {});
  globalThis.XMLHttpRequest.prototype.abort = function () { this.onabort(); };
  const abort = new AbortController();
  const upload = uploadWithProgress(options({ signal: abort.signal }));
  abort.abort();
  await assert.rejects(upload, /cancelled/);
});

test("lost chunk reply resumes at Storage's offset with a fresh session token",async()=>{
  const size=6*1024*1024+3;
  const calls=[], waiting=[];
  const original=globalThis.fetch;
  let tokens=0;
  try {
    globalThis.fetch=async (endpoint,init)=>{
      calls.push([init.method,init.headers["Upload-Offset"],init.body?.size,init.headers.Authorization]);
      if(init.method==="POST") return new Response(null,{status:201,headers:{Location:"/storage/v1/upload/resumable/test"}});
      if(calls.length===2) throw new TypeError("connection lost");
      return new Response(null,{status:204,headers:{"Upload-Offset":String(init.method==="HEAD"?size-3:size)}});
    };
    await uploadWithProgress(options({file:new Blob([new Uint8Array(size)]),currentToken:async()=>String(++tokens),onReconnect:v=>waiting.push(v)}));
    assert.deepEqual(calls,[["POST",undefined,undefined,"Bearer 1"],["PATCH","0",size-3,"Bearer 2"],
      ["HEAD",undefined,undefined,"Bearer 3"],["PATCH",String(size-3),3,"Bearer 4"]]);
    assert.deepEqual(waiting,[true,false,false]);
  } finally {globalThis.fetch=original}
});

test("resume refuses a foreign destination and cancellation interrupts retry", async()=>{
  const original=globalThis.fetch;
  const currentToken=async()=>"example";
  try {
    globalThis.fetch=async()=>new Response(null,{status:201,headers:{Location:"https://other.invalid/storage/v1/upload/resumable/session"}});
    await assert.rejects(uploadWithProgress(options({currentToken})),/Unexpected upload/);
    const ctrl=new AbortController();
    globalThis.fetch=async()=>{throw new TypeError("offline")};
    await assert.rejects(uploadWithProgress(options({currentToken,signal:ctrl.signal,onReconnect:()=>ctrl.abort()})),/cancelled/);
  } finally {globalThis.fetch=original}
});

const registration = (signal, extras = {}) => ({
  registrationId: "10f4eeac-70f3-45c0-9305-b21cd973a645",
  bucket: "clips", path: "team/1790000000000-test.mp4", fileSize: 123,
  currentToken: async () => "test", onReconnect() {}, signal, ...extras,
});

test("a dropped registration reply retries the same receipt with a current login", async t => {
  const calls = [], reconnecting = [];
  let token = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, init.headers.Authorization, JSON.parse(init.body)]);
    if (calls.length === 1) throw new TypeError("disconnected");
    return Response.json({ok: true, id: calls[0][2].registration_id});
  });
  const opts = registration(new AbortController().signal, {
    currentToken: async () => "token"+(++token), onReconnect: value => reconnecting.push(value),
  });
  assert.equal(await registerCompletedUpload(opts), opts.registrationId);
  assert.deepEqual(calls.map(([url,token])=>[url,token]), [
    ["/api/uploads/create", "Bearer token1"], ["/api/uploads/create", "Bearer token2"],
  ]);
  assert.deepEqual(calls[0][2], calls[1][2]);
  assert.equal(calls[1][2].file_path, opts.path);
  assert.deepEqual(reconnecting,[true,false]);
});

test("registration respects a refusal and stop retrying interrupts a lost reply", async t => {
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    attempts++;
    return Response.json({ok:false,error:"No space"}, {status: attempts===1 ? 403 : 503});
  });
  const ctrl = new AbortController();
  await assert.rejects(registerCompletedUpload(registration(ctrl.signal)), RegistrationRefused);
  await assert.rejects(registerCompletedUpload(registration(ctrl.signal, {
    onReconnect() { ctrl.abort(); },
  })), /cancelled/);
  assert.equal(attempts, 2);
});

test("cancelling interrupts a stalled login lookup before the first byte", async () => {
  const ctrl = new AbortController();
  const pending = waitForUploadSession(new Promise(()=>{}),ctrl.signal);
  ctrl.abort();
  await assert.rejects(pending, /cancelled/);
});

test("a confirmed upload from an older server uses its assigned id without another attempt", async t => {
  const send = t.mock.method(globalThis,"fetch",async () => Response.json({ok:true,id:"assigned"}));
  assert.equal(await registerCompletedUpload(registration(new AbortController().signal)), "assigned");
  assert.equal(send.mock.callCount(),1);
});

test("cancelling an offline transfer stops a stalled session refresh", async t => {
  const send = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
  const controller = new AbortController();
  const pending = uploadWithProgress(options({
    currentToken: () => new Promise(()=>{}), signal:controller.signal,
  }));
  controller.abort();
  await assert.rejects(pending,/cancelled/);
  assert.equal(send.mock.callCount(),0);
});
