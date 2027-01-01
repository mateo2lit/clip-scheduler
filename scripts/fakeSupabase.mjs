// In-memory Supabase stand-in for scripts/test-*.mjs (not a test itself).
// Follows SQL NULL rules and PostgREST's error shapes closely enough that code which is wrong
// against the real database fails here too. Unsupported builder calls throw.

const isNull = (v) => v === null || v === undefined;
const norm = (v) => (v === undefined ? null : v);

/** An array column compares with a Postgres array literal: [] is "{}", ["a", "b"] is "{a,b}". */
const literal = (v) => (Array.isArray(v) ? `{${v.join(",")}}` : v);

// SQL three-valued logic collapsed to "matches or not": a comparison involving NULL never matches.
// Only `is` can match NULL.
const CMP = {
  eq: (v, x) => !isNull(v) && !isNull(x) && literal(v) === literal(x),
  neq: (v, x) => !isNull(v) && !isNull(x) && literal(v) !== literal(x),
  gt: (v, x) => !isNull(v) && !isNull(x) && v > x,
  gte: (v, x) => !isNull(v) && !isNull(x) && v >= x,
  lt: (v, x) => !isNull(v) && !isNull(x) && v < x,
  lte: (v, x) => !isNull(v) && !isNull(x) && v <= x,
  in: (v, xs) => !isNull(v) && xs.some((x) => !isNull(x) && x === v),
  is: (v, x) => (x === null ? isNull(v) : v === x),
};

/** A value from a PostgREST filter string, typed like the column value it is compared with. */
function cast(raw, sample) {
  if (raw === "null") return null;
  if (typeof sample === "number" && raw !== "" && !Number.isNaN(Number(raw))) return Number(raw);
  if (typeof sample === "boolean" && (raw === "true" || raw === "false")) return raw === "true";
  return raw;
}

/** "(a,b)" → ["a", "b"]; anything else is not what PostgREST accepts. */
function listString(col, v) {
  if (typeof v !== "string" || !/^\(.*\)$/.test(v)) {
    throw new Error(`fakeSupabase: not(${col}, "in", …) needs the PostgREST list string "(a,b)", not ${Array.isArray(v) ? "an array" : typeof v}`);
  }
  return v.slice(1, -1).split(",").filter(Boolean);
}

