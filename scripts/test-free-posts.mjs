import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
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

// The rule that names a post's batch is plain SQL, so SQLite can work it out once the Postgres casts are
// gone. That checks the rule, not that the migration runs.
const batchRule=sql.match(/batch_key := ([^;]+);/)[1];
const lite=new DatabaseSync(":memory:");
const batchOf=({id,group_id=null,upload_id=null})=>
  lite.prepare(`select ${batchRule.replaceAll("::text","")} as batch from (select ? as id, ? as group_id, ? as upload_id) as new`).get(id,group_id,upload_id).batch;
const left=posts=>freeRemaining({from:()=>({select:()=>({eq:async()=>({data:posts.map(p=>({post_id:p.id,batch:batchOf(p)}))})})})},"t",team);
test("one text sent to three accounts uses one free post, and a second text a second one",async()=>{
  const first=["a","b","c"].map(id=>({id,group_id:"g1"}));
  assert.equal(await left(first),2);
  assert.equal(await left([...first,{id:"d",group_id:"g2"},{id:"e",group_id:"g2"}]),1);
  // Posts made without a group are on their own.
  assert.equal(await left([...first,{id:"f"},{id:"g"}]),0);
});
test("videos count as before, and a video and a text in one group stay apart",async()=>{
  const video=["a","b"].map(id=>({id,group_id:"g1",upload_id:"v1"}));
  assert.equal(await left(video),2);
  assert.equal(await left([...video,{id:"c",group_id:"g1",upload_id:"v2"}]),1);
  assert.equal(await left([...video,{id:"c",group_id:"g1"}]),1);
  assert.equal(await left([{id:"a",upload_id:"v1"},{id:"b",upload_id:"v1"}]),1);
});
test("the composer gives every account of one post the same group, and the next post a new one",()=>{
  const page=fs.readFileSync(new URL("../src/app/uploads/page.tsx",import.meta.url),"utf8");
  assert.match(page,/groupId: crypto\.randomUUID\(\)/);
  const body=page.split("const createPost = async")[1].split("if (isTextPost) {")[0];
  assert.match(body,/group_id: groupId,/,"set before text and video posts go separate ways");
  // Switching between video and text, and picking another video, start a new group.
  assert.equal(page.match(/scheduleAttempt\.current = null;/g).length,3);
});
