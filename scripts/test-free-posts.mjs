import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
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

// No Postgres here, so these only hold the wording of rules that are easy to undo by accident.
// Run the file itself on a throwaway database before it goes live.
const sql=fs.readFileSync(new URL("../supabase/migrations/202612290001_free_posts.sql",import.meta.url),"utf8").replace(/^\s*--.*$/gm,"");
test("two posts saved at once can't deadlock on their shared workspace row",()=>{
  // The foreign keys to teams take a key share first, which "for update" would wait on from both sides.
  assert.match(sql,/from public\.teams t where[^;]*for no key update;/);
  assert.doesNotMatch(sql,/\bfor update\b/);
});
test("an account can be disconnected while its free post is processing, without freeing or moving the slot",()=>{
  const skip=sql.indexOf("if tg_op = 'UPDATE' and new.platform_account_id is null then return new; end if;");
  assert.ok(skip>0);
  assert.ok(skip>sql.indexOf("if new.status in ('failed'"),"failed posts still release their slot");
  assert.ok(skip<sql.indexOf("select * into slot"),"checked before the slot comparison that would refuse it");
  assert.match(sql,/slot\.account_id is distinct from new\.platform_account_id/,"another account set later is still refused");
});
