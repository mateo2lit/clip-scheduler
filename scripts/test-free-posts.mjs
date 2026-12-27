import test from "node:test";
import assert from "node:assert/strict";
import {freeRemaining, paidLink, reserved} from "../src/lib/freePosts.ts";
const team = {plan_status:"inactive"};
const db = {from:()=>({select:()=>({eq:async()=>({data:[{post_id:"a",batch:"1"},{post_id:"b",batch:"1"},{post_id:"c",batch:"2"}]})})})};
test("free posts count groups and only reserved destinations may publish",async()=>{
  assert.equal(await freeRemaining(db,"t",team),1);
  assert.equal(await reserved(db,{team_id:"t",id:"b"},team),true);
  assert.equal(await reserved(db,{team_id:"t",id:"d"},team),false);
  for (const other of [{...team,trial_ends_at:"yesterday"},{...team,stripe_subscription_id:"old"},{plan_status:"canceled"},{plan_status:"active"}])
    assert.equal(await freeRemaining(db,"t",other),0);
  assert.equal(await freeRemaining({},"t",team),0);
});
test("X links include overrides, plain domains and text posts",async()=>{
  for(const field of [{title:"https://example.com"},{text_post_content:{body:"try example.org"}},{x_settings:{description_override:"go to www.example.com"}}]) {
    assert.equal(paidLink({provider:"bluesky",...field}),false);
    assert.equal(await reserved(db,{team_id:"t",id:"a",provider:"x",...field},team),false);
  }
  assert.equal(paidLink({provider:"x",description:"Good game. Thanks!"}),false);
});
