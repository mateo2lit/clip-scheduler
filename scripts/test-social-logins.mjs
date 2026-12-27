import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { protectLogins, convertLoginBatch } from "../src/lib/socialLogins.ts";
import { freshAccountToken } from "../src/lib/freshAccountToken.ts";

const key = randomBytes(32).toString("base64");
const config = {SOCIAL_LOGIN_MODE:"encrypt", SOCIAL_LOGIN_KEY:key};
const original = {id:"one",access_token:"grant",refresh_token:"renew",page_access_token:"page"};

function fixture(options=config) {
  let rows = [], last;
  const raw = createClient("https://example.invalid","dummy",{auth:{persistSession:false},global:{
    fetch:async (url,init)=>{
      last = new URL(url);
      const body = init.body && JSON.parse(init.body);
      if (init.method === "POST") rows = Array.isArray(body) ? body : [body];
      if (init.method === "PATCH") Object.assign(rows[0], body);
      return Response.json(rows);
    },
  }});
  return {db:protectLogins(raw,options),rows:()=>rows,last:()=>last};
}

test("server account reads support legacy and encrypted tokens, preserving the refresh condition", async()=>{
  const f = fixture();
  const account = () => f.db.from("platform_accounts");
  const {data} = await account().upsert([original,{...original,id:"two"}]).select("*");
  assert.deepEqual(data[0],original);
  const [a,b] = f.rows();
  for(const name of ["access_token","refresh_token","page_access_token"]) {
    assert.ok(a[name].startsWith("cdlogin:v1:"));
    assert.notEqual(a[name],b[name]);
  }
  const expected=a.refresh_token;
  f.rows().pop();
  a.access_token="older";
  const read = (await account().select("*").eq("id","one").maybeSingle()).data;
  assert.equal(read.access_token,"older");
  assert.equal(read.page_access_token,"page");
  assert.equal(await freshAccountToken(f.db,read,async ({refreshToken})=>{
    assert.equal(refreshToken,"renew");
    return {accessToken:"new", refreshToken:"next"};
  }),"new");
  assert.equal(f.last().searchParams.get("refresh_token"),"eq."+expected);
  assert.notEqual(a.refresh_token,expected);
  assert.notEqual(a.refresh_token,"next");
  assert.equal((await account().select("*").maybeSingle()).data.refresh_token,"next");
  a.refresh_token=a.access_token;
  await assert.rejects(async()=>await account().select("*"),/Saved login unavailable/);
});

test("keys never silently degrade a write, and other tables use the ordinary client", async()=>{
  for (const options of [{SOCIAL_LOGIN_MODE:"encrypt"},{...config,SOCIAL_LOGIN_KEY:"short"}]){
    const f=fixture(options);
    assert.throws(()=>f.db.from("platform_accounts").insert(original),/Saved login unavailable/);
    assert.equal(f.rows().length,0);
  }
  const f=fixture({});
  await f.db.from("platform_accounts").insert(original);
  assert.deepEqual(f.rows()[0],original);
  f.rows()[0].refresh_token="cdlogin:v1:invalid";
  await assert.rejects(async()=>await f.db.from("platform_accounts").select("*"),/Saved login unavailable/);
  const other=fixture();
  await other.db.from("something_else").insert(original);
  assert.deepEqual(other.rows()[0],original);
});

test("maintenance can stop, skip changed accounts, resume, and restore",async()=>{
  const rows = [{...original},{...original,id:"two",page_access_token:null}];
  let conflict = true;
  const raw = {
    from:()=>({select:()=>({order:()=>({limit:()=>({data:rows})})})}),
    rpc:async(name,args)=>{
      assert.equal(name,"convert_saved_login");
      const row=rows.find(r=>r.id===args.account);
      if(conflict){conflict=false;return {data:false}}
      assert.equal(row.refresh_token,args.previous.refresh_token);
      Object.assign(row,args.replacement);
      return {data:true};
    }
  };
  assert.deepEqual(await convertLoginBatch(raw,config,1),{changed:0,skipped:1});
  assert.equal((await convertLoginBatch(raw,config,1)).changed,1);
  assert.equal((await convertLoginBatch(raw,config)).changed,1);
  assert.equal((await convertLoginBatch(raw,config)).changed,0);
  assert.equal(rows[1].page_access_token,null);
  const restore = {...config,SOCIAL_LOGIN_MODE:"restore"};
  await assert.rejects(convertLoginBatch(raw,{...restore,SOCIAL_LOGIN_KEY:randomBytes(32).toString("base64")}),/Saved login unavailable/);
  assert.equal((await convertLoginBatch(raw,restore)).changed,2);
  assert.deepEqual(rows[0],original);
});