/** Splits "a.eq.1,b.in.(x,y)" on commas outside parentheses. */
function splitTerms(expr) {
  const out = [];
  let depth = 0, cur = "";
  for (const ch of expr) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** or("col.op.val,col.not.op.val,…") → [{ col, test(row) }]. */
function orTerms(expr) {
  return splitTerms(expr).map((term) => {
    // One level of and(a,b) inside an or().
    if (/^and\(.*\)$/.test(term)) {
      const all = orTerms(term.slice(4, -1));
      return { col: all[0].col, test: (row) => all.every((t) => t.test(row)) };
    }
    const parts = term.split(".");
    const col = parts[0];
    const negate = parts[1] === "not";
    const op = negate ? parts[2] : parts[1];
    const raw = parts.slice(negate ? 3 : 2).join(".");
    if (!CMP[op]) throw new Error(`fakeSupabase: unsupported or() operator ${op}`);
    const test = (row) => {
      const v = norm(row[col]);
      const x = op === "in" ? raw.replace(/^\(|\)$/g, "").split(",").filter(Boolean).map((r) => cast(r, v)) : cast(raw, v);
      if (!negate) return CMP[op](v, x);
      return op === "is" ? !CMP.is(v, x) : !isNull(v) && !CMP[op](v, x);
    };
    return { col, test };
  });
}

const singleError = (n) => ({ code: "PGRST116", details: `The result contains ${n} rows`, hint: null, message: "Cannot coerce the result to a single JSON object" });
// postgrest-js 2.93.3 builds this one itself for a GET with maybeSingle() and more than one row.
const maybeSingleError = (n) => ({ code: "PGRST116", details: `Results contain ${n} rows, application/vnd.pgrst.object+json requires 1 row`, hint: null, message: "JSON object requested, multiple (or no) rows returned" });
const uniqueError = (table, cols) => ({ code: "23505", details: null, hint: null, message: `duplicate key value violates unique constraint (${table}: ${cols.join(", ")})` });

// The SQL functions' parameters (supabase/migrations/20261209_api_v1.sql). PostgREST matches rpc
// calls by parameter names: a missing required name or an unknown one finds no function.
const RPC_PARAMS = {
  api_rate_hit: { required: ["p_actor", "p_bucket", "p_window_seconds", "p_max"], optional: ["p_cost"] },
  upload_ticket_claim: { required: ["p_ticket_id"], optional: [] },
  api_approve_rows: { required: ["p_team_id", "p_approved_by", "p_rows"], optional: [] },
};

/**
 * @param seed     { table: rows[] }
 * @param options  now: start of the clock (each inserted row takes the next millisecond);
 *                 unique: { table: [[col, …], …] }; columns: { table: [col, …] } (tables listed
 *                 here refuse unknown columns, others accept anything); objects, users, sessions;
 *                 maxRows: the most rows one select returns (PostgREST's db-max-rows; Supabase uses 1000);
 *                 rpcs: { name: { required, optional, run(ctx, params) } }, more SQL functions (scripts/fakeSignIn.mjs).
 */
export function fakeSupabase(seed = {}, { now = Date.now(), unique = {}, columns = {}, objects = {}, users = {}, sessions = {}, maxRows = null, rpcs = {} } = {}) {
  const known = (table) => (columns[table] ? new Set(columns[table]) : null);
  for (const [t, list] of Object.entries(seed)) {
    const cols = known(t);
    for (const r of cols ? list : []) {
      const bad = Object.keys(r).find((c) => !cols.has(c));
      if (bad) throw new Error(`fakeSupabase: seed row for ${t} has unknown column ${bad}`);
    }
  }
  const tables = Object.fromEntries(Object.entries(seed).map(([t, rows]) => [t, rows.map((r) => ({ ...r }))]));
  const calls = [];
  const counters = new Map();
  const storage = { objects: new Map(Object.entries(objects)), removed: [], signedUploads: [] };
  const rows = (t) => (tables[t] ??= []);
  let clock = now;
  let seq = 0;
  const iso = () => new Date(clock).toISOString();
  const nextId = () => `00000000-0000-4000-a000-${(++seq).toString(16).padStart(12, "0")}`;

  const unknownColumn = (cols, names) => names.find((c) => cols && !cols.has(c));
  const missingColumn = (table, c) => ({ code: "PGRST204", details: null, hint: null, message: `Could not find the '${c}' column of '${table}' in the schema cache` });
  const undefinedColumn = (table, c) => ({ code: "42703", details: null, hint: null, message: `column ${table}.${c} does not exist` });

  /** First unique violation among `changed` rows against `others` and each other, or null. NULLs never collide. */
  function uniqueViolation(table, changed, others) {
    for (const cols of unique[table] ?? []) {
      for (const r of changed) {
        if (cols.some((c) => isNull(r[c]))) continue;
        if ([...others, ...changed.filter((x) => x !== r)].some((e) => cols.every((c) => norm(e[c]) === norm(r[c])))) return uniqueError(table, cols);
      }
    }
    return null;
  }

  function from(table) {
    const q = { table, op: "select", args: [], filters: [], filterCols: [], orders: [], limit: null, range: null, values: null, count: false, head: false, returning: false, single: null, picked: null };
    calls.push(q);
    const cols = known(table);
    const fail = (error) => ({ data: null, error, count: null });
    const finish = (list, total = list.length) => {
      const count = q.count ? total : null;
      if (q.head) return { data: null, error: null, count };
      // As PostgREST: only the columns asked for. Lists with joins, aliases or * return the whole row.
      // A column the table is known to have reads as null when nothing was written to it.
      const pick = (r) => (q.picked ? Object.fromEntries(q.picked.filter((c) => c in r || cols?.has(c)).map((c) => [c, norm(r[c])])) : r);
      const data = list.map((r) => structuredClone(pick(r)));
      if (q.single === "single") return data.length === 1 ? { data: data[0], error: null, count } : fail(singleError(data.length));
      if (q.single === "maybe") {
        if (data.length > 1) return fail(q.op === "select" ? maybeSingleError(data.length) : singleError(data.length));
        return { data: data[0] ?? null, error: null, count };
      }
      return { data: q.op === "select" || q.returning ? data : null, error: null, count };
    };
    // PostgREST refuses (and rolls back) a singular mutation that does not hit exactly one row.
    const singularRefused = (n) => (q.single === "single" && n !== 1) || (q.single === "maybe" && n > 1);
    const exec = () => {
      const badFilter = unknownColumn(cols, q.filterCols);
      if (badFilter) return fail(undefinedColumn(table, badFilter));
      const all = rows(table);
      if (q.op === "insert") {
        const values = Array.isArray(q.values) ? q.values : [q.values];
        for (const v of values) {
          const bad = unknownColumn(cols, Object.keys(v));
          if (bad) return fail(missingColumn(table, bad));
        }
        // Clone like update does: values built in a vm sandbox keep that realm's prototypes otherwise.
        const list = values.map((v, i) => ({
          ...(!cols || cols.has("id") ? { id: nextId() } : {}),
          ...(!cols || cols.has("created_at") ? { created_at: new Date(clock + i).toISOString() } : {}),
          ...structuredClone(v),
        }));
        const dup = uniqueViolation(table, list, all);
        if (dup) return fail(dup);
        if (singularRefused(list.length)) return finish(list);
        clock += list.length;
        all.push(...list);
        return finish(list);
      }
      const hit = all.filter((r) => q.filters.every((f) => f(r)));
      if (q.op === "update") {
        const bad = unknownColumn(cols, Object.keys(q.values));
        if (bad) return fail(missingColumn(table, bad));
        const next = hit.map((r) => ({ ...r, ...structuredClone(q.values) }));
        const dup = uniqueViolation(table, next, all.filter((r) => !hit.includes(r)));
        if (dup) return fail(dup);
        if (singularRefused(hit.length)) return finish(next);
        hit.forEach((r, i) => Object.assign(r, next[i]));
        return finish(hit);
      }
      if (q.op === "delete") {
        if (singularRefused(hit.length)) return finish(hit);
        tables[table] = all.filter((r) => !hit.includes(r));
        return finish(hit);
      }
      let list = [...hit];
      for (const [col, asc, nullsFirst] of [...q.orders].reverse()) {
        list.sort((a, b) => {
          const x = norm(a[col]), y = norm(b[col]);
          if (x === null || y === null) return x === y ? 0 : (x === null) === nullsFirst ? -1 : 1;
          return x === y ? 0 : (x < y) === asc ? -1 : 1;
        });
      }
      const total = list.length;
      if (q.range) list = list.slice(q.range[0], q.range[1] + 1);
      if (q.limit !== null) list = list.slice(0, q.limit);
      if (maxRows !== null) list = list.slice(0, maxRows); // PostgREST's db-max-rows
      return finish(list, total);
    };
    const api = new Proxy({}, {
      get(_, prop) {
        if (prop === "then") return (resolve, reject) => Promise.resolve().then(exec).then(resolve, reject);
        return (...a) => {
          q.args.push([prop, ...a]);
          switch (prop) {
            case "select":
              if (q.op === "select") { q.count = !!a[1]?.count; q.head = !!a[1]?.head; } else q.returning = true;
              if (typeof a[0] === "string") {
                const names = a[0].split(",").map((c) => c.trim());
                q.picked = names.every((c) => /^[a-z_][a-z0-9_]*$/.test(c)) ? names : null;
              }
              // Plain column lists are checked on tables with a column list (as PostgREST answers 42703).
              if (typeof a[0] === "string") q.filterCols.push(...a[0].split(",").map((c) => c.trim()).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c)));
              break;
            case "insert": case "update": q.op = prop; q.values = a[0]; break;
            case "delete": q.op = "delete"; q.count = !!a[0]?.count; break; // .delete({ count: "exact" })
            case "eq": case "neq": case "gt": case "gte": case "lt": case "lte": case "in": case "is":
              q.filterCols.push(a[0]);
              q.filters.push((r) => CMP[prop](norm(r[a[0]]), a[1])); break;
            case "not": {
              const [col, op, x] = a;
              if (!CMP[op]) throw new Error(`fakeSupabase: unsupported not() operator ${op}`);
              const list = op === "in" ? listString(col, x) : null;
              q.filterCols.push(col);
              q.filters.push((r) => {
                const v = norm(r[col]);
                if (op === "is") return !CMP.is(v, x);
                return !isNull(v) && !CMP[op](v, list ? list.map((s) => cast(s, v)) : x);
              });
              break;
            }
            case "or": {
              const terms = orTerms(a[0]);
              q.filterCols.push(...terms.map((t) => t.col));
              q.filters.push((r) => terms.some((t) => t.test(r))); break;
            }
            case "contains":
              q.filterCols.push(a[0]);
              q.filters.push((r) => !isNull(r[a[0]]) && a[1].every((v) => r[a[0]].includes(v))); break;
            case "order":
              q.filterCols.push(a[0]);
              q.orders.push([a[0], a[1]?.ascending !== false, a[1]?.nullsFirst ?? a[1]?.ascending === false]); break;
            case "limit": q.limit = a[0]; break;
            case "range": q.range = a; break;
            case "single": q.single = "single"; break;
            case "maybeSingle": q.single = "maybe"; break;
            default: throw new Error(`fakeSupabase: unsupported ${String(prop)}`);
          }
          return api;
        };
      },
    });
    return api;
  }

  function rpcSignatureError(name, params) {
    const sig = RPC_PARAMS[name] ?? rpcs[name];
    const names = Object.keys(params ?? {});
    if (sig && sig.required.every((p) => names.includes(p)) && names.every((p) => sig.required.includes(p) || sig.optional.includes(p))) return null;
    return {
      code: "PGRST202",
      details: `Searched for the function public.${name} with parameters ${[...names].sort().join(", ")} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.`,
      hint: null,
      message: `Could not find the function public.${name}(${names.join(", ")}) in the schema cache`,
    };
  }

  async function rpc(name, params) {
    calls.push({ table: `rpc:${name}`, op: "rpc", args: [["rpc", params]] });
    const signatureError = rpcSignatureError(name, params);
    if (signatureError) return { data: null, error: signatureError };
    if (rpcs[name]) return { data: structuredClone(rpcs[name].run({ rows, now: () => clock, iso, nextId }, structuredClone(params))), error: null };
    if (name === "api_rate_hit") {
      const { p_actor, p_bucket, p_window_seconds, p_max, p_cost = 1 } = params;
      const start = Math.floor(clock / 1000 / p_window_seconds) * p_window_seconds;
      const key = `${p_actor}|${p_bucket}|${start}`;
      const used = counters.get(key) ?? 0;
      const allowed = used + p_cost <= p_max;
      if (allowed) counters.set(key, used + p_cost);
      const after = allowed ? used + p_cost : used;
      // Like the SQL function, the counter row exists (count 0) even after a refused first hit.
      const windowStart = new Date(start * 1000).toISOString();
      const counterRow = rows("api_rate_counters").find((r) => r.actor === p_actor && r.bucket === p_bucket && r.window_start === windowStart);
      if (counterRow) counterRow.count = after;
      else rows("api_rate_counters").push({ actor: p_actor, bucket: p_bucket, window_start: windowStart, count: after });
      return { data: [{ allowed, remaining: Math.max(p_max - after, 0), reset_at: new Date((start + p_window_seconds) * 1000).toISOString() }], error: null };
    }
    if (name === "upload_ticket_claim") {
      const t = rows("upload_tickets").find((r) => r.id === params.p_ticket_id
        && (r.status === "pending" || (r.status === "uploaded" && Date.parse(r.claimed_at) < clock - 5 * 60_000)));
      if (t) Object.assign(t, { status: "uploaded", claimed_at: iso() });
      return { data: t ? [structuredClone(t)] : [], error: null };
    }
    return approveRows(params);
  }

  // api_approve_rows: like the SQL loop, each row must still be pending on the same account when its turn comes
  // (so an id passed twice fails), pending_since compares as a timestamp, and any failure
  // rolls everything back and returns false. An empty or non-array list is false; rows go in id
  // order; a row without scheduled_for keeps the stored time (SQL coalesce).
  function approveRows(params) {
    if (!Array.isArray(params.p_rows) || params.p_rows.length === 0) return { data: false, error: null };
    const sameInstant = (a, b) => !isNull(a) && !isNull(b) && Date.parse(a) === Date.parse(b);
    const approved = new Set();
    const targets = [];
    const byId = [...params.p_rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    for (const p of byId) {
      const r = rows("scheduled_posts").find((x) => x.id === p.id && x.team_id === params.p_team_id
        && !isNull(p.platform_account_id) && x.platform_account_id === p.platform_account_id
        && x.status === "pending_approval" && sameInstant(x.pending_since, p.pending_since));
      if (!r || approved.has(r)) return { data: false, error: null };
      approved.add(r);
      targets.push([p, r]);
    }
    for (const [p, r] of targets) {
      Object.assign(r, { status: "scheduled", approved_at: iso(), approved_by: params.p_approved_by, needs_choices: [], scheduled_for: p.scheduled_for ?? r.scheduled_for });
      if (p.privacy_status != null) r.privacy_status = p.privacy_status;
      for (const col of ["youtube_settings", "tiktok_settings", "pinterest_settings"]) if (col in p) r[col] = structuredClone(p[col]);
    }
    return { data: true, error: null };
  }

  const bucketApi = (bucket) => ({
    async createSignedUploadUrl(p) {
      if (storage.objects.has(`${bucket}/${p}`)) return { data: null, error: { message: "The resource already exists", statusCode: "409" } };
      const token = `tok-${storage.signedUploads.push(`${bucket}/${p}`)}`;
      return { data: { signedUrl: `https://supabase.test/storage/v1/object/upload/sign/${bucket}/${p}?token=${token}`, token, path: p }, error: null };
    },
    async info(p) {
      const o = storage.objects.get(`${bucket}/${p}`);
      return o ? { data: { size: o.size ?? o.bytes.length, contentType: o.contentType ?? null, createdAt: o.createdAt ?? iso() }, error: null }
        : { data: null, error: { message: "Object not found", statusCode: "404" } };
    },
    async createSignedUrl(p, seconds) {
      return { data: { signedUrl: `https://supabase.test/signed/${bucket}/${p}?expires=${seconds}` }, error: null };
    },
    async remove(paths) {
      for (const p of paths) { storage.removed.push(`${bucket}/${p}`); storage.objects.delete(`${bucket}/${p}`); }
      return { data: [], error: null };
    },
  });

  async function fetch(url, init = {}) {
    const m = /^https:\/\/supabase\.test\/signed\/([^/]+)\/(.+?)\?/.exec(String(url));
    const o = m && storage.objects.get(`${m[1]}/${m[2]}`);
    if (!o) return new Response("not found", { status: 404 });
    const r = /bytes=(\d+)-(\d+)/.exec(new Headers(init.headers).get("range") ?? "");
    return r ? new Response(o.bytes.slice(Number(r[1]), Number(r[2]) + 1), { status: 206 }) : new Response(o.bytes, { status: 200 });
  }

  const client = {
    from, rpc,
    storage: { from: bucketApi },
    auth: {
      async getUser(token) {
        const user = sessions[token];
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "invalid JWT" } };
      },
      admin: {
        async getUserById(uid) {
          const user = users[uid] ?? null;
          return { data: { user }, error: user ? null : { message: "User not found" } };
        },
      },
    },
  };
  return { client, tables, calls, storage, fetch };
}
