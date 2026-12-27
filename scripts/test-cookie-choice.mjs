import test from "node:test";
import assert from "node:assert/strict";
import { readSignupSource, rememberSignupSource } from "../src/lib/signupSource.ts";
test("only explicit permission enables visit attribution",()=>{
  const saved = new Map();
  globalThis.window = { location: {search:"?utm_source=visit",pathname:"/",hostname:"clipdash.org"},
    document:{referrer:""}, localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)} };
  try {
    for (const value of [undefined,"no","invalid","yes","no"]) {
      saved.set("clipdash:analytics",value);
      rememberSignupSource();
      assert.equal(!!readSignupSource(),value==="yes");
    }
  } finally { delete globalThis.window; }
});
