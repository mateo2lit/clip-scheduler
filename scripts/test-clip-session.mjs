import test from "node:test";
import assert from "node:assert/strict";
import {clipSession,readClipSession} from "../src/lib/aiClips/session.ts";

const current={user:{id:"one"},access_token:"renewed"};
test("a long project can refresh credentials for the original account",async()=>{
  const project=clipSession("one",async()=>current,()=>assert.fail());
  assert.equal(await project.freshToken(),"renewed");
  project.close();
  await assert.rejects(project.freshToken(),/sign-in changed/);
});

test("switching accounts or signing out invalidates outstanding reads, even after signing back in", async()=>{
  for(const other of [null,{user:{id:"two"},access_token:"different"}]){
    const reply=Promise.withResolvers();
    let cleared=0;
    const project=clipSession("one",()=>reply.promise,()=>cleared++);
    const reading=project.freshToken();
    assert.equal(project.accept(other),false);
    assert.equal(project.accept(current),false);
    reply.resolve(current);
    await assert.rejects(reading,/sign-in changed/);
    assert.equal(cleared,1);
  }
});

test("a changed account cannot lend a token to an old batch even before its auth event",async()=>{
  let cleared=false;
  const project=clipSession("one",async()=>({user:{id:"two"},access_token:"other"}),()=>{cleared=true;});
  await assert.rejects(project.freshToken(),/sign-in changed/);
  assert.equal(cleared,true);
});

test("a sign-in check that never settles releases the form",async()=>{
  await assert.rejects(readClipSession(()=>new Promise(()=>{}),10),/check your sign-in/);
});
