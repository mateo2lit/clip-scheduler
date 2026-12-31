import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const FIELDS = ["access_token", "refresh_token", "page_access_token"] as const;
const PREFIX = "cdlogin:v1:";
const REFRESH_MATCH = Symbol.for("clipdash.refreshMatch");
const ACCESS_MATCH = Symbol.for("clipdash.accessMatch");
/** `error.code` of a read whose saved login can't be opened with this deployment's key. */
export const UNREADABLE_LOGIN = "saved_login";
type Row = Record<string, any>;
type Config = { SOCIAL_LOGIN_MODE?: string; SOCIAL_LOGIN_KEY?: string };
type Field = typeof FIELDS[number];

function unavailable(): never {
  throw new Error("Saved login unavailable. Check server configuration.");
}

function key(config: Config) {
  const encoded = config.SOCIAL_LOGIN_KEY;
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return unavailable();
  const value = Buffer.from(encoded, "base64");
  if (value.length !== 32 || value.toString("base64") !== encoded) return unavailable();
  return value;
}

/**
 * Stops a wrongly configured deployment before it goes live: the build loads every route. Without
 * this, a platform would hand out a new one-time login that then could not be saved.
 */
export function checkLoginConfig(config: Config) {
  const mode = config.SOCIAL_LOGIN_MODE;
  if (mode && mode !== "encrypt" && mode !== "restore") {
    throw new Error("SOCIAL_LOGIN_MODE must be encrypt, restore or not set");
  }
  if (!mode && !config.SOCIAL_LOGIN_KEY) return;
  try { key(config); } catch {
    throw new Error("SOCIAL_LOGIN_KEY must be 32 random bytes in base64");
  }
}

function seal(field: Field, value: string, config: Config) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(config), nonce);
  cipher.setAAD(Buffer.from(PREFIX + field));
  const body = Buffer.concat([cipher.update(value,"utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url");
}

function open(field: Field, value: string, config: Config) {
  if (!value.startsWith("cdlogin:")) return value;
  if (!value.startsWith(PREFIX)) return unavailable();
  try {
    const bytes = Buffer.from(value.slice(PREFIX.length), "base64url");
    if (bytes.length <= 28 || PREFIX + bytes.toString("base64url") !== value) return unavailable();
    const decipher = createDecipheriv("aes-256-gcm", key(config), bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(PREFIX + field));
    decipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  } catch { return unavailable(); }
}

function transform(row: Row, config: Config, writing: boolean) {
  const result = { ...row };
  for (const field of FIELDS) {
    const value = row[field];
    if (value == null || value === "") continue;
    if (typeof value !== "string") return unavailable();
    const plain = open(field, value, config);
    if (!writing) {
      result[field] = plain;
      if (field === "refresh_token") Object.defineProperty(result, REFRESH_MATCH, {value});
      // Match protected access values too. Never put a plain access token in a URL.
      if (field === "access_token" && value.startsWith(PREFIX)) {
        Object.defineProperty(result, ACCESS_MATCH, {value});
      }
    } else if (config.SOCIAL_LOGIN_MODE === "encrypt") {
      result[field] = value.startsWith(PREFIX) ? value : seal(field, plain, config);
    } else if (config.SOCIAL_LOGIN_MODE === "restore") {
      key(config);
      result[field] = plain;
    } else if (config.SOCIAL_LOGIN_MODE) return unavailable();
  }
  return result;
}

// PostgREST builders are thenables. Restrict the adapter to this table and leave
// auth, storage, other tables and the client's native single/maybeSingle behavior intact.
export function protectLogins<T extends object>(db: T, config: Config): T {
  function convert(value: any, writing: boolean) {
    if (!value) return value;
    return Array.isArray(value) ? value.map(row => transform(row,config,writing)) : transform(value,config,writing);
  }
  function query(builder: any): any {
    return new Proxy(builder, {
      get(target, name) {
        const method = Reflect.get(target,name);
        if (typeof method !== "function") return method;
        if (name === "then") {
          return (resolve: any, reject: any) => Promise.resolve(target).then((res: any) => {
            if (res.error || !res.data) return res;
            // As a failed read, not a rejection: callers handle `error`, and a post is tried again.
            try { return {...res, data:convert(res.data,false)}; }
            catch (e: any) {
              return {...res, data:null, count:null, status:500, statusText:"",
                error:{name:"SavedLoginError", code:UNREADABLE_LOGIN, message:e.message, details:"", hint:""}};
            }
          }).then(resolve,reject);
        }
        return (...args: any[]) => {
          if (name === "insert" || name === "upsert" || name === "update") args[0] = convert(args[0],true);
          const next = method.apply(target,args);
          return next && typeof next === "object" && typeof next.then === "function" ? query(next) : next;
        };
      },
    });
  }
  return new Proxy(db, {
    get(target,name) {
      const value = Reflect.get(target,name);
      if (name === "from" && typeof value === "function") return (table: string) => {
        const builder = value.call(target,table);
        return table === "platform_accounts" ? query(builder) : builder;
      };
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

// Called only from authenticated nightly maintenance with the unwrapped client.
// The conditional database write skips an account renewed or reconnected since the read.
export async function convertLoginBatch(raw: any, config: Config, limit = 100) {
  const mode = config.SOCIAL_LOGIN_MODE;
  if (mode !== "encrypt" && mode !== "restore") return unavailable();
  key(config);
  let cursor: string | undefined;
  let changed = 0, skipped = 0, unreadable = 0;
  while (changed + skipped < limit) {
    let read = raw.from("platform_accounts").select("id,access_token,refresh_token,page_access_token")
      .order("id",{ascending:true}).limit(250);
    if (cursor) read = read.gt("id",cursor);
    const {data,error} = await read;
    if (error || !Array.isArray(data)) return unavailable();
    for (const row of data) {
      cursor = row.id;
      const before = Object.fromEntries(FIELDS.map(field=>[field,row[field] ?? null]));
      let after: Row;
      // One login this key can't open must not hold back the others, above all when restoring.
      try { after = transform(before,config,true); } catch { unreadable++; continue; }
      if (!FIELDS.some(field => after[field] !== before[field])) continue;
      const saved = await raw.rpc("convert_saved_login", { account: row.id, previous: before, replacement: after });
      if (saved.error) return unavailable();
      if (saved.data === true) changed++;
      else skipped++;
      if (changed + skipped >= limit) break;
    }
    if (data.length < 250) break;
  }
  if (unreadable) return unavailable();
  return {changed,skipped};
}
