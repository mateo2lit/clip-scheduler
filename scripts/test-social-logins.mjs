import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { protectLogins, convertLoginBatch, checkLoginConfig } from "../src/lib/socialLogins.ts";
import { freshAccountToken } from "../src/lib/freshAccountToken.ts";

const key = randomBytes(32).toString("base64");
const config = {SOCIAL_LOGIN_MODE:"encrypt", SOCIAL_LOGIN_KEY:key};
const original = {id:"one",access_token:"grant",refresh_token:"renew",page_access_token:"page"};

/** A login that can't be opened is a failed read, like any other database error: never a rejection. */
async function unreadable(read) {
  const {data,error} = await read;
  assert.equal(data,null);
  assert.equal(error.code,"saved_login");
  assert.match(error.message,/Saved login unavailable/);
}

function fixture(options=config, beforeSave = () => {}, failRead = 0) {
  let rows = [], last;
  const saves = [];
  let reads = 0;
  const raw = createClient("https://example.invalid","dummy",{auth:{persistSession:false},global:{
    fetch:async (url,init)=>{
      last = new URL(url);
      if (init.method === "GET" && ++reads === failRead) {
        return Response.json({message:"try again"},{status:400});
      }
      const body = init.body && JSON.parse(init.body);
      if (init.method === "POST") rows = Array.isArray(body) ? body : [body];
      if (init.method === "PATCH") {
        saves.push(last);
        beforeSave(rows, saves.length);
        const matched = rows.filter(row => ["id","refresh_token","access_token"].every(name => {
          const condition = last.searchParams.get(name);
          return condition == null || condition === "eq."+row[name];
        }));
        for(const row of matched) Object.assign(row,body);
        if(last.searchParams.get("select")==="id") return Response.json(matched.map(({id})=>({id})));
        return new Response(null,{status:204});
      }
      return Response.json(rows);
    },
  }});
  return {db:protectLogins(raw,options),rows:()=>rows,last:()=>last,saves};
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
  await unreadable(account().select("*"));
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
  await unreadable(f.db.from("platform_accounts").select("*"));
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

async function protectedCopy() {
  const helper = fixture();
  await helper.db.from("platform_accounts").insert(original);
  return {...helper.rows()[0]};
}

for (const mode of ["encrypt", "restore"]) {
  test("maintenance can " + mode + " a login during renewal without losing the next pair", async () => {
    const encrypted = await protectedCopy();
    const [before,after] = mode === "encrypt" ? [original, encrypted] : [encrypted, original];
    const f = fixture({...config,SOCIAL_LOGIN_MODE:mode}, (rows, attempt)=>{
      if (attempt === 1) Object.assign(rows[0],after);
    });
    f.rows().push({...before});
    const expiresAt = new Date("2030-01-01T12:00:00Z");
    const calls = [];
    const refresh = async ({refreshToken}) => {
      calls.push(refreshToken);
      assert.equal(refreshToken, "renew");
      return {accessToken:"new",refreshToken:"next",expiresAt};
    };
    assert.equal(await freshAccountToken(f.db,{id:"one"},refresh),"new");
    assert.deepEqual(calls,["renew"]);
    assert.deepEqual(f.saves.map(url=>url.searchParams.get("refresh_token")),
                     ["eq."+before.refresh_token,"eq."+after.refresh_token]);
    assert.ok(f.saves.every(url=>url.searchParams.get("access_token") !== "eq.grant"));
    assert.equal(f.rows()[0].refresh_token.startsWith("cdlogin:v1:"), mode === "encrypt");
    const {data} = await f.db.from("platform_accounts").select("*").maybeSingle();
    assert.equal(data.access_token,"new");
    assert.equal(data.refresh_token,"next");
    assert.equal(data.expiry,expiresAt.toISOString());
    assert.equal(data.page_access_token,"page");
  });
}

test("a changed login with the same decoded refresh token is not a conversion", async () => {
  const converted = await protectedCopy();
  const f = fixture(config, (rows, attempt)=>{
    if (attempt===1) Object.assign(rows[0],converted,{access_token:"different"});
  });
  f.rows().push({...original});
  await freshAccountToken(f.db,{id:"one"},async()=>({accessToken:"late",refreshToken:"late-r"}));
  assert.equal(f.saves.length,1);
  assert.equal(f.rows()[0].access_token,"different");
});

test("a concurrent renewal after the conversion reread wins, even when only access changes", async () => {
  const converted = await protectedCopy();
  const f = fixture(config, (rows, attempt)=>{
    if (attempt===1) Object.assign(rows[0],converted);
    if (attempt===2) rows[0].access_token = "latest";
  });
  f.rows().push({...original});
  await freshAccountToken(f.db,{id:"one"},async()=>({accessToken:"late",refreshToken:"late-r"}));
  assert.equal(f.saves.length,2);
  assert.equal(f.rows()[0].access_token,"latest");
  assert.equal(f.rows()[0].refresh_token,converted.refresh_token);
});

test("a retry after restoring a login cannot replace a subsequent rotated pair", async () => {
  const f = fixture({...config,SOCIAL_LOGIN_MODE:"restore"}, (rows, attempt)=>{
    if (attempt === 1) Object.assign(rows[0],original);
    if (attempt === 2) Object.assign(rows[0],{access_token:"latest",refresh_token:"latest-r"});
  });
  f.rows().push(await protectedCopy());
  await freshAccountToken(f.db,{id:"one"},async()=>({accessToken:"late",refreshToken:"late-r"}));
  assert.equal(f.saves.length,2);
  assert.equal(f.rows()[0].access_token,"latest");
  assert.equal(f.rows()[0].refresh_token,"latest-r");
});

test("a failed conflict reread retries the lookup without spending the login twice", async () => {
  const converted = await protectedCopy();
  const f = fixture(config, (rows, attempt)=>{
    if (attempt === 1) Object.assign(rows[0],converted);
  }, 2);
  f.rows().push({...original});
  let calls = 0;
  await freshAccountToken(f.db,{id:"one"},async()=>{
    calls++;
    return {accessToken:"new",refreshToken:"next"};
  });
  assert.equal(calls,1);
  assert.equal(f.saves.length,2);
  assert.equal((await f.db.from("platform_accounts").select("*").maybeSingle()).data.refresh_token,"next");
});

test("a wrong setting stops the deployment instead of losing the next renewed login", () => {
  for (const good of [{}, {SOCIAL_LOGIN_KEY:key}, config, {...config,SOCIAL_LOGIN_MODE:"restore"}]) checkLoginConfig(good);
  for (const bad of [{SOCIAL_LOGIN_MODE:"encrypt"}, {...config,SOCIAL_LOGIN_KEY:key+"\n"}, {SOCIAL_LOGIN_KEY:"short"},
                     {...config,SOCIAL_LOGIN_MODE:"on"}, {...config,SOCIAL_LOGIN_MODE:"encrypt "}]) {
    assert.throws(()=>checkLoginConfig(bad), e=>/SOCIAL_LOGIN_(MODE|KEY) must/.test(e.message) && !e.message.includes(key));
  }
});

test("one login this key can't open doesn't hold back restoring the others", async () => {
  const good = await protectedCopy();
  const other = fixture({...config,SOCIAL_LOGIN_KEY:randomBytes(32).toString("base64")});
  await other.db.from("platform_accounts").insert(original);
  const foreign = {...other.rows()[0]};
  const rows = [{...foreign,id:"a"},{...good,id:"b"}];
  const raw = {
    from:()=>({select:()=>({order:()=>({limit:()=>({data:rows})})})}),
    rpc:async(_,args)=>{ Object.assign(rows.find(r=>r.id===args.account),args.replacement); return {data:true}; },
  };
  await assert.rejects(convertLoginBatch(raw,{...config,SOCIAL_LOGIN_MODE:"restore"}),/Saved login unavailable/);
  assert.equal(rows[1].refresh_token,"renew");
  assert.equal(rows[0].refresh_token,foreign.refresh_token);
});
